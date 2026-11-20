"""Add permitted enrollment and persistent roster previews; preserve foundation data."""

from alembic import op
import sqlalchemy as sa

revision = "0002_roster"
down_revision = "0001_foundation"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "class_enrollment_permits",
        sa.Column(
            "class_id", sa.String(), sa.ForeignKey("classrooms.id"), primary_key=True
        ),
        sa.Column(
            "student_id",
            sa.String(),
            sa.ForeignKey("student_profiles.account_id"),
            primary_key=True,
        ),
        sa.Column("active", sa.Boolean(), nullable=False),
    )
    op.create_table(
        "roster_imports",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column(
            "owner_id",
            sa.String(),
            sa.ForeignKey("teacher_profiles.account_id"),
            nullable=False,
        ),
        sa.Column(
            "class_id", sa.String(), sa.ForeignKey("classrooms.id"), nullable=False
        ),
        sa.Column("request_key", sa.String(), nullable=False),
        sa.Column("fingerprint", sa.String(), nullable=False),
        sa.Column("filename", sa.String(), nullable=False),
        sa.Column("created_at", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.Integer(), nullable=False),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("result_json", sa.Text()),
        sa.UniqueConstraint("owner_id", "request_key"),
        sa.CheckConstraint("state IN ('preview','finished')"),
    )
    op.create_table(
        "roster_import_rows",
        sa.Column(
            "import_id",
            sa.String(),
            sa.ForeignKey("roster_imports.id"),
            primary_key=True,
        ),
        sa.Column("row_number", sa.Integer(), primary_key=True),
        sa.Column(
            "student_id", sa.String(), sa.ForeignKey("student_profiles.account_id")
        ),
        sa.Column("input_number", sa.String(), nullable=False),
        sa.Column("input_name", sa.String(), nullable=False),
        sa.Column("preview_status", sa.String(), nullable=False),
        sa.Column("reason", sa.String(), nullable=False),
    )


def downgrade():
    op.drop_table("roster_import_rows")
    op.drop_table("roster_imports")
    op.drop_table("class_enrollment_permits")
