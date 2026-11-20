"""Private materials; no changes to existing identities, answers or grades."""

import sqlalchemy as s
from alembic import op

revision = "0005_materials"
down_revision = "0004_learning"
branch_labels = depends_on = None


def c(name, kind=s.String, fk=None, pk=False, nullable=False):
    args = [name, kind()]
    if fk:
        args.append(s.ForeignKey(fk))
    return s.Column(*args, primary_key=pk, nullable=nullable)


def upgrade():
    teacher = "teacher_profiles.account_id"
    op.create_table(
        "material_files",
        c("id", pk=True),
        c("owner_id", fk=teacher),
        c("name"),
        c("purpose"),
        c("media_type"),
        c("digest"),
        c("byte_count", s.Integer),
        c("page_count", s.Integer),
        c("version", s.Integer),
        c("latest_job_id", nullable=True),
        c("active", s.Boolean),
        c("created_at", s.Integer),
    )
    op.create_index("ix_material_files_owner_id", "material_files", ["owner_id"])
    op.create_table(
        "material_jobs",
        c("id", pk=True),
        c("file_id", fk="material_files.id"),
        c("input_version", s.Integer),
        c("kind"),
        c("state"),
        c("lease_token", nullable=True),
        c("lease_until", s.Integer, nullable=True),
        c("external_started", s.Boolean),
        c("error_code", nullable=True),
        c("created_at", s.Integer),
        c("finished_at", s.Integer, nullable=True),
    )
    op.create_index("ix_material_jobs_file_id", "material_jobs", ["file_id"])
    op.create_index("ix_material_jobs_state", "material_jobs", ["state"])
    op.create_table(
        "material_pages",
        c("id", pk=True),
        c("job_id", fk="material_jobs.id"),
        c("page_no", s.Integer),
        c("state"),
        c("engine"),
        c("original_text", s.Text),
        c("provenance_json", s.Text),
        c("image_digest", nullable=True),
        c("error_code", nullable=True),
        s.UniqueConstraint("job_id", "page_no"),
    )
    op.create_table(
        "material_corrections",
        c("page_id", fk="material_pages.id", pk=True),
        c("version", s.Integer, pk=True),
        c("content", s.Text),
        c("created_by", fk=teacher),
        c("created_at", s.Integer),
    )
    op.create_table(
        "material_links",
        c("id", pk=True),
        c("page_id", fk="material_pages.id"),
        c("correction_version", s.Integer),
        c("question_id", fk="questions.id"),
        c("created_at", s.Integer),
    )
    op.create_table(
        "material_sheet_mappings",
        c("file_id", fk="material_files.id", pk=True),
        c("version", s.Integer, pk=True),
        c("input_version", s.Integer),
        c("task_id", fk="published_tasks.id"),
        c("student_id", fk="student_profiles.account_id"),
        c("attempt_id", fk="learning_attempts.id", nullable=True),
        c("mapping_json", s.Text),
        c("created_at", s.Integer),
    )
    op.create_table(
        "material_operations",
        c("owner_id", fk=teacher, pk=True),
        c("request_key", pk=True),
        c("fingerprint"),
        c("result_json", s.Text),
    )


def downgrade():
    for name in [
        "material_operations",
        "material_sheet_mappings",
        "material_links",
        "material_corrections",
        "material_pages",
        "material_jobs",
        "material_files",
    ]:
        op.drop_table(name)
