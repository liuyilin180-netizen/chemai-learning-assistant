"""Add teaching content without changing foundation or roster rows."""
from alembic import op
import sqlalchemy as s

revision = "0003_content"
down_revision = "0002_roster"
branch_labels = depends_on = None


def col(name, type_=s.String, fk=None, pk=False, nullable=False):
    args = [name, type_()]
    if fk:
        args.append(s.ForeignKey(fk))
    return s.Column(*args, primary_key=pk, nullable=nullable)


def upgrade():
    owner = "teacher_profiles.account_id"
    op.create_table("questions", col("id", pk=True), col("owner_id", fk=owner), col("source_key", nullable=True), col("source_json", s.Text), col("draft_json", s.Text), col("version", s.Integer), s.UniqueConstraint("owner_id", "source_key"))
    op.create_table("question_revisions", col("id", pk=True), col("question_id", fk="questions.id"), col("draft_version", s.Integer), col("content_json", s.Text), col("confirmed_at", s.Integer), col("confirmed_by", fk=owner), s.UniqueConstraint("question_id", "draft_version"))
    op.create_table("question_assets", col("id", pk=True), col("question_id", fk="questions.id"), col("filename"), col("kind"), col("digest"))
    op.create_table("paper_drafts", col("id", pk=True), col("owner_id", fk=owner), col("version", s.Integer), col("content_json", s.Text))
    op.create_table("publication_previews", col("id", pk=True), col("owner_id", fk=owner), col("paper_id", fk="paper_drafts.id"), col("paper_version", s.Integer), col("snapshot_json", s.Text), col("created_at", s.Integer))
    op.create_table("published_tasks", col("id", pk=True), col("owner_id", fk=owner), col("paper_id", fk="paper_drafts.id"), col("paper_version", s.Integer), col("class_id", fk="classrooms.id"), col("snapshot_json", s.Text), col("policy_version", s.Integer), col("created_at", s.Integer), s.UniqueConstraint("paper_id", "paper_version"))
    op.create_table("task_policies", col("task_id", fk="published_tasks.id", pk=True), col("version", s.Integer, pk=True), col("policy_json", s.Text), col("changed_by", fk=owner), col("changed_at", s.Integer))
    op.create_table("student_assignments", col("task_id", fk="published_tasks.id", pk=True), col("student_id", fk="student_profiles.account_id", pk=True))
    op.create_table("content_operations", col("owner_id", fk=owner, pk=True), col("request_key", pk=True), col("fingerprint"), col("kind"), col("target_id"), col("result_json", s.Text))


def downgrade():
    for name in ["content_operations", "student_assignments", "task_policies", "published_tasks", "publication_previews", "paper_drafts", "question_assets", "question_revisions", "questions"]:
        op.drop_table(name)
