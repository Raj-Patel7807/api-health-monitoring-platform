"""Auth router — US-01 User Account Onboarding & Google OAuth.

Endpoints
---------
POST /api/v1/auth/signup               Register with email/password; sends email verification link.
POST /api/v1/auth/login                Exchange verified credentials for an access + refresh pair.
POST /api/v1/auth/google               Exchange verified Google ID token for access + refresh pair.
POST /api/v1/auth/verify-email         Confirm email address with token and receive JWT pair.
POST /api/v1/auth/resend-verification  Request a fresh verification link.
POST /api/v1/auth/forgot-password      Email password recovery instructions.
POST /api/v1/auth/reset-password       Consume a reset link and replace the password.
POST /api/v1/auth/refresh              Exchange a refresh token for a new access + refresh pair.
GET  /api/v1/auth/me                   Return the profile of the authenticated user.
PATCH /api/v1/auth/me                  Update name, email, or password.
"""

import logging
import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.google import verify_google_id_token
from app.auth.password import hash_password, verify_password
from app.auth.schemas import (
    AccountEmailRequest,
    GoogleAuthRequest,
    LoginRequest,
    RefreshRequest,
    ResetPasswordRequest,
    SignupRequest,
    SignupResponse,
    TeamInResponse,
    TokenResponse,
    UpdateMeRequest,
    UserResponse,
    VerifyEmailRequest,
)
from app.auth.tokens import (
    PASSWORD_RESET_MINUTES,
    create_access_token,
    create_email_verification_token,
    create_refresh_token,
    decode_email_verification_token,
    decode_password_reset_token,
    decode_refresh_token,
)
from app.core.config import get_settings
from app.db.models import Team, TeamMembership, TeamRole, User
from app.db.session import get_db

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _make_token_pair(user: User) -> TokenResponse:
    """Build an access + refresh token pair for *user*."""
    payload = {"sub": str(user.id), "pwdv": user.password_version or 0}
    return TokenResponse(
        access_token=create_access_token(payload),
        refresh_token=create_refresh_token(payload),
    )


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@router.post("/signup", response_model=SignupResponse, status_code=status.HTTP_201_CREATED)
async def signup(
    body: SignupRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> SignupResponse:
    """Create a new user account, a personal team, and an admin membership.

    Requires email verification: sends an email verification link and does NOT
    grant active login tokens until the email is confirmed.
    Rejects duplicate e-mail addresses with HTTP 409.
    """
    # Check for duplicate email before touching the DB (fast fail).
    existing = await db.execute(select(User).where(User.email == body.email))
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email address already exists.",
        )

    user = User(
        email=body.email,
        full_name=body.full_name,
        password_hash=hash_password(body.password),
        is_email_verified=False,
        email_verified_at=None,
    )
    team = Team(name=body.team_name or f"My Team {uuid.uuid4()}")
    try:
        db.add(user)
        await db.flush()
    except IntegrityError as err:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email address already exists.",
        ) from err

    try:
        db.add(team)
        await db.flush()
    except IntegrityError as err:
        await db.rollback()
        raise HTTPException(status_code=409, detail="This team name is already in use.") from err

    db.add(TeamMembership(team_id=team.id, user_id=user.id, role=TeamRole.admin))
    await db.flush()

    # Generate email verification token and enqueue verification email
    token = create_email_verification_token(str(user.id), user.email)
    try:
        from app.workers.tasks import send_verification_email

        send_verification_email.delay(user.email, token, user.full_name)
    except Exception as exc:
        logger.warning("Could not dispatch verification email via Celery: %s", exc)

    logger.info("New user registered (unverified): user_id=%s team_id=%s", user.id, team.id)
    return SignupResponse(
        message=(
            "Account created successfully. Please check your email to verify "
            "your address before logging in."
        ),
        email=user.email,
        user_id=user.id,
        is_email_verified=False,
    )


@router.post("/verify-email", response_model=TokenResponse)
async def verify_email(
    body: VerifyEmailRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TokenResponse:
    """Confirm a user's email address using a signed verification token.

    Sets is_email_verified = True and returns JWT access + refresh tokens.
    """
    payload = decode_email_verification_token(body.token)
    user_id_raw = payload.get("sub")
    if not user_id_raw:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid verification token payload.",
        )

    try:
        user_id = uuid.UUID(str(user_id_raw))
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid verification token subject.",
        ) from None

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()

    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found or inactive.",
        )

    if user.is_email_verified:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email address is already verified. Please log in directly.",
        )

    user.is_email_verified = True
    user.email_verified_at = datetime.now(UTC)
    await db.flush()

    logger.info("User verified email: user_id=%s", user.id)
    return _make_token_pair(user)


async def _acquire_resend_cooldown(
    email: str, cooldown_seconds: int = 60, *, purpose: str = "resend_verification"
) -> bool:
    """Acquire a cooldown lock for resend verification using Redis.

    Returns True if the request is permitted (no cooldown active), False if rate-limited.
    Fails open (returns True) if Redis is unavailable or encounters errors.
    """
    settings = get_settings()
    try:
        import redis.asyncio as aioredis

        client = aioredis.from_url(
            settings.celery_redis_url,
            decode_responses=True,
            socket_timeout=2.0,
            socket_connect_timeout=2.0,
        )
        try:
            key = f"ratelimit:{purpose}:{email.strip().lower()}"
            acquired = await client.set(key, "1", ex=cooldown_seconds, nx=True)
            return bool(acquired)
        finally:
            await client.aclose()
    except Exception as exc:
        logger.warning(
            "Redis rate limit check failed for %s: %s; failing open",
            email,
            exc,
        )
        return True


@router.post("/resend-verification")
async def resend_verification(
    body: AccountEmailRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, str]:
    """Request a new verification email for an unverified account."""
    result = await db.execute(select(User).where(User.email == body.email))
    user = result.scalar_one_or_none()

    # Generic message regardless of user existence or cooldown to prevent enumeration
    if user is not None and user.is_active and not user.is_email_verified:
        allowed = await _acquire_resend_cooldown(user.email, cooldown_seconds=60)
        if allowed:
            token = create_email_verification_token(str(user.id), user.email)
            try:
                from app.workers.tasks import send_verification_email

                send_verification_email.delay(user.email, token, user.full_name)
            except Exception as exc:
                logger.warning("Could not dispatch verification email via Celery: %s", exc)
        else:
            logger.info("Resend verification rate limited for email: %s", user.email)

    return {
        "message": (
            "If an unverified account with this email exists, a verification link has been sent."
        )
    }


@router.post("/forgot-password", status_code=202)
async def forgot_password(body: AccountEmailRequest) -> dict[str, str]:
    # Look up the address in the worker so the response is identical for every account state.
    if await _acquire_resend_cooldown(body.email, purpose="password_reset"):
        from kombu.exceptions import OperationalError  # type: ignore[import-untyped]

        from app.workers.tasks import send_password_reset_email

        try:
            send_password_reset_email.apply_async(
                args=[body.email], expires=PASSWORD_RESET_MINUTES * 60
            )
        except OperationalError:
            raise HTTPException(
                status_code=503, detail="Email is temporarily unavailable."
            ) from None
    return {"message": "If this email is registered, check your inbox for the next step."}


@router.post("/reset-password", status_code=204)
async def reset_password(
    body: ResetPasswordRequest, db: Annotated[AsyncSession, Depends(get_db)]
) -> None:
    if not body.new_password.strip() or body.new_password != body.confirm_password:
        raise HTTPException(status_code=422, detail="Enter two matching, non-blank passwords.")
    invalid_link = HTTPException(
        status_code=400, detail="This reset link is invalid or has expired."
    )
    try:
        claims = decode_password_reset_token(body.token)
        user_id = uuid.UUID(claims["sub"])
        version = claims["pwdv"]
        email = claims["email"]
    except (HTTPException, KeyError, TypeError, ValueError):
        raise invalid_link from None

    # Checking and incrementing the version in the same write consumes the link exactly once.
    changed = await db.scalar(
        update(User)
        .where(
            User.id == user_id,
            User.email == email,
            User.is_active.is_(True),
            User.password_hash.is_not(None),
            User.password_version == version,
        )
        .values(
            password_hash=hash_password(body.new_password),
            password_version=User.password_version + 1,
            is_email_verified=True,
            email_verified_at=func.coalesce(User.email_verified_at, datetime.now(UTC)),
        )
        .returning(User.id)
    )
    if changed is None:
        raise invalid_link


@router.post("/login", response_model=TokenResponse)
async def login(
    body: LoginRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TokenResponse:
    """Exchange valid credentials for a JWT access + refresh pair.

    Returns HTTP 401 for wrong email or wrong password.
    Returns HTTP 403 if account is disabled or email is not verified.
    """
    result = await db.execute(select(User).where(User.email == body.email))
    user = result.scalar_one_or_none()

    # Deliberately return the same error for wrong email and wrong password
    # to avoid leaking which part was incorrect (AC-01.4).
    is_valid_pw = (
        user is not None
        and user.password_hash is not None
        and verify_password(body.password, user.password_hash)
    )
    if not is_valid_pw:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    assert user is not None
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled.",
        )

    if not user.is_email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Email address has not been verified. Please verify your email before logging in."
            ),
        )

    return _make_token_pair(user)


@router.post("/google", response_model=TokenResponse)
async def google_login(
    body: GoogleAuthRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TokenResponse:
    """Authenticate via Google OAuth ID token.

    Enforces that the Google account has a verified email address (email_verified = true).
    Does NOT automatically link accounts based only on matching email addresses.
    """
    claims = verify_google_id_token(body.id_token)

    # 1. Enforce verified email from Google
    if not claims.get("email_verified"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email address is not verified with Google. Unverified accounts cannot log in.",
        )

    google_sub = str(claims["sub"])
    google_email = str(claims["email"]).lower()
    google_name = str(claims.get("name") or google_email.split("@")[0])

    # 2. Check if user already exists by google_id
    result = await db.execute(select(User).where(User.google_id == google_sub))
    user = result.scalar_one_or_none()
    if user is not None:
        if not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Account is disabled.",
            )
        return _make_token_pair(user)

    # 3. User not found by google_id. Check if an account exists with this email address.
    result = await db.execute(select(User).where(User.email == google_email))
    existing_by_email = result.scalar_one_or_none()
    if existing_by_email is not None:
        # Do not automatically link existing accounts based only on matching email addresses
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "An account with this email address already exists. "
                "Please log in with your email and password."
            ),
        )

    # 4. New Google OAuth user registration
    user = User(
        email=google_email,
        full_name=google_name,
        google_id=google_sub,
        password_hash=None,
        is_email_verified=True,
        email_verified_at=datetime.now(UTC),
        is_active=True,
    )
    team = Team(name=f"{google_name}'s Team")

    try:
        db.add(user)
        await db.flush()
    except IntegrityError as err:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email address already exists.",
        ) from err

    try:
        db.add(team)
        await db.flush()
    except IntegrityError as err:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This team name is already in use.",
        ) from err

    db.add(TeamMembership(team_id=team.id, user_id=user.id, role=TeamRole.admin))
    await db.flush()

    logger.info("New Google OAuth user registered: user_id=%s team_id=%s", user.id, team.id)
    return _make_token_pair(user)


@router.post("/refresh", response_model=TokenResponse)
async def refresh(
    body: RefreshRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TokenResponse:
    """Exchange a valid refresh token for a new access + refresh token pair.

    Validates that the token is a refresh token (not an access token) and that
    the referenced user still exists, is active, and is email-verified.
    """
    payload = decode_refresh_token(body.refresh_token)
    user_id_raw = payload.get("sub")
    if not user_id_raw:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token.")

    try:
        user_id = uuid.UUID(str(user_id_raw))
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token."
        ) from None
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()

    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found.")

    if payload.get("pwdv", 0) != (user.password_version or 0):
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")

    if not user.is_email_verified:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Email is not verified."
        )

    return _make_token_pair(user)


async def _get_active_team(db: AsyncSession, user_id: uuid.UUID) -> TeamInResponse | None:
    stmt = (
        select(TeamMembership, Team)
        .join(Team, TeamMembership.team_id == Team.id)
        .where(
            TeamMembership.user_id == user_id,
            Team.deleted_at.is_(None),
        )
        .order_by(TeamMembership.created_at.desc())
        .limit(1)
    )
    result = await db.execute(stmt)
    row = result.first()
    if row is not None:
        membership, team = row
        return TeamInResponse(id=team.id, name=team.name, role=membership.role)
    return None


@router.get("/me", response_model=UserResponse)
async def me(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserResponse:
    """Return the profile of the currently authenticated user including their active team.

    Active team = most recently joined team (Sprint 4 day-1 decision 1).
    """
    team_info = await _get_active_team(db, current_user.id)
    return UserResponse(
        id=current_user.id,
        email=current_user.email,
        full_name=current_user.full_name,
        is_active=current_user.is_active,
        is_email_verified=bool(current_user.is_email_verified),
        created_at=current_user.created_at,
        team=team_info,
    )


@router.patch("/me", response_model=UserResponse)
async def update_me(
    body: UpdateMeRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserResponse:
    """Update profile details (name, email) or password for the authenticated user.

    Sensitive changes (password change) require current_password verification.
    """
    if body.new_password is not None:
        if current_user.password_hash is not None:
            if not body.current_password:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Current password is required to set a new password.",
                )
            if not verify_password(body.current_password, current_user.password_hash):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Incorrect current password.",
                )
        current_user.password_hash = hash_password(body.new_password)
        current_user.password_version = (current_user.password_version or 0) + 1
    elif body.current_password is not None:
        if current_user.password_hash is None or not verify_password(
            body.current_password, current_user.password_hash
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Incorrect current password.",
            )

    if body.email is not None and body.email.lower() != current_user.email.lower():
        existing = await db.execute(
            select(User).where(User.email == body.email, User.id != current_user.id)
        )
        if existing.scalar_one_or_none() is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email address already exists.",
            )
        current_user.email = body.email

    if body.full_name is not None:
        current_user.full_name = body.full_name

    current_user.updated_at = datetime.now(UTC)

    try:
        await db.flush()
    except IntegrityError as err:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email address already exists.",
        ) from err

    team_info = await _get_active_team(db, current_user.id)
    return UserResponse(
        id=current_user.id,
        email=current_user.email,
        full_name=current_user.full_name,
        is_active=current_user.is_active,
        is_email_verified=bool(current_user.is_email_verified),
        created_at=current_user.created_at,
        team=team_info,
    )
