"""Add private scoped grading/chat runs; never rewrite learning records."""

import sqlalchemy as s
from alembic import op

revision = "0009_assistance"
down_revision = "0008_question_generation"
branch_labels = depends_on = None


def upgrade():
    columns = []
    for name in (
        "id",
        "owner_id",
        "kind",
        "request_key",
        "scope_digest",
        "policy_digest",
        "state",
    ):
        args = [s.ForeignKey("accounts.id")] if name == "owner_id" else []
        columns.append(
            s.Column(name, s.String, *args, primary_key=name == "id", nullable=False)
        )
    for name in ("scope_json", "calls_json", "output_json"):
        columns.append(s.Column(name, s.Text, nullable=False))
    for name in ("max_cost_micro", "max_calls", "created_at", "expires_at"):
        columns.append(s.Column(name, s.Integer, nullable=False))
    for name in ("approved_at", "lease_until", "applied_version"):
        columns.append(s.Column(name, s.Integer, nullable=True))
    columns.extend(
        [
            s.Column("lease_token", s.String, nullable=True),
            s.Column("error_code", s.String, nullable=True),
        ]
    )
    op.create_table(
        "assistance_runs", *columns, s.UniqueConstraint("owner_id", "request_key")
    )
    op.create_index("ix_assistance_runs_owner_id", "assistance_runs", ["owner_id"])


def downgrade():
    op.drop_table("assistance_runs")
