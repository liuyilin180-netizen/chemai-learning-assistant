"""Immutable course index and private, bounded semantic-query jobs."""

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class KnowledgeIndex(Base):
    __tablename__ = "knowledge_indexes"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    source_digest: Mapped[str] = mapped_column(String)
    record_digest: Mapped[str] = mapped_column(String)
    plan_digest: Mapped[str] = mapped_column(String)
    model: Mapped[str] = mapped_column(String)
    base_url: Mapped[str] = mapped_column(String)
    dimension: Mapped[int] = mapped_column(Integer)
    manifest_json: Mapped[str] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(Boolean)
    created_at: Mapped[int] = mapped_column(Integer)


class KnowledgeVector(Base):
    __tablename__ = "knowledge_vectors"
    index_id: Mapped[str] = mapped_column(
        ForeignKey("knowledge_indexes.id"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String, primary_key=True)
    key: Mapped[str] = mapped_column(String, primary_key=True)
    text: Mapped[str] = mapped_column(Text)
    text_digest: Mapped[str] = mapped_column(String)
    vector_json: Mapped[str] = mapped_column(Text)
    vector_digest: Mapped[str] = mapped_column(String)


class KnowledgeQuery(Base):
    __tablename__ = "knowledge_queries"
    __table_args__ = (UniqueConstraint("owner_id", "request_key"),)
    id: Mapped[str] = mapped_column(String, primary_key=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("accounts.id"), index=True)
    index_id: Mapped[str] = mapped_column(ForeignKey("knowledge_indexes.id"))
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
    usage_json: Mapped[str] = mapped_column(Text)
    result_json: Mapped[str] = mapped_column(Text)
    error_code: Mapped[str | None] = mapped_column(String, nullable=True)
