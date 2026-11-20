"""Append immutable paper origin without changing existing answers or grades."""

import sqlalchemy as s
from alembic import op

revision = "0010_paper_submission"
down_revision = "0009_assistance"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "paper_submissions",
        s.Column(
            "attempt_id",
            s.String,
            s.ForeignKey("learning_attempts.id"),
            primary_key=True,
        ),
        s.Column(
            "file_id", s.String, s.ForeignKey("material_files.id"), nullable=False
        ),
        s.Column("mapping_version", s.Integer, nullable=False),
        s.Column("input_version", s.Integer, nullable=False),
        s.Column(
            "recorded_by",
            s.String,
            s.ForeignKey("teacher_profiles.account_id"),
            nullable=False,
        ),
        s.Column("provenance_json", s.Text, nullable=False),
        s.Column("created_at", s.Integer, nullable=False),
        s.UniqueConstraint("file_id", "mapping_version"),
    )


def downgrade():
    op.drop_table("paper_submissions")
