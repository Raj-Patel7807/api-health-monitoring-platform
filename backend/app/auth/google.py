"""Google OAuth ID token verification helper."""

import logging
from typing import Any

from fastapi import HTTPException, status
from google.auth.transport import requests
from google.oauth2 import id_token

from app.core.config import get_settings

logger = logging.getLogger(__name__)


def verify_google_id_token(token: str) -> dict[str, Any]:
    """Verify a Google ID token and return its payload claims.

    Validates signature, issuer (accounts.google.com), expiry, and audience.
    Raises HTTPException 401 on token validation error.
    """
    settings = get_settings()
    audience = settings.google_client_id.strip() or None

    try:
        claims = id_token.verify_oauth2_token(
            token,
            requests.Request(),
            audience=audience,
        )
    except ValueError as err:
        logger.warning("Google ID token verification failed: %s", err)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Google ID token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from err
    except Exception as err:
        logger.error("Unexpected error verifying Google ID token: %s", err)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not verify Google ID token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from err

    # Ensure required claims exist
    if "sub" not in claims or "email" not in claims:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google ID token missing required subject or email claims.",
        )

    return claims
