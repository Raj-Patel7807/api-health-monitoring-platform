"""Send incident alerts and account verification mail from the operator's Gmail mailbox."""

from base64 import urlsafe_b64encode
from email.message import EmailMessage
from email.policy import SMTP
from functools import lru_cache

from google.auth.exceptions import RefreshError, TransportError
from google.auth.transport.requests import AuthorizedSession
from google.oauth2.credentials import Credentials
from requests.exceptions import RequestException

from app.core.config import get_settings


class EmailDeliveryError(Exception):
    """A provider or configuration failure that is safe to log."""


class TemporaryEmailDeliveryError(EmailDeliveryError):
    """Verification mail may be retried after this failure."""


@lru_cache(maxsize=1)
def _credentials(client_id: str, client_secret: str, refresh_token: str) -> Credentials:
    # Each worker process reuses its access token until google-auth refreshes it.
    return Credentials(
        token=None,
        refresh_token=refresh_token,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=client_id,
        client_secret=client_secret,
        scopes=["https://www.googleapis.com/auth/gmail.send"],
    )


def send_email(recipient: str, subject: str, body: str) -> None:
    settings = get_settings()
    if not all(
        (
            settings.gmail_client_id,
            settings.gmail_client_secret,
            settings.gmail_refresh_token,
            settings.email_from,
        )
    ):
        raise EmailDeliveryError("Gmail sender credentials or EMAIL_FROM are missing.")

    message = EmailMessage(policy=SMTP)
    message["From"] = settings.email_from
    message["To"] = recipient
    message["Subject"] = subject
    message.set_content(body)
    raw = urlsafe_b64encode(message.as_bytes()).decode("ascii")
    credentials = _credentials(
        settings.gmail_client_id, settings.gmail_client_secret, settings.gmail_refresh_token
    )
    try:
        with AuthorizedSession(credentials) as session:
            response = session.post(
                "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                json={"raw": raw},
                timeout=10,
                allow_redirects=False,
            )
    except RefreshError as exc:
        if exc.retryable:
            raise TemporaryEmailDeliveryError("Gmail token refresh temporarily failed.") from None
        raise EmailDeliveryError("Gmail rejected the sender authorization.") from None
    except (RequestException, TransportError):
        raise TemporaryEmailDeliveryError("Could not reach the Gmail service.") from None

    if response.status_code == 200:
        return
    if response.status_code in (408, 429) or response.status_code >= 500:
        raise TemporaryEmailDeliveryError(f"Gmail returned HTTP {response.status_code}.")
    if response.status_code == 403:
        try:
            reasons = response.json()["error"]["errors"]
        except (ValueError, KeyError, TypeError):
            reasons = []
        if isinstance(reasons, list) and any(
            isinstance(item, dict)
            and item.get("reason") in ("rateLimitExceeded", "userRateLimitExceeded")
            for item in reasons
        ):
            raise TemporaryEmailDeliveryError("Gmail rate limit reached.")
    raise EmailDeliveryError(f"Gmail rejected the message (HTTP {response.status_code}).")
