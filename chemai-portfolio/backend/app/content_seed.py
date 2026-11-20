"""Small, traceable course adaptation. Never changes source or confirms questions."""
import hashlib
import json
from pathlib import Path
from sqlalchemy import select
from app.config import ROOT
from app.database import make_engine, session_factory
from app.content_models import Question, QuestionAsset
from app.models import Account

SOURCE = ROOT.parent / ".runtime/ChemAI-源码-20260922/chemai-backend/data/exam_questions/01_全国卷/2020/2020年全国卷高考化学.json"


def dump(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def candidates():
    original = json.loads(SOURCE.read_text(encoding="utf-8-sig"))
    source_hash = hashlib.sha256(SOURCE.read_bytes()).hexdigest()
    adapted = {
        "T1": {
            "stem": "国家卫健委公布的新型冠状病毒肺炎诊疗方案指出，乙醚、75%乙醇、含氯消毒剂、过氧乙酸（$\\mathrm{CH_3COOOH}$）、氯仿等均可有效灭活病毒。对于上述化学药品，下列说法错误的是（　）",
            "choices": ["$\\mathrm{CH_3CH_2OH}$ 能与水互溶", "$\\mathrm{NaClO}$ 通过氧化灭活病毒", "过氧乙酸相对分子质量为76", "氯仿的化学名称是四氯化碳"],
            "page": "page_01.png", "notes": ["按page_01.png逐项对照题干、四选项及D答案；75%乙醇OCR修复，公式空格规范化。", "原page_image误指向第2题结构图，改关联正确原页。题干不需要结构图。", "从题干中分离分析/解答/点评；保留原分析字段供核对，不自动确认为AI审核。"],
        },
        "T5": {
            "stem": "1934年约里奥–居里夫妇在核反应中用α粒子（即氦核 $^{4}_{2}\\mathrm{He}$）轰击金属原子 $^{W}_{Z}\\mathrm{X}$，得到核素 $^{30}_{Z+2}\\mathrm{Y}$，开创了人造放射性核素的先河：$^{W}_{Z}\\mathrm{X}+{}^{4}_{2}\\mathrm{He}\\to{}^{30}_{Z+2}\\mathrm{Y}+{}^{1}_{0}\\mathrm{n}$。其中元素X、Y的最外层电子数之和为8。下列叙述正确的是（　）",
            "choices": ["$^{W}_{Z}\\mathrm{X}$ 的相对原子质量为26", "X、Y均可形成三氯化物", "X的原子半径小于Y的", "Y仅有一种含氧酸"],
            "page": "page_05.png", "notes": ["按page_05.png逐项对照题干、四选项及B答案；恢复质量数W、原子序数Z及中子下标0，规范公式。", "拆分题干和分析；仅引用原答案与analysis，不新编化学关系。"],
        },
    }
    for q in original["questions"]:
        number = q["question_number"]
        ready = adapted.get(number)
        raw_stem = q["content"].split("【分析】")[0].split("【解答】")[0]
        content = {"title": f"课程素材 {number}", "question_type": q["question_type"], "stem": ready["stem"] if ready else raw_stem,
                   "choices": ready["choices"] if ready else [], "answer": q.get("answer", ""), "analysis": q.get("analysis", ""),
                   "issues": [] if ready else ["公式、选项及图文尚未逐项对照原页，请先修订资料"], "reviewed_materials": False, "assets": [], "tables": []}
        source = {"label": "课程提供：2020年全国卷高考化学（未作官方真实性认证）", "path": SOURCE.relative_to(ROOT.parent).as_posix(), "sha256": source_hash,
                  "number": number, "original": q, "adaptations": ready["notes"] if ready else ["仅拆分分析标记，未完成素材校对"], "page": ready["page"] if ready else q["page_image"]}
        yield number, content, source


def seed_content(settings):
    engine = make_engine(settings.database_url)
    with session_factory(engine).begin() as db:
        if not db.get(Account, "teacher-demo"):
            return
        for number, content, source in candidates():
            existing = db.scalar(select(Question).where(Question.owner_id == "teacher-demo", Question.source_key == number))
            qid = existing.id if existing else "course-" + number.lower()
            if not existing:
                db.add(Question(id=qid, owner_id="teacher-demo", source_key=number, source_json=dump(source), draft_json=dump(content), version=1))
                db.flush()
            else:
                source = json.loads(existing.source_json)
            filename = source["page"]
            path = SOURCE.parent / "figures" / filename
            if path.is_file() and path.resolve().parent == (SOURCE.parent / "figures").resolve():
                data = path.read_bytes()
                digest = hashlib.sha256(data).hexdigest()
                asset = db.get(QuestionAsset, qid + "-source")
                if asset and asset.digest != digest:
                    raise ValueError("来源图片已变化，保留现有题目与资产，须重新核对")
                private = settings.state_dir / "content-assets"
                private.mkdir(exist_ok=True)
                stored_name = digest + path.suffix.lower()
                stored = private / stored_name
                if stored.exists():
                    if hashlib.sha256(stored.read_bytes()).hexdigest() != digest:
                        raise ValueError("私有图片摘要不匹配，保留现场待核对")
                else:
                    with stored.open("xb") as file:
                        file.write(data)
                if asset:
                    asset.filename = stored_name
                else:
                    db.add(QuestionAsset(id=qid + "-source", question_id=qid, filename=stored_name, kind="source_page", digest=digest))
    engine.dispose()
