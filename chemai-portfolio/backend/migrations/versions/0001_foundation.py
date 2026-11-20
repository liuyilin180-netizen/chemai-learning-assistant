"""Independent identity foundation; no teaching results or administrator roles."""

from alembic import op
import sqlalchemy as sa

revision = "0001_foundation"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "accounts",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("identifier", sa.String(), nullable=False, unique=True),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("display_name", sa.String(), nullable=False),
        sa.Column("password_hash", sa.String()),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.CheckConstraint("role IN ('teacher','student','parent')"),
    )
    for name in ("teacher_profiles", "parent_profiles"):
        op.create_table(
            name,
            sa.Column(
                "account_id",
                sa.String(),
                sa.ForeignKey("accounts.id"),
                primary_key=True,
            ),
        )
    op.create_table(
        "student_profiles",
        sa.Column(
            "account_id", sa.String(), sa.ForeignKey("accounts.id"), primary_key=True
        ),
        sa.Column("onboarding_completed_at", sa.Integer()),
    )
    op.create_table(
        "classrooms",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("name", sa.String(), nullable=False),
    )
    op.create_table(
        "teaching_assignments",
        sa.Column(
            "teacher_id",
            sa.String(),
            sa.ForeignKey("teacher_profiles.account_id"),
            primary_key=True,
        ),
        sa.Column(
            "class_id", sa.String(), sa.ForeignKey("classrooms.id"), primary_key=True
        ),
        sa.Column("active", sa.Boolean(), nullable=False),
    )
    op.create_table(
        "student_enrollments",
        sa.Column(
            "student_id",
            sa.String(),
            sa.ForeignKey("student_profiles.account_id"),
            primary_key=True,
        ),
        sa.Column(
            "class_id", sa.String(), sa.ForeignKey("classrooms.id"), primary_key=True
        ),
        sa.Column("active", sa.Boolean(), nullable=False),
    )
    op.create_table(
        "parent_child_bindings",
        sa.Column(
            "parent_id",
            sa.String(),
            sa.ForeignKey("parent_profiles.account_id"),
            primary_key=True,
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
        "auth_sessions",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column(
            "account_id", sa.String(), sa.ForeignKey("accounts.id"), nullable=False
        ),
        sa.Column("expires_at", sa.Integer(), nullable=False),
        sa.Column("revoked", sa.Boolean(), nullable=False),
    )
    op.create_table(
        "verification_challenges",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("phone", sa.String(), nullable=False),
        sa.Column("digest", sa.String(), nullable=False),
        sa.Column("created_at", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.Integer(), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("consumed", sa.Boolean(), nullable=False),
    )
    op.create_index(
        "ix_verification_challenges_phone", "verification_challenges", ["phone"]
    )
    op.create_table(
        "attempt_limits",
        sa.Column("key", sa.String(), primary_key=True),
        sa.Column("count", sa.Integer(), nullable=False),
        sa.Column("window_start", sa.Integer(), nullable=False),
    )


def downgrade():
    for table in (
        "attempt_limits",
        "verification_challenges",
        "auth_sessions",
        "parent_child_bindings",
        "student_enrollments",
        "teaching_assignments",
        "classrooms",
        "student_profiles",
        "parent_profiles",
        "teacher_profiles",
        "accounts",
    ):
        op.drop_table(table)
