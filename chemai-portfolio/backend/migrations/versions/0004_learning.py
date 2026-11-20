"""Add the learning/assessment loop without rewriting content or identities."""

from alembic import op
import sqlalchemy as s

revision = "0004_learning"
down_revision = "0003_content"
branch_labels = depends_on = None


def c(name, type_=s.String, fk=None, pk=False, nullable=False):
    args = [name, type_()]
    if fk:
        args.append(s.ForeignKey(fk))
    return s.Column(*args, primary_key=pk, nullable=nullable)


def upgrade():
    student = "student_profiles.account_id"
    op.create_table(
        "learning_redo_grants",
        c("id", pk=True),
        c("task_id", fk="published_tasks.id"),
        c("student_id", fk=student),
        c("deadline", nullable=True),
        c("version", s.Integer),
        c("created_at", s.Integer),
        c("used_at", s.Integer, nullable=True),
    )
    op.create_table(
        "learning_attempts",
        c("id", pk=True),
        c("task_id", fk="published_tasks.id"),
        c("student_id", fk=student),
        c("round_no", s.Integer),
        c("grant_id", fk="learning_redo_grants.id", nullable=True),
        c("state"),
        c("version", s.Integer),
        c("draft_json", s.Text),
        c("submitted_json", s.Text, nullable=True),
        c("submitted_at", s.Integer, nullable=True),
        c("submit_seq", s.Integer),
        c("grade_version", s.Integer),
        c("created_at", s.Integer),
        s.UniqueConstraint("task_id", "student_id", "round_no"),
        s.UniqueConstraint("grant_id"),
        s.CheckConstraint("state IN ('draft','submitted')"),
    )
    op.create_table(
        "learning_grading_drafts",
        c("attempt_id", fk="learning_attempts.id", pk=True),
        c("version", s.Integer),
        c("base_grade_version", s.Integer),
        c("items_json", s.Text),
        c("reason", nullable=True),
        c("note", s.Text),
    )
    op.create_table(
        "learning_grade_versions",
        c("attempt_id", fk="learning_attempts.id", pk=True),
        c("version", s.Integer, pk=True),
        c("items_json", s.Text),
        c("summary_json", s.Text),
        c("reason", nullable=True),
        c("note", s.Text),
        c("published_by", fk="teacher_profiles.account_id"),
        c("published_at", s.Integer),
    )
    op.create_table(
        "learning_wrong_questions",
        c("id", pk=True),
        c("student_id", fk=student),
        c("question_id", fk="questions.id"),
        c("active", s.Boolean),
        c("mastered", s.Boolean),
        c("mastery_source", nullable=True),
        c("archived", s.Boolean),
        c("auto_enabled", s.Boolean),
        c("mastery_seq", s.Integer),
        c("archive_seq", s.Integer),
        c("version", s.Integer),
        c("created_at", s.Integer),
        s.UniqueConstraint("student_id", "question_id"),
    )
    op.create_table(
        "learning_wrong_evidence",
        c("attempt_id", fk="learning_attempts.id", pk=True),
        c("item_index", s.Integer, pk=True),
        c("wrong_id", fk="learning_wrong_questions.id"),
        c("grade_version", s.Integer),
        c("active", s.Boolean),
        s.ForeignKeyConstraint(
            ["attempt_id", "grade_version"],
            ["learning_grade_versions.attempt_id", "learning_grade_versions.version"],
        ),
    )
    op.create_table(
        "learning_reviews",
        c("id", pk=True),
        c("wrong_id", fk="learning_wrong_questions.id"),
        c("due_at", s.Integer),
        c("state"),
        c("level", s.Integer),
        c("consecutive_correct", s.Integer),
        c("created_at", s.Integer),
        c("policy"),
        s.CheckConstraint("state IN ('pending','paused','completed','invalidated')"),
    )
    op.create_index(
        "uq_learning_open_review",
        "learning_reviews",
        ["wrong_id"],
        unique=True,
        sqlite_where=s.text("state IN ('pending','paused')"),
    )
    op.create_table(
        "learning_review_completions",
        c("review_id", fk="learning_reviews.id", pk=True),
        c("self_correct", s.Boolean),
        c("completed_at", s.Integer),
        c("next_review_id", fk="learning_reviews.id", nullable=True),
    )
    op.create_table(
        "learning_events",
        s.Column("id", s.Integer(), primary_key=True, autoincrement=True),
        c("actor_id", fk="accounts.id"),
        c("kind"),
        c("entity_id"),
        c("payload_json", s.Text),
        c("created_at", s.Integer),
    )
    op.create_table(
        "learning_operations",
        c("actor_id", fk="accounts.id", pk=True),
        c("request_key", pk=True),
        c("kind"),
        c("target_id"),
        c("fingerprint"),
        c("result_json", s.Text),
    )


def downgrade():
    for name in [
        "learning_operations",
        "learning_events",
        "learning_review_completions",
        "learning_reviews",
        "learning_wrong_evidence",
        "learning_wrong_questions",
        "learning_grade_versions",
        "learning_grading_drafts",
        "learning_attempts",
        "learning_redo_grants",
    ]:
        op.drop_table(name)
