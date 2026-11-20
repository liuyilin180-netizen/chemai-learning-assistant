"""Teacher-scoped roster operations. CSV never grants identity or class permissions."""

import csv
import hashlib
import io
import json
import re
import secrets
from collections import Counter
from typing import Annotated

from fastapi import Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.models import (
    Account,
    ClassEnrollmentPermit,
    Classroom,
    RosterImport,
    RosterImportRow,
    StudentEnrollment,
)
from app.scope import (
    class_scope,
    require,
    require_class,
    student_summary,
    teaching_scope,
)


class PreviewInput(BaseModel):
    class_id: str = Field(min_length=1, max_length=128)
    request_key: str = Field(pattern=r"^[A-Za-z0-9_-]{8,100}$")
    filename: str = Field(min_length=1, max_length=255)
    csv_text: str = Field(min_length=1, max_length=262145)


def parse_csv(content, filename):
    try:
        raw = content.encode("utf-8", errors="strict")
    except UnicodeError:
        raise ApiError(422, "INVALID_CSV", "请使用有效UTF-8编码的CSV")
    if len(raw) > 256 * 1024:
        raise ApiError(422, "CSV_TOO_LARGE", "CSV不得超过256KiB")
    if (
        not filename.lower().endswith(".csv")
        or "\ufffd" in content
        or "\x00" in content
    ):
        raise ApiError(422, "INVALID_CSV", "请选择有效UTF-8编码的.csv文件")
    try:
        reader = csv.reader(
            io.StringIO(content.removeprefix("\ufeff"), newline=""), strict=True
        )
        if next(reader, None) != ["student_number", "name"]:
            raise ApiError(
                422,
                "INVALID_HEADERS",
                "表头必须为student_number,name，不能缺失、重复或增加字段",
            )
        rows = []
        for row in reader:
            if not row:
                continue
            if len(row) != 2:
                raise ApiError(422, "INVALID_CSV", f"第{reader.line_num}行列数不正确")
            rows.append((reader.line_num, row[0].strip(), row[1].strip()))
            if len(rows) > 200:
                raise ApiError(422, "TOO_MANY_ROWS", "每次最多200行学生数据")
        if not rows:
            raise ApiError(422, "EMPTY_CSV", "CSV没有学生数据")
        return rows
    except csv.Error:
        raise ApiError(422, "INVALID_CSV", "CSV引号或结构有误，请检查原文件")


def eligible(db, class_id, student_id):
    account = db.get(Account, student_id)
    permit = db.get(ClassEnrollmentPermit, (class_id, student_id))
    return bool(
        account
        and account.active
        and account.role == "student"
        and permit
        and permit.active
    )


def install_roster(app, database, current, now):
    DB = Annotated[Session, Depends(database)]
    USER = Annotated[Account, Depends(current)]

    def classes(db, tid):
        return [
            {"id": c.id, "name": c.name}
            for c in db.scalars(class_scope(tid).order_by(Classroom.name, Classroom.id))
        ]

    def info(db, tid, account):
        visible = (
            select(Classroom)
            .join(StudentEnrollment, StudentEnrollment.class_id == Classroom.id)
            .where(
                StudentEnrollment.student_id == account.id,
                StudentEnrollment.active.is_(True),
                Classroom.id.in_(select(class_scope(tid).subquery().c.id)),
            )
        )
        return {
            **student_summary(db, account.id),
            "student_number": account.identifier,
            "classes": [
                {"id": c.id, "name": c.name}
                for c in db.scalars(visible.order_by(Classroom.name, Classroom.id))
            ],
        }

    def operation(db, account, import_id=None, request_key=None):
        require(account, "teacher")
        query = select(RosterImport).where(RosterImport.owner_id == account.id)
        query = (
            query.where(RosterImport.id == import_id)
            if import_id
            else query.where(RosterImport.request_key == request_key)
        )
        found = db.scalar(query)
        if not found:
            raise ApiError(404, "IMPORT_NOT_FOUND", "没有可访问的原请求记录")
        require_class(db, account.id, found.class_id)
        return found

    def snapshot(db, found):
        result = {
            "id": found.id,
            "request_key": found.request_key,
            "class_id": found.class_id,
            "filename": found.filename,
            "state": found.state,
            "expires_at": found.expires_at,
            "expired": found.state == "preview" and found.expires_at <= now(),
        }
        if found.state == "finished":
            return {**result, **json.loads(found.result_json)}
        rows = [
            {
                "row_number": r.row_number,
                "student_number": r.input_number,
                "name": r.input_name,
                "status": r.preview_status,
                "reason": r.reason,
            }
            for r in db.scalars(
                select(RosterImportRow)
                .where(RosterImportRow.import_id == found.id)
                .order_by(RosterImportRow.row_number)
            )
        ]
        return {
            **result,
            "rows": rows,
            "summary": dict(Counter(r["status"] for r in rows)),
        }

    def mutation(db, request):
        # End dependency reads, then revalidate the actual session in the write transaction.
        db.rollback()
        db.execute(text("BEGIN IMMEDIATE"))
        account = current(request, db)
        require(account, "teacher")
        return account

    @app.get("/api/teacher/classes")
    def get_classes(account: USER, db: DB):
        require(account, "teacher")
        return {"items": classes(db, account.id)}

    @app.get("/api/teacher/roster")
    def roster(
        account: USER,
        db: DB,
        class_id: str | None = None,
        q: str = Query("", max_length=100),
        page: int = Query(1, ge=1),
        page_size: int = Query(20, ge=1, le=50),
    ):
        require(account, "teacher")
        ids = teaching_scope(db, account.id)
        if class_id:
            require_class(db, account.id, class_id)
            ids = ids.where(StudentEnrollment.class_id == class_id)
        query = select(Account).where(
            Account.id.in_(ids), Account.role == "student", Account.active.is_(True)
        )
        term = q.strip()
        if term:
            query = query.where(
                or_(
                    Account.identifier.contains(term, autoescape=True),
                    Account.display_name.contains(term, autoescape=True),
                )
            )
        total = db.scalar(select(func.count()).select_from(query.subquery()))
        found = db.scalars(
            query.order_by(Account.identifier, Account.id)
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        return {
            "items": [info(db, account.id, s) for s in found],
            "total": total,
            "page": page,
            "page_size": page_size,
        }

    @app.get("/api/teacher/roster/imports")
    def find_import(request_key: str, account: USER, db: DB):
        return snapshot(db, operation(db, account, request_key=request_key))

    @app.get("/api/teacher/roster/imports/{import_id}")
    def get_import(import_id: str, account: USER, db: DB):
        return snapshot(db, operation(db, account, import_id=import_id))

    @app.get("/api/teacher/roster/{student_id}")
    def detail(student_id: str, account: USER, db: DB):
        require(account, "teacher")
        if not db.scalar(
            teaching_scope(db, account.id).where(
                StudentEnrollment.student_id == student_id
            )
        ):
            raise ApiError(404, "NOT_FOUND", "没有可访问的学生记录")
        student_summary(db, student_id)
        return info(db, account.id, db.get(Account, student_id))

    @app.get("/api/teacher/classes/{class_id}/candidates")
    def candidates(
        class_id: str, account: USER, db: DB, q: str = Query("", max_length=100)
    ):
        require(account, "teacher")
        require_class(db, account.id, class_id)
        query = (
            select(Account)
            .join(ClassEnrollmentPermit, ClassEnrollmentPermit.student_id == Account.id)
            .where(
                ClassEnrollmentPermit.class_id == class_id,
                ClassEnrollmentPermit.active.is_(True),
                Account.active.is_(True),
                Account.role == "student",
            )
        )
        if q.strip():
            query = query.where(
                or_(
                    Account.identifier.contains(q.strip(), autoescape=True),
                    Account.display_name.contains(q.strip(), autoescape=True),
                )
            )
        found = db.scalars(query.order_by(Account.identifier).limit(50))
        return {
            "items": [
                {
                    "id": s.id,
                    "student_number": s.identifier,
                    "display_name": s.display_name,
                    "already_present": bool(
                        (e := db.get(StudentEnrollment, (s.id, class_id))) and e.active
                    ),
                }
                for s in found
            ]
        }

    @app.post("/api/teacher/roster/imports/preview")
    def preview(body: PreviewInput, request: Request, account: USER, db: DB):
        require(account, "teacher")
        parsed = parse_csv(body.csv_text, body.filename)
        fingerprint = hashlib.sha256(
            json.dumps(
                [body.class_id, body.filename, parsed], ensure_ascii=False
            ).encode()
        ).hexdigest()
        account = mutation(db, request)
        require_class(db, account.id, body.class_id)
        found = db.scalar(
            select(RosterImport).where(
                RosterImport.owner_id == account.id,
                RosterImport.request_key == body.request_key,
            )
        )
        if found:
            if found.fingerprint != fingerprint:
                raise ApiError(
                    409, "REQUEST_CONFLICT", "同次操作的输入已变化，请创建新的预览"
                )
            result = snapshot(db, found)
            db.commit()
            return result
        found = RosterImport(
            id=secrets.token_urlsafe(24),
            owner_id=account.id,
            class_id=body.class_id,
            request_key=body.request_key,
            fingerprint=fingerprint,
            filename=body.filename,
            created_at=now(),
            expires_at=now() + 1800,
            state="preview",
        )
        db.add(found)
        db.flush()
        seen = set()
        for line, number, name in parsed:
            sid = None
            status, reason = "invalid", "学号须为4—12位数字，姓名不能为空且最多80字"
            if (
                re.fullmatch(r"[0-9]{4,12}", number)
                and 0 < len(name) <= 80
                and all(ord(c) >= 32 for c in name)
            ):
                if number in seen:
                    status, reason = "duplicate", "文件中重复学号，仅处理首次出现的行"
                else:
                    student = db.scalar(
                        select(Account).where(Account.identifier == number)
                    )
                    if not student or not eligible(db, body.class_id, student.id):
                        reason = "无法匹配可加入的学生"
                    elif student.display_name != name:
                        reason = "姓名与该授权学生身份不一致，请核对"
                    else:
                        sid = student.id
                        enrollment = db.get(StudentEnrollment, (sid, body.class_id))
                        status, reason = (
                            ("already_present", "已在该班名单，无需重复加入")
                            if enrollment and enrollment.active
                            else ("ready", "可加入，尚未保存")
                        )
                seen.add(number)
            db.add(
                RosterImportRow(
                    import_id=found.id,
                    row_number=line,
                    student_id=sid,
                    input_number=number,
                    input_name=name,
                    preview_status=status,
                    reason=reason,
                )
            )
        db.flush()
        result = snapshot(db, found)
        db.commit()
        return result

    @app.post("/api/teacher/roster/imports/{import_id}/confirm")
    def confirm(import_id: str, request: Request, account: USER, db: DB):
        account = mutation(db, request)
        found = operation(db, account, import_id=import_id)
        if found.state == "finished":
            result = snapshot(db, found)
            db.commit()
            return result
        if found.expires_at <= now():
            raise ApiError(410, "PREVIEW_EXPIRED", "预览已过期，请重新预览后确认")
        results = []
        rows = db.scalars(
            select(RosterImportRow)
            .where(RosterImportRow.import_id == found.id)
            .order_by(RosterImportRow.row_number)
        ).all()
        for row in rows:
            status, reason = "skipped", row.reason
            if row.preview_status == "invalid":
                status = "rejected"
            elif row.preview_status == "ready":
                student = db.get(Account, row.student_id)
                if (
                    not eligible(db, found.class_id, row.student_id)
                    or student.identifier != row.input_number
                    or student.display_name != row.input_name
                ):
                    status, reason = "rejected", "该行身份或加入许可已变化，未加入"
                else:
                    enrollment = db.get(
                        StudentEnrollment, (row.student_id, found.class_id)
                    )
                    if enrollment and enrollment.active:
                        reason = "已在该班名单，无需重复加入"
                    else:
                        if enrollment:
                            enrollment.active = True
                        else:
                            db.add(
                                StudentEnrollment(
                                    student_id=row.student_id,
                                    class_id=found.class_id,
                                    active=True,
                                )
                            )
                        status, reason = "added", "已加入教学名单"
            results.append(
                {
                    "row_number": row.row_number,
                    "student_number": row.input_number,
                    "name": row.input_name,
                    "status": status,
                    "reason": reason,
                }
            )
        found.state = "finished"
        found.result_json = json.dumps(
            {"rows": results, "summary": dict(Counter(r["status"] for r in results))},
            ensure_ascii=False,
        )
        db.flush()
        result = snapshot(db, found)
        db.commit()
        return result
