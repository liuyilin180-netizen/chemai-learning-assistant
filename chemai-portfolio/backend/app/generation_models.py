"""Owned generation proposals, immutable candidates and independent practice."""

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class GenerationRun(Base):
    __tablename__ = "generation_runs"
    __table_args__ = (UniqueConstraint("owner_id", "request_key"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), index=True)
    role: Mapped[str] = mapped_column(String)
    request_key: Mapped[str] = mapped_column(String)
    scope_json: Mapped[str] = mapped_column(Text)
    scope_digest: Mapped[str] = mapped_column(String)
    policy_digest: Mapped[str] = mapped_column(String)
    state: Mapped[str] = mapped_column(String)
    max_cost_micro: Mapped[int] = mapped_column(Integer)
    approved_at: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[int] = mapped_column(Integer)
    expires_at: Mapped[int] = mapped_column(Integer)
    lease_token: Mapped[str | None] = mapped_column(String, nullable=True)
    lease_until: Mapped[int | None] = mapped_column(Integer, nullable=True)
    external_started: Mapped[bool] = mapped_column(Boolean)
    http_state: Mapped[str | None] = mapped_column(String, nullable=True)
    http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    elapsed_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    output_json: Mapped[str] = mapped_column(Text)
    usage_json: Mapped[str] = mapped_column(Text)
    error_code: Mapped[str | None] = mapped_column(String, nullable=True)


class GenerationCandidate(Base):
    __tablename__ = "generation_candidates"
    __table_args__ = (UniqueConstraint("run_id", "position"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("generation_runs.id"))
    position: Mapped[int] = mapped_column(Integer)
    content_json: Mapped[str] = mapped_column(Text)
    blueprint_json: Mapped[str] = mapped_column(Text)
    checks_json: Mapped[str] = mapped_column(Text)
    ready: Mapped[bool] = mapped_column(Boolean)
    question_id: Mapped[str | None] = mapped_column(
        ForeignKey("questions.id"), nullable=True
    )


class VariantPractice(Base):
    __tablename__ = "generation_practices"
    run_id: Mapped[str] = mapped_column(
        ForeignKey("generation_runs.id"), primary_key=True
    )
    answers_json: Mapped[str] = mapped_column(Text)
    result_json: Mapped[str] = mapped_column(Text)
    submitted_at: Mapped[int] = mapped_column(Integer)
