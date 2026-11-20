"""Persistent source/model-bound real vectors and private semantic-query limits."""

import sqlalchemy as s
from alembic import op

revision = "0007_knowledge_retrieval"
down_revision = "0006_ocr_allowance"
branch_labels = depends_on = None


def c(name, kind=s.String, fk=None, pk=False, nullable=False):
    args = [name, kind()]
    if fk:
        args.append(s.ForeignKey(fk))
    return s.Column(*args, primary_key=pk, nullable=nullable)


def upgrade():
    op.create_table(
        "knowledge_indexes",
        c("id", pk=True),
        c("source_digest"),
        c("record_digest"),
        c("plan_digest"),
        c("model"),
        c("base_url"),
        c("dimension", s.Integer),
        c("manifest_json", s.Text),
        c("active", s.Boolean),
        c("created_at", s.Integer),
    )
    op.create_table(
        "knowledge_vectors",
        c("index_id", fk="knowledge_indexes.id", pk=True),
        c("kind", pk=True),
        c("key", pk=True),
        c("text", s.Text),
        c("text_digest"),
        c("vector_json", s.Text),
        c("vector_digest"),
    )
    op.create_table(
        "knowledge_queries",
        c("id", pk=True),
        c("owner_id", fk="accounts.id"),
        c("index_id", fk="knowledge_indexes.id"),
        c("request_key"),
        c("scope_json", s.Text),
        c("scope_digest"),
        c("policy_digest"),
        c("state"),
        c("max_cost_micro", s.Integer),
        c("approved_at", s.Integer, nullable=True),
        c("created_at", s.Integer),
        c("expires_at", s.Integer),
        c("lease_token", nullable=True),
        c("lease_until", s.Integer, nullable=True),
        c("external_started", s.Boolean),
        c("http_state", nullable=True),
        c("http_status", s.Integer, nullable=True),
        c("elapsed_ms", s.Integer, nullable=True),
        c("usage_json", s.Text),
        c("result_json", s.Text),
        c("error_code", nullable=True),
        s.UniqueConstraint("owner_id", "request_key"),
    )
    op.create_index("ix_knowledge_queries_owner_id", "knowledge_queries", ["owner_id"])


def downgrade():
    op.drop_table("knowledge_queries")
    op.drop_table("knowledge_vectors")
    op.drop_table("knowledge_indexes")
