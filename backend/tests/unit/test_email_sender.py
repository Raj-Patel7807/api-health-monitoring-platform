import json
from base64 import urlsafe_b64decode
from email import policy
from email.parser import BytesParser
from urllib.parse import parse_qs

import pytest
from requests import Response

from app.core.config import get_settings
from app.services import email_sender


@pytest.fixture(autouse=True)
def gmail_settings(monkeypatch):
    for key, value in {
        "GMAIL_CLIENT_ID": "test-client",
        "GMAIL_CLIENT_SECRET": "test-secret",
        "GMAIL_REFRESH_TOKEN": "test-refresh",
        "EMAIL_FROM": "sender@example.org",
    }.items():
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()
    email_sender._credentials.cache_clear()
    yield
    email_sender._credentials.cache_clear()
    get_settings.cache_clear()


def mock_google(monkeypatch, *, token_status=200, send_status=200, reason=""):
    requests = []

    def respond(adapter, request, **kwargs):
        requests.append(request)
        response = Response()
        response.request = request
        if request.url == "https://oauth2.googleapis.com/token":
            response.status_code = token_status
            data = {"access_token": "test-access", "expires_in": 3600}
            if token_status != 200:
                data = {"error": "invalid_grant", "error_description": "private provider detail"}
        else:
            assert request.url == "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
            response.status_code = send_status
            data = (
                {"id": "sent"}
                if send_status == 200
                else {
                    "error": {"errors": [{"reason": reason}], "message": "private provider detail"}
                }
            )
        response._content = json.dumps(data).encode()
        return response

    monkeypatch.setattr("requests.adapters.HTTPAdapter.send", respond)
    return requests


def test_refreshes_sender_credentials_and_posts_rfc_message(monkeypatch):
    requests = mock_google(monkeypatch)
    for _ in range(2):
        email_sender.send_email("oncall@example.org", "Incident — API", "Réponse received")
    refresh, first, second = requests
    form = parse_qs(refresh.body.decode("ascii"))
    assert form["refresh_token"] == ["test-refresh"]
    assert form["scope"] == ["https://www.googleapis.com/auth/gmail.send"]
    assert first.headers["Authorization"] == second.headers["Authorization"] == "Bearer test-access"
    message = BytesParser(policy=policy.default).parsebytes(
        urlsafe_b64decode(json.loads(first.body)["raw"])
    )
    assert message["From"] == "sender@example.org"
    assert message["To"] == "oncall@example.org"
    assert message["Subject"] == "Incident — API"
    assert message.get_content().strip() == "Réponse received"


@pytest.mark.parametrize(
    ("status", "reason", "temporary"),
    [
        (403, "insufficientPermissions", False),
        (403, "userRateLimitExceeded", True),
        (408, "", True),
        (429, "", True),
        (500, "", True),
        (503, "", True),
        (400, "", False),
    ],
)
def test_classifies_gmail_errors_without_exposing_provider_body(
    monkeypatch, status, reason, temporary
):
    mock_google(monkeypatch, send_status=status, reason=reason)
    with pytest.raises(email_sender.EmailDeliveryError) as error:
        email_sender.send_email("oncall@example.org", "Incident", "body")
    assert isinstance(error.value, email_sender.TemporaryEmailDeliveryError) is temporary
    assert "private provider detail" not in str(error.value)


def test_revoked_grant_fails_before_sending(monkeypatch):
    requests = mock_google(monkeypatch, token_status=400)
    with pytest.raises(email_sender.EmailDeliveryError, match="sender authorization") as error:
        email_sender.send_email("oncall@example.org", "Incident", "body")
    assert type(error.value) is email_sender.EmailDeliveryError
    assert len(requests) == 1


def test_missing_sender_configuration_fails_before_network(monkeypatch):
    monkeypatch.setenv("GMAIL_REFRESH_TOKEN", "")
    requests = mock_google(monkeypatch)
    with pytest.raises(email_sender.EmailDeliveryError, match="missing"):
        email_sender.send_email("oncall@example.org", "Incident", "body")
    assert not requests


def test_gmail_send_enforces_timeout_and_disables_redirects(monkeypatch):
    from google.auth.transport.requests import AuthorizedSession

    mock_google(monkeypatch)
    captured_kwargs: list[dict[str, object]] = []
    real_post = AuthorizedSession.post

    def spy_post(self, url, *args, **kwargs):
        captured_kwargs.append(dict(kwargs))
        return real_post(self, url, *args, **kwargs)

    monkeypatch.setattr(AuthorizedSession, "post", spy_post)
    email_sender.send_email("oncall@example.org", "Incident", "body")

    assert len(captured_kwargs) == 1
    assert captured_kwargs[0]["timeout"] == 10
    assert captured_kwargs[0]["allow_redirects"] is False
