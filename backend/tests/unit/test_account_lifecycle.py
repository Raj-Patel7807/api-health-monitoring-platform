"""Authentication decisions independently of database and mail infrastructure."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from app.auth import router
from app.auth.schemas import LoginRequest, RefreshRequest, SignupRequest, VerifyEmailRequest
from app.db.models import Team, TeamMembership, TeamRole, User


def session_returning(user):
    session = AsyncMock()
    session.add = Mock()
    session.execute.return_value = SimpleNamespace(scalar_one_or_none=lambda: user)
    return session


@pytest.mark.parametrize("subject", [None, "invalid-id"])
async def test_refresh_requires_a_valid_user_identifier(monkeypatch, subject):
    monkeypatch.setattr(router, "decode_refresh_token", lambda _: {"sub": subject})
    session = session_returning(None)
    with pytest.raises(HTTPException) as error:
        await router.refresh(RefreshRequest(refresh_token="signed-test-token"), session)
    assert error.value.status_code == 401
    session.execute.assert_not_called()


@pytest.mark.parametrize(
    "exists,active,verified",
    [(False, False, False), (True, False, True), (True, True, False), (True, True, True)],
)
async def test_refresh_checks_current_account_state(monkeypatch, exists, active, verified):
    user = User(id=uuid4(), is_active=active, is_email_verified=verified)
    monkeypatch.setattr(router, "decode_refresh_token", lambda _: {"sub": str(user.id)})
    monkeypatch.setattr(router, "_make_token_pair", lambda account: account.id)
    session = session_returning(user if exists else None)
    req = RefreshRequest(refresh_token="signed-test-token")
    if exists and active and verified:
        assert await router.refresh(req, session) == user.id
    else:
        with pytest.raises(HTTPException) as error:
            await router.refresh(req, session)
        assert error.value.status_code == 401


@pytest.mark.parametrize("subject", [None, "invalid-id", str(uuid4())])
async def test_verification_rejects_a_missing_account_or_subject(monkeypatch, subject):
    monkeypatch.setattr(router, "decode_email_verification_token", lambda _: {"sub": subject})
    session = session_returning(None)
    with pytest.raises(HTTPException) as error:
        await router.verify_email(VerifyEmailRequest(token="verification"), session)
    assert error.value.status_code == 401
    session.flush.assert_not_called()


@pytest.mark.parametrize(
    "valid_password,active,verified,status",
    [
        (False, True, True, 401),
        (True, False, True, 403),
        (True, True, False, 403),
        (True, True, True, 200),
    ],
)
async def test_login_account_states(monkeypatch, valid_password, active, verified, status):
    user = User(id=uuid4(), password_hash="stored", is_active=active, is_email_verified=verified)
    monkeypatch.setattr(router, "verify_password", lambda *_: valid_password)
    monkeypatch.setattr(router, "_make_token_pair", lambda account: account.id)
    request = LoginRequest(email="member@example.com", password="provided")
    if status == 200:
        assert await router.login(request, session_returning(user)) == user.id
    else:
        with pytest.raises(HTTPException) as error:
            await router.login(request, session_returning(user))
        assert error.value.status_code == status


@pytest.mark.parametrize("conflict,expected", [("user", "email"), ("team", "team")])
async def test_signup_rolls_back_on_unique_conflicts(monkeypatch, conflict, expected):
    session = session_returning(None)
    collision = IntegrityError("insert", {}, RuntimeError("unique constraint"))
    session.flush.side_effect = [collision] if conflict == "user" else [None, collision]
    monkeypatch.setattr(router, "hash_password", lambda _: "hash")
    request = SignupRequest(full_name="Alex", email="alex@example.com", password="valid-password")
    with pytest.raises(HTTPException) as error:
        await router.signup(request, session)
    assert error.value.status_code == 409
    assert expected in error.value.detail.lower()
    session.rollback.assert_awaited_once()


@pytest.mark.parametrize("mail_available", [True, False])
async def test_signup_records_an_unverified_owner_with_a_recoverable_mail_failure(
    monkeypatch, mail_available
):
    from app.workers.tasks import send_verification_email

    session = session_returning(None)
    issued = Mock(return_value="verification")
    monkeypatch.setattr(router, "hash_password", lambda _: "stored-hash")
    monkeypatch.setattr(router, "create_email_verification_token", issued)
    sent = Mock(side_effect=None if mail_available else ConnectionError("broker unavailable"))
    monkeypatch.setattr(send_verification_email, "delay", sent)

    def assign_id(model):
        if isinstance(model, (Team, User)):
            model.id = uuid4()

    session.add.side_effect = assign_id
    result = await router.signup(
        SignupRequest(email="new@example.com", full_name="Team Admin", password="example-password"),
        session,
    )
    user, team, membership = [call.args[0] for call in session.add.call_args_list]
    assert user.id == result.user_id and result.is_email_verified is False
    assert user.password_hash == "stored-hash"
    assert team.name
    assert isinstance(membership, TeamMembership)
    assert (membership.user_id, membership.team_id, membership.role) == (
        user.id,
        team.id,
        TeamRole.admin,
    )
    issued.assert_called_once_with(str(user.id), "new@example.com")
    sent.assert_called_once_with("new@example.com", "verification", "Team Admin")
