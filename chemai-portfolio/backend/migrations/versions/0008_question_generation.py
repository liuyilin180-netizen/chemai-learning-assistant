"""Scoped generation/candidates; no modification of original attempts/grades."""

import sqlalchemy as s
from alembic import op

revision = "0008_question_generation"
down_revision = "0007_knowledge_retrieval"
branch_labels = depends_on = None


def c(name, kind=s.String, fk=None, pk=False, nullable=False):
    args = [name, kind()]
    if fk:
        args.append(s.ForeignKey(fk))
    return s.Column(*args, primary_key=pk, nullable=nullable)


def upgrade():
    op.create_table(
        "generation_runs",
        c("id", pk=True),
        c("owner_id", fk="accounts.id"),
        c("role"),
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
        c("output_json", s.Text),
        c("usage_json", s.Text),
        c("error_code", nullable=True),
        s.UniqueConstraint("owner_id", "request_key"),
    )
    op.create_index("ix_generation_runs_owner_id", "generation_runs", ["owner_id"])
    op.create_table(
        "generation_candidates",
        c("id", pk=True),
        c("run_id", fk="generation_runs.id"),
        c("position", s.Integer),
        c("content_json", s.Text),
        c("blueprint_json", s.Text),
        c("checks_json", s.Text),
        c("ready", s.Boolean),
        c("question_id", fk="questions.id", nullable=True),
        s.UniqueConstraint("run_id", "position"),
    )
    op.create_table(
        "generation_practices",
        c("run_id", fk="generation_runs.id", pk=True),
        c("answers_json", s.Text),
        c("result_json", s.Text),
        c("submitted_at", s.Integer),
    )


def downgrade():
    op.drop_table("generation_practices")
    op.drop_table("generation_candidates")
    op.drop_table("generation_runs")
