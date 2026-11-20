"""Per-document consent and durable HTTP reservations; old tables unchanged."""

import sqlalchemy as s
from alembic import op

revision = "0006_ocr_allowance"
down_revision = "0005_materials"
branch_labels = depends_on = None


def c(name, kind=s.String, fk=None, pk=False, nullable=False):
    args = [name, kind()]
    if fk:
        args.append(s.ForeignKey(fk))
    return s.Column(*args, primary_key=pk, nullable=nullable)


def upgrade():
    op.create_table(
        "material_ocr_runs",
        c("id", pk=True),
        c("owner_id", fk="teacher_profiles.account_id"),
        c("file_id", fk="material_files.id"),
        c("input_version", s.Integer),
        c("job_id", fk="material_jobs.id", nullable=True),
        c("scope_json", s.Text),
        c("scope_digest"),
        c("policy_digest"),
        c("state"),
        c("max_cost_micro", s.Integer),
        c("max_requests", s.Integer),
        c("created_at", s.Integer),
        c("expires_at", s.Integer),
        c("approved_at", s.Integer, nullable=True),
    )
    op.create_index("ix_material_ocr_runs_owner_id", "material_ocr_runs", ["owner_id"])
    op.create_table(
        "material_ocr_calls",
        c("run_id", fk="material_ocr_runs.id", pk=True),
        c("sequence", s.Integer, pk=True),
        c("kind"),
        c("page_no", s.Integer, nullable=True),
        c("reserved_micro", s.Integer),
        c("state"),
        c("http_status", s.Integer, nullable=True),
        c("elapsed_ms", s.Integer, nullable=True),
    )


def downgrade():
    op.drop_table("material_ocr_calls")
    op.drop_table("material_ocr_runs")
