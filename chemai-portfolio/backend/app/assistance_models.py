"""Scoped model runs shared by real grading and user-sent ordinary chat."""

from sqlalchemy import ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class AssistanceRun(Base):
    __tablename__ = "assistance_runs"
    __table_args__ = (UniqueConstraint("owner_id", "request_key"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), index=True)
    kind: Mapped[str] = mapped_column(String)
    request_key: Mapped[str] = mapped_column(String)
    scope_json: Mapped[str] = mapped_column(Text)
    scope_digest: Mapped[str] = mapped_column(String)
    policy_digest: Mapped[str] = mapped_column(String)
    state: Mapped[str] = mapped_column(String)
    max_cost_micro: Mapped[int] = mapped_column(Integer)
    max_calls: Mapped[int] = mapped_column(Integer)
    approved_at: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[int] = mapped_column(Integer)
    expires_at: Mapped[int] = mapped_column(Integer)
    lease_token: Mapped[str | None] = mapped_column(String, nullable=True)
    lease_until: Mapped[int | None] = mapped_column(Integer, nullable=True)
    calls_json: Mapped[str] = mapped_column(Text)
    output_json: Mapped[str] = mapped_column(Text)
    error_code: Mapped[str | None] = mapped_column(String, nullable=True)
    applied_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
