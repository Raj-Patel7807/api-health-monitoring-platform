"""Database service functions for notification channel lifecycle (US-03)."""

import logging
from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.crypto import EncryptionConfigError, encrypt
from app.modules.channels.models import ChannelType, NotificationChannel
from app.modules.channels.schemas import (
    ChannelCreateRequest,
    ChannelUpdateRequest,
    _make_display_hint,
    _validate_secret,
)

logger = logging.getLogger(__name__)


async def create_channel(
    db: AsyncSession,
    team_id: UUID,
    data: ChannelCreateRequest,
) -> NotificationChannel:
    """Persist a new channel with an AES-256-GCM encrypted secret and display hint.

    The secret is encrypted using the application ENCRYPTION_KEY with a random 12-byte nonce
    and stored in secret_ref. Plaintext secrets are never stored.
    """
    now = datetime.now(UTC)
    hint = _make_display_hint(data.type, data.secret_value)

    try:
        encrypted_secret = encrypt(data.secret_value)
    except EncryptionConfigError:
        logger.error("Encryption configuration error while creating notification channel.")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Encryption service is not properly configured.",
        ) from None

    channel = NotificationChannel(
        team_id=team_id,
        monitor_id=data.monitor_id,
        type=data.type.value,
        name=data.name,
        is_enabled=True,
        configuration=data.configuration,  # dict — column is JSON/JSONB
        secret_ref=encrypted_secret,
        secret_display_hint=hint,
        created_at=now,
        updated_at=now,
    )
    db.add(channel)
    await db.flush()
    await db.refresh(channel)
    return channel


async def get_channel(
    db: AsyncSession,
    team_id: UUID,
    channel_id: UUID,
) -> NotificationChannel | None:
    """Return an active (non-soft-deleted) channel scoped to the team."""
    stmt = select(NotificationChannel).where(
        NotificationChannel.id == channel_id,
        NotificationChannel.team_id == team_id,
        NotificationChannel.deleted_at.is_(None),
        NotificationChannel.type.in_(tuple(ChannelType)),
    )
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def list_channels(
    db: AsyncSession,
    team_id: UUID,
    monitor_id: UUID | None = None,
    scope_team_only: bool = False,
) -> list[NotificationChannel]:
    """Return active channels for a team, optionally filtered by monitor or scope.

    - monitor_id provided  → channels attached to that monitor only
    - scope_team_only=True → team-wide channels (monitor_id IS NULL) only
    - no filter            → all channels for the team
    """
    stmt = select(NotificationChannel).where(
        NotificationChannel.team_id == team_id,
        NotificationChannel.deleted_at.is_(None),
        NotificationChannel.type.in_(tuple(ChannelType)),
    )
    if monitor_id is not None:
        stmt = stmt.where(NotificationChannel.monitor_id == monitor_id)
    elif scope_team_only:
        stmt = stmt.where(NotificationChannel.monitor_id.is_(None))

    stmt = stmt.order_by(NotificationChannel.created_at.asc())
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def update_channel(
    db: AsyncSession,
    channel: NotificationChannel,
    data: ChannelUpdateRequest,
    channel_type_str: str,
) -> NotificationChannel:
    """Partially update a channel.

    Encrypts new secret and rotates secret_display_hint when secret_value is provided.
    Preserves the existing encrypted secret and hint when secret_value is omitted.
    """
    if data.name is not None:
        channel.name = data.name
    if data.is_enabled is not None:
        channel.is_enabled = data.is_enabled
    if data.configuration is not None:
        channel.configuration = data.configuration  # dict — column is JSON/JSONB
    if data.secret_value is not None:
        # Validate new secret against the channel's original type (type cannot change).
        channel_type = ChannelType(channel_type_str)
        validated = _validate_secret(channel_type, data.secret_value)
        try:
            channel.secret_ref = encrypt(validated)
        except EncryptionConfigError:
            logger.error("Encryption configuration error while updating notification channel.")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Encryption service is not properly configured.",
            ) from None
        channel.secret_display_hint = _make_display_hint(channel_type, validated)

    channel.updated_at = datetime.now(UTC)
    await db.flush()
    await db.refresh(channel)
    return channel


async def soft_delete_channel(
    db: AsyncSession,
    channel: NotificationChannel,
) -> None:
    """Soft-delete a channel.

    Hard DELETE is not used because alert_deliveries holds an FK reference.
    Setting deleted_at hides the channel from lists and skips it in dispatchers.
    """
    now = datetime.now(UTC)
    channel.deleted_at = now
    channel.is_enabled = False
    channel.updated_at = now
    await db.flush()
