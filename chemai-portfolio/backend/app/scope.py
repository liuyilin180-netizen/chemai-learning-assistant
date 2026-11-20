from sqlalchemy import select

from app.errors import ApiError
from app.models import Account, Classroom, StudentEnrollment, TeachingAssignment


def require(account, role):
    if account.role != role:
        raise ApiError(403, "FORBIDDEN", "当前身份无权访问此页面")


def teaching_scope(db, teacher_id):
    return (
        select(StudentEnrollment.student_id)
        .join(
            TeachingAssignment,
            TeachingAssignment.class_id == StudentEnrollment.class_id,
        )
        .where(
            TeachingAssignment.teacher_id == teacher_id,
            TeachingAssignment.active.is_(True),
            StudentEnrollment.active.is_(True),
        )
    )


def class_scope(teacher_id):
    return (
        select(Classroom)
        .join(TeachingAssignment, TeachingAssignment.class_id == Classroom.id)
        .where(
            TeachingAssignment.teacher_id == teacher_id,
            TeachingAssignment.active.is_(True),
        )
    )


def require_class(db, teacher_id, class_id):
    if not db.scalar(class_scope(teacher_id).where(Classroom.id == class_id)):
        raise ApiError(403, "CLASS_FORBIDDEN", "当前没有该班级的教学权限")


def student_summary(db, sid):
    student = db.get(Account, sid)
    if not student or not student.active or student.role != "student":
        raise ApiError(404, "NOT_FOUND", "没有可访问的学生记录")
    return {"id": student.id, "display_name": student.display_name}
