import { useGradingScope } from "./GradingScope";
import { OriginalGradeComparison } from "./OriginalGradeComparison";
import { useEffect, useRef, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import { useAuth } from "./auth";
import { causeTags, knowledgeTags, useWrongTags } from "./wrong-tags";
import { useRosterData } from "./Roster";
import { FormulaText, QuestionPreview } from "./ChemContent";
import { inputDate, isoDate, localDate } from "./TeachingContent";
import {
  LearningProvider,
  ConfirmDialog,
  Problem,
  useLearning,
  localRead,
  localWrite,
  useAlive,
} from "./learning-ui";
import type {
  Attempt,
  AttemptMeta,
  Task,
  Question,
  Result,
  Summary,
  Grading,
  Grade,
  Wrong,
  Review,
} from "./learning-types";
import { gradeNames } from "./learning-types";
import "./learning.css";
import { AIGrading } from "./Assistance";
import { PaperQueue } from "./Workspace";
import { personName } from "./presentation";

type View = "task" | "result" | "grading" | "wrong" | "review";
export function LearningPage({ view }: { view: View }) {
  const { user } = useAuth();
  if (!user || user.role !== (view === "grading" ? "teacher" : "student"))
    return (
      <main className="dashboard">
        <Problem>当前身份无权访问此页面</Problem>
      </main>
    );
  return (
    <main className="dashboard learning-main" key={user.id + view}>
      <LearningProvider>
        {view !== "grading" && (
          <nav className="learning-tabs">
            <Link to="/student/tasks">学习任务</Link>
            <Link to="/student/wrong">错题本</Link>
            <Link to="/student/review">复习中心</Link>
          </nav>
        )}
        {view === "task" ? (
          <TaskWork />
        ) : view === "result" ? (
          <Results />
        ) : view === "grading" ? (
          <GradingWork />
        ) : view === "wrong" ? (
          <WrongWork />
        ) : (
          <ReviewWork />
        )}
      </LearningProvider>
    </main>
  );
}
function FetchState({ r }: { r: { loading: boolean; error: string } }) {
  const ops = useLearning();
  return r.loading ? (
    <p role="status">正在读取…</p>
  ) : r.error ? (
    <>
      <Problem>{r.error}</Problem>
      <button onClick={ops.reload}>重新读取</button>
    </>
  ) : null;
}
export function PublicQuestion({ question, showChoices = true }: { question: Question; showChoices?: boolean }) {
  return (
    <div className="question-preview">
      <p>
        <FormulaText text={question.stem} />
      </p>
      {showChoices && question.choices.map((x, i) => (
        <p key={i}>
          <b>{"ABCDEFGH"[i]}.</b> <FormulaText text={x} />
        </p>
      ))}
      {question.tables.map((t, i) => (
        <div className="content-table-scroll" key={i}>
          <table>
            <tbody>
              {t.map((r, j) => (
                <tr key={j}>
                  {r.map((c, k) => (
                    <td key={k}>
                      <FormulaText text={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {question.assets.map((id) => (
        <img
          key={id}
          src={"/api/student/question-assets/" + encodeURIComponent(id)}
          alt="题目图片"
        />
      ))}
    </div>
  );
}
function Reference({
  value,
}: {
  value?: { answer: string; analysis: string };
}) {
  return value ? (
    <section className="answer-basis">
      <b>
        参考答案：
        <FormulaText text={value.answer} />
      </b>
      <p>
        <FormulaText text={value.analysis} />
      </p>
    </section>
  ) : (
    <p className="muted">参考答案与解析尚未开放。</p>
  );
}
function GradeSummary({ value }: { value: Summary }) {
  return (
    <div className="grade-summary">
      <p>
        正确 {value.correct} · 部分正确 {value.partial} · 错误 {value.wrong}
      </p>
      <p>
        题数正确率：
        {value.correct_rate === null
          ? "暂无已判定题"
          : (value.correct_rate * 100).toFixed(1) + "%"}
        （完全正确 / 已判定{value.graded}题）
      </p>
      {value.score !== null ? (
        <strong>
          得分 {value.score} / {value.maximum}
        </strong>
      ) : (
        <p className="muted">
          {value.score_state === "partial"
            ? "分值未完整配置，不显示整卷总分。"
            : "本次任务未设置分值。"}
        </p>
      )}
    </div>
  );
}

function TaskWork() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const ops = useLearning();
  const r = useRosterData<Task>("/student/tasks/" + id, ops.generation);
  async function start(redo: boolean) {
    const result = await ops.run<AttemptMeta>(
      `/student/tasks/${id}/start`,
      { redo },
      redo ? "开始或恢复重做" : "开始首次作答",
    );
    if (result) {
      setParams({ attempt: result.id });
      ops.reload();
    }
  }
  const task = r.data;
  const selected =
    task?.attempts.find((a) => a.id === params.get("attempt")) ??
    task?.attempts.filter((a) => a.state === "draft").at(-1) ??
    task?.attempts.at(-1);
  return (
    <>
      <FetchState r={r} />
      {task && !r.loading && !r.error && (
        <>
          <div className="greeting">
            <span className="eyebrow">LEARN WITH CURIOSITY</span>
            <h1>{task.title}</h1>
            <p>
              {task.kind === "exam" ? "考试" : "平时练习"} ·{" "}
              {task.questions.length}题
            </p>
          </div>
          <div className="learning-actions">
            {!task.attempts.length && (
              <button
                className="primary"
                disabled={
                  ops.busy ||
                  !!ops.pending ||
                  (task.deadline !== null &&
                    Date.parse(task.deadline) <= task.server_time * 1000)
                }
                onClick={() => void start(false)}
              >
                开始首次作答
              </button>
            )}
            {task.grants.some((g) => !g.used && !g.expired) && (
              <button
                disabled={ops.busy || !!ops.pending}
                onClick={() => void start(true)}
              >
                开始或继续重做
              </button>
            )}
          </div>
          {!task.attempts.length && (
            <section className="panel">
              <p>首次截止：{localDate(task.deadline)}</p>
              <p>开始后可保存草稿，交卷前请核对答案。</p>
            </section>
          )}
          {!!task.attempts.length && (
            <label className="learning-round">
              查看作答轮次
              <select
                value={selected?.id ?? ""}
                onChange={(e) => setParams({ attempt: e.target.value })}
              >
                {task.attempts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.round_no === 0 ? "首次作答" : `独立重做 ${a.round_no}`} ·{" "}
                    {a.state === "submitted" ? "已交卷" : "未提交"}
                  </option>
                ))}
              </select>
            </label>
          )}
          {selected && (
            <AttemptLoader
              key={selected.id + ops.generation}
              id={selected.id}
              task={task}
            />
          )}
        </>
      )}
    </>
  );
}
type DraftLocal = { version: number; answers: string[] };
function AttemptLoader({ id, task }: { id: string; task: Task }) {
  const ops = useLearning();
  const r = useRosterData<Attempt>("/student/attempts/" + id, ops.generation);
  return (
    <>
      <FetchState r={r} />
      {r.data && !r.loading && !r.error && (
        <AttemptForm attempt={r.data} task={task} />
      )}
    </>
  );
}
function AttemptForm({ attempt, task }: { attempt: Attempt; task: Task }) {
  const { user } = useAuth();
  const ops = useLearning(),
    navigate = useNavigate();
  const alive = useAlive();
  const key = `chemai:learning:draft:${user!.id}:${attempt.id}`;
  const cached = useRef(localRead<DraftLocal>(key));
  const initial =
    cached.current &&
    cached.current.answers?.length === attempt.answers.length &&
    cached.current.answers.every((x) => typeof x === "string") &&
    attempt.state === "draft"
      ? cached.current
      : null;
  const [answers, setAnswers] = useState(initial?.answers ?? attempt.answers),
    [version, setVersion] = useState(attempt.version),
    [saved, setSaved] = useState(JSON.stringify(attempt.answers));
  const [conflict, setConflict] = useState(
    !!initial &&
      initial.version !== attempt.version &&
      JSON.stringify(initial.answers) !== JSON.stringify(attempt.answers),
  );
  const [blocked, setBlocked] = useState(false),
    [index, setIndex] = useState(0),
    [missing, setMissing] = useState<number[] | null>(null),
    [tick, setTick] = useState(Date.now());
  const offset = useRef(attempt.server_time * 1000 - Date.now());
  const questionHeading = useRef<HTMLHeadingElement>(null), jumpAfterClose = useRef(false);
  useEffect(() => {
    if (!jumpAfterClose.current || missing !== null) return;
    jumpAfterClose.current = false;
    questionHeading.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    questionHeading.current?.focus({ preventScroll: true });
  }, [index, missing]);
  const dirty = JSON.stringify(answers) !== saved;
  const readOnly =
    attempt.read_only ||
    attempt.state !== "draft" ||
    (attempt.deadline !== null &&
      tick + offset.current >= Date.parse(attempt.deadline));
  useEffect(() => {
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (attempt.state === "draft" && dirty)
      localWrite(key, { answers, version });
    else localWrite(key, null);
  }, [answers, version, dirty, key, attempt.state]);
  function edit(value: string) {
    const next = answers.map((x, i) => (i === index ? value : x));
    setAnswers(next);
    setBlocked(false);
    localWrite(key, { answers: next, version });
  }
  async function save(): Promise<number | null> {
    if (readOnly || conflict || ops.busy || ops.pending) return null;
    const frozen = [...answers];
    const result = await ops.run<AttemptMeta>(
      `/student/attempts/${attempt.id}/draft`,
      { expected_version: version, answers: frozen },
      "保存作答草稿",
      true,
    );
    if (!alive.current) return null;
    if (!result) {
      localWrite(key, { answers, version });
      setBlocked(true);
      return null;
    }
    setVersion(result.version);
    setSaved(JSON.stringify(frozen));
    setBlocked(false);
    return result.version;
  }
  useEffect(() => {
    if (!dirty || blocked || conflict || readOnly || ops.busy || ops.pending)
      return;
    const timer = setTimeout(() => void save(), 1000);
    return () => clearTimeout(timer);
  }, [
    answers,
    version,
    saved,
    blocked,
    conflict,
    readOnly,
    ops.busy,
    ops.pending,
  ]);
  async function sendSubmit(confirm: boolean) {
    let current = version;
    if (dirty) {
      const stored = await save();
      if (stored === null) return;
      current = stored;
    }
    const result = await ops.run<
      AttemptMeta | { requires_confirmation: true; unanswered: number[] }
    >(
      `/student/attempts/${attempt.id}/submit`,
      { expected_version: current, confirm_unanswered: confirm },
      "提交本次作答",
    );
    if (!alive.current) return;
    if (!result) {
      localWrite(key, { answers, version: current });
      setBlocked(true);
      return;
    }
    if ("requires_confirmation" in result) setMissing(result.unanswered);
    else {
      localWrite(key, null);
      navigate(`/student/attempts/${result.id}/result`);
    }
  }
  const q = task.questions[index]!;
  return (
    <section className="learning-answer panel">
      <div className="content-row">
        <h2>
          {attempt.round_no === 0 ? "首次作答" : `独立重做 ${attempt.round_no}`}
        </h2>
        <span className="pill">
          {answers.filter((x) => x.trim()).length}/{answers.length} 已作答
        </span>
      </div>
      <p>本轮截止：{localDate(attempt.deadline)}</p>
      <p role="status">
        {readOnly
          ? attempt.state === "submitted"
            ? attempt.source_kind === "paper"
              ? "教师已确认录入纸质答卷，原答案只读保留。"
              : "本轮已交卷，原答案保留。"
            : "已到截止时间，草稿只读保留；教师延长后可继续。"
          : dirty
            ? ops.busy
              ? "正在保存，当前新输入仍保留在本机…"
              : "有本机未同步输入，尚未全部保存到服务端"
            : "已保存到服务端"}
      </p>
      <div className="learning-actions">
        {attempt.state === "submitted" && (
          <Link
            className="button primary"
            to={`/student/attempts/${attempt.id}/result`}
          >
            查看本轮结果
          </Link>
        )}
      </div>
      {(conflict || blocked) && (
        <section className="learning-conflict">
          <Problem>
            {conflict
              ? "本机输入与服务端版本不同，请核对后选择。"
              : "保存未确认成功，当前输入已保留。"}
          </Problem>
          <button onClick={ops.reload}>读取最新草稿并保留本机输入</button>
          {conflict && (
            <>
              <details>
                <summary>查看服务端已保存答案</summary>
                {attempt.answers.map((a, i) => (
                  <p key={i}>
                    第{i + 1}题：{a || "未作答"}
                  </p>
                ))}
              </details>
              <button
                onClick={() => {
                  setAnswers(attempt.answers);
                  setSaved(JSON.stringify(attempt.answers));
                  setVersion(attempt.version);
                  setConflict(false);
                  setBlocked(false);
                }}
              >
                采用服务端草稿
              </button>
              <button
                disabled={readOnly}
                onClick={() => {
                  setVersion(attempt.version);
                  setSaved(JSON.stringify(attempt.answers));
                  setConflict(false);
                  setBlocked(false);
                }}
              >
                核对后保留本机输入并继续
              </button>
            </>
          )}
        </section>
      )}
      <nav className="question-navigation" aria-label="题目导航">
        {task.questions.map((_, i) => (
          <button
            key={i}
            className={
              (i === index ? "current " : "") +
              (answers[i]?.trim() ? "answered" : "")
            }
            aria-current={i === index ? "step" : undefined}
            aria-label={`第${i + 1}题，${answers[i]?.trim() ? "已作答" : "未作答"}`}
            onClick={() => {
              if (dirty && !blocked) void save();
              setIndex(i);
            }}
          >
            {i + 1}
          </button>
        ))}
      </nav>
      <div className="content-row"><h3 ref={questionHeading} tabIndex={-1} className="answer-question-heading">第{index + 1}题</h3><span className="pill">{({single_choice:"单选题",multiple_choice:"多选题",fill_blank:"填空题",short_answer:"简答题",calculation:"计算题"} as Record<string,string>)[q.question_type] || "文字作答"}</span></div>
      <PublicQuestion question={q} showChoices={!q.question_type.includes("choice")} />
      <fieldset disabled={readOnly || conflict} className="answer-input">
        <legend>你的作答</legend>
        {q.question_type.includes("choice") ? (
          q.choices.map((choice, i) => {
            const letter = "ABCDEFGH"[i]!;
            return (
              <label className="answer-option" key={letter}>
                <input
                  type={
                    q.question_type === "single_choice" ? "radio" : "checkbox"
                  }
                  name={attempt.id + "-" + index}
                  aria-label={`选择${letter}`}
                  checked={answers[index]?.includes(letter)}
                  onChange={(e) =>
                    edit(
                      q.question_type === "single_choice"
                        ? letter
                        : e.target.checked
                          ? (answers[index] + letter).split("").sort().join("")
                          : answers[index]!.replace(letter, ""),
                    )
                  }
                />
                <span className="answer-letter">{letter}</span><span className="answer-option-text"><FormulaText text={choice}/></span>
              </label>
            );
          })
        ) : (
          <label>
            答案与推导
            <textarea
              aria-label="答案与推导"
              rows={7}
              maxLength={10000}
              value={answers[index] ?? ""}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
        )}
        <button onClick={() => edit("")}>清空本题</button>
      </fieldset>
      {!q.question_type.includes("choice") && !!answers[index] && (
        <details>
          <summary>作答预览</summary>
          <FormulaText text={answers[index]!} />
        </details>
      )}
      <div className="learning-actions">
        <button disabled={index === 0} onClick={() => setIndex((i) => i - 1)}>
          上一题
        </button>
        <button
          disabled={index === task.questions.length - 1}
          onClick={() => setIndex((i) => i + 1)}
        >
          下一题
        </button>
      </div>
      {attempt.state === "draft" && (
        <div className="learning-submit">
          <button
            disabled={readOnly || conflict || ops.busy || !!ops.pending}
            onClick={() => void save()}
          >
            保存草稿
          </button>
          <button
            className="primary"
            disabled={readOnly || conflict || ops.busy || !!ops.pending}
            onClick={() => void sendSubmit(false)}
          >
            提交本次作答
          </button>
        </div>
      )}
      {missing && (
        <ConfirmDialog
          title="还有未作答题目"
          confirmLabel="仍要提交"
          onClose={() => setMissing(null)}
          disabled={ops.busy || !!ops.pending}
          onConfirm={() => void sendSubmit(true)}
        >
          <p>
            还有{missing.length}题未作答：{missing.join("、")}
            。确认提交将保留未作答事实。
          </p>
          <nav className="unanswered-jumps" aria-label="定位未作答题目">{missing.filter(n => Number.isInteger(n) && n >= 1 && n <= task.questions.length).map(n => <button key={n} disabled={ops.busy || !!ops.pending} onClick={() => { jumpAfterClose.current = true; setIndex(n - 1); setMissing(null); }}>返回第{n}题</button>)}</nav>
        </ConfirmDialog>
      )}
    </section>
  );
}

function Results() {
  const { id = "" } = useParams();
  const ops = useLearning();
  const r = useRosterData<Result>(
    `/student/attempts/${id}/result`,
    ops.generation,
  );
  return (
    <>
      <nav className="learning-actions" aria-label="页面返回">
        <Link to={r.data?.attempt.state === "submitted" ? "/student/tasks?tab=completed" : "/student/tasks"}>返回任务列表</Link>
        {r.data && <Link to={`/student/tasks/${r.data.attempt.task_id}`} state={{ taskListTab: r.data.attempt.state === "submitted" ? "completed" : "pending" }}>返回本任务与重做</Link>}
      </nav>
      <FetchState r={r} />
      {r.data && !r.loading && !r.error && (
        <>
          <div className="greeting">
            {r.data.attempt.source_kind === "paper" && (
              <p className="pill">纸质答卷 · 教师录入</p>
            )}
            <span className="eyebrow">LEARNING RECORD</span>
            <h1>{r.data.title}</h1>
            <p>
              {r.data.attempt.round_no === 0
                ? "首次作答 · 主成绩"
                : `独立重做 ${r.data.attempt.round_no} · 改善单列`}
            </p>
          </div>
          <section className="panel">
            {r.data.official ? (
              <>
                <h2>正式成绩 · v{r.data.official.version}</h2>
                <GradeSummary value={r.data.official.summary} />
              </>
            ) : (
              <>
                <h2>
                  {r.data.status === "not_submitted"
                    ? "尚未交卷"
                    : "待教师整卷复核"}
                </h2>
                <p>正式成绩确认后会在这里显示。</p>
              </>
            )}
            {r.data.first_attempt_main && (
              <details>
                <summary>首次作答当前主成绩（独立保留）</summary>
                <GradeSummary value={r.data.first_attempt_main.summary} />
              </details>
            )}
          </section>
          {r.data.items.map((item, i) => (
            <section className="panel" key={i}>
              <div className="content-row">
                <h2>第{i + 1}题</h2>
                {r.data?.official && item.grade && (
                  <span className="pill">
                    {gradeNames[item.grade.status]}
                    {item.grade.score !== null
                      ? ` ${item.grade.score}/${item.question.max_score}`
                      : ""}
                  </span>
                )}
              </div>
              <PublicQuestion question={item.question} />
              <p>
                本人原答案：
                {item.original_answer?.trim() ? (
                  <FormulaText text={item.original_answer} />
                ) : (
                  "未作答"
                )}
              </p>
              <Reference
                value={item.answer_available ? item.reference : undefined}
              />
            </section>
          ))}
        </>
      )}
    </>
  );
}

function GradingWork() {
  const location = useLocation();
  const navigate = useNavigate();
  const [stage, setStage] = useState("all");
  const studentFilter = new URLSearchParams(location.search).get("student");
  const gradingScope = useGradingScope();
  const queryTask = new URLSearchParams(location.search).get("task") || "";
  const [taskFilter, setTaskFilter] = useState(queryTask);
  useEffect(() => { if (queryTask) { setTaskFilter(queryTask); gradingScope?.choose(queryTask); } }, [queryTask]);
  const activeTask = gradingScope ? gradingScope.taskId : taskFilter;
  const pendingOnly = location.pathname.endsWith("/pending");
  const { id } = useParams();
  const ops = useLearning();
  const r = useRosterData<Grading>(
    id ? "/teacher/grading/" + id : "/teacher/grading",
    ops.generation,
  );
  const list = useRosterData<{
    items: (AttemptMeta & {
      title: string;
      student_name: string;
      student_number: string;
      student_id?: string;
      processing_stage?: string;
      processing_reason?: string;
    })[];
  }>("/teacher/grading", ops.generation);
  useEffect(() => { if (id && r.data?.attempt?.task_id && gradingScope?.taskId !== r.data.attempt.task_id) gradingScope?.choose(r.data.attempt.task_id); }, [id, r.data?.attempt?.task_id]);
  const stages: Record<string, string> = { grading: "待批改", review: "需人工复核", publish: "待发布", published: "已发布" };
  useEffect(() => { if (id && r.data?.attempt?.source_kind === "paper" && !location.state?.gradingReturnTo) navigate(location.pathname + location.search, { replace: true, state: { ...location.state, gradingReturnTo: "/teacher/grading/upload" } }); }, [id, r.data?.attempt?.source_kind, location.state?.gradingReturnTo]);
  const shown = list.data?.items.filter(a => (pendingOnly || a.source_kind !== "paper") && (!pendingOnly || (a.processing_stage ? a.processing_stage !== "published" : !a.grade_version)) && (!studentFilter || a.student_id === studentFilter) && (!activeTask || a.task_id === activeTask) && (stage === "all" || a.processing_stage === stage)) || [];
  if (!id)
    return (
      <>
        {pendingOnly && <PaperQueue />}
        <div className="greeting">
          <span className="eyebrow">TEACHER REVIEW</span>
          <h2 className="section-heading">判卷与复核</h2>
          <p>分别处理初判、异常复核和整卷发布；可靠项不重复逐题审核。</p>
        </div>
        <label>交卷处理状态<select aria-label="交卷处理状态" value={stage} onChange={e => setStage(e.target.value)}><option value="all">{pendingOnly ? "全部待处理" : "全部交卷"}</option>{Object.entries(stages).filter(([id]) => !pendingOnly || id !== "published").map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label className="grading-task-filter">考试 / 试卷<select aria-label="交卷考试筛选" value={activeTask} onChange={e => { setTaskFilter(e.target.value); gradingScope?.choose(e.target.value); }}><option value="">全部考试与试卷</option>{activeTask && !(list.data?.items || []).some(a => a.task_id === activeTask && (pendingOnly || a.source_kind !== "paper")) && <option value={activeTask}>{gradingScope?.tasks.find(t => t.id === activeTask)?.snapshot.title || "当前考试"}（暂无对应交卷）</option>}{[...new Map((list.data?.items || []).filter(a => a.task_id && (pendingOnly || a.source_kind !== "paper")).map(a => [a.task_id, a.title])).entries()].map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label>
        <FetchState r={list} />
        {list.data && !list.loading && !list.error && (
          <div className="learning-list">
            {shown.map((a) => (
                <Link
                  className="panel"
                  key={a.id}
                  to={"/teacher/grading/" + a.id}
                  state={{ gradingReturnTo: pendingOnly ? "/teacher/grading/pending" : "/teacher/grading/online" }}
                >
                  <h2>{personName(a.student_name)}的交卷</h2>
                  <p>试卷：{a.title}</p>
                  <p>
                    {personName(a.student_name)} · {a.student_number} ·{" "}
                    {a.source_kind === "paper"
                      ? "纸质答卷（教师录入）"
                      : "线上提交"}
                  </p>
                  <p>
                    {a.round_no === 0 ? "首次作答" : `重做${a.round_no}`} ·{" "}
                    {a.grade_version
                      ? `已发布v${a.grade_version}`
                      : stages[a.processing_stage || "grading"]}
                  </p>
                  <p className="muted">{a.processing_reason || "请先查看原答与当前处理状态"}</p>
                </Link>
              ))}
            {!shown.length && (
              <section className="panel">暂无当前授权范围内的交卷记录</section>
            )}
          </div>
        )}
      </>
    );
  return (
    <>
      <FetchState r={r} />
      {r.data && !r.loading && !r.error && (
        <GradingForm
          key={`${id}:${ops.generation}:${r.data.draft.version}:${r.data.draft.base_grade_version}:${r.data.official?.version ?? 0}`}
          data={r.data}
        />
      )}
    </>
  );
}
function GradingForm({ data }: { data: Grading }) {
  const [aiBusy, setAiBusy] = useState(false);
  const [adoptingAI, setAdoptingAI] = useState(false);
  const { user } = useAuth();
  const ops = useLearning();
  const cacheKey = `chemai:learning:grading:${user!.id}:${data.attempt.id}`;
  const cached = useRef(
    localRead<{
      base: number;
      version: number;
      items: Grade[];
      reason: string | null;
      note: string;
    }>(cacheKey),
  );
  const validCache =
    cached.current && cached.current.items.length === data.draft.items.length
      ? cached.current
      : null;
  const [items, setItems] = useState<Grade[]>(
      validCache?.items ?? data.draft.items,
    ),
    [reason, setReason] = useState<string | null>(
      validCache?.reason ?? data.draft.reason,
    ),
    [note, setNote] = useState(validCache?.note ?? data.draft.note);
  const [version, setVersion] = useState(data.draft.version),
    [persisted, setPersisted] = useState(
      data.draft.saved_for_current_base ?? data.draft.version > 0,
    ),
    [base] = useState(data.draft.base_grade_version),
    [saved, setSaved] = useState(
      JSON.stringify([data.draft.items, data.draft.reason, data.draft.note]),
    );
  const [conflict, setConflict] = useState(
      !!validCache &&
        (validCache.version !== data.draft.version ||
          validCache.base !== base) &&
        JSON.stringify([
          validCache.items,
          validCache.reason,
          validCache.note,
        ]) !== saved,
    ),
    [preview, setPreview] = useState(false);
  const dirty = JSON.stringify([items, reason, note]) !== saved;
  useEffect(() => {
    if (dirty) localWrite(cacheKey, { base, version, items, reason, note });
    else localWrite(cacheKey, null);
  }, [items, reason, note, base, version, dirty, cacheKey]);
  function update(i: number, patch: Partial<Grade>) {
    setItems((prev) => prev.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  }
  async function save() {
    const result = await ops.run<{ draft_version: number }>(
      `/teacher/grading/${data.attempt.id}/draft`,
      {
        expected_version: version,
        base_grade_version: base,
        items,
        reason,
        note,
      },
      "保存评分草稿",
    );
    if (result) {
      setVersion(result.draft_version);
      setPersisted(true);
      setSaved(JSON.stringify([items, reason, note]));
      localWrite(cacheKey, null);
    }
    return !!result;
  }
  async function preparePublication() {
    if (ops.busy || ops.pending || conflict) return;
    if ((dirty || !persisted || version === 0) && !(await save())) return;
    setPreview(true);
  }
  const incomplete = items
    .map((x, i) => (x.status === "pending" || !x.confirmed ? i + 1 : null))
    .filter((x) => x !== null);
  return (
    <>
      <div className="greeting">
        <h1>{data.snapshot.title}</h1>
        <p>
          {personName(data.student.name)} · {data.student.number} ·{" "}
          {data.attempt.round_no === 0
            ? "首次作答"
            : `独立重做${data.attempt.round_no}`}
        </p>
      </div>
      {data.official && (
        <section className="panel">
          <h2>当前正式成绩 · v{data.official.version}</h2>
          <GradeSummary value={data.official.summary} />
          <p className="muted">
            更正草稿不改变当前正式结果，单独确认发布后才生效。
          </p>
        </section>
      )}
      {conflict && (
        <section className="panel">
          <Problem>本机评分输入与服务器版本不同，请核对后选择。</Problem>
          <button
            onClick={() => {
              setItems(data.draft.items);
              setReason(data.draft.reason);
              setNote(data.draft.note);
              setConflict(false);
            }}
          >
            采用服务端评分草稿
          </button>
          <button onClick={() => setConflict(false)}>
            已核对，保留本机输入继续编辑
          </button>
        </section>
      )}
      {data.paper_source && (
        <section className="panel">
          <h2>纸质答卷 · 教师确认录入</h2>
          <p>
            保留原文件、逐题校正与匹配版本{data.paper_source.mapping_version}
            ，未替代线上发送。
          </p>
          <Link to={`/teacher/grading/upload/${data.paper_source.file_id}`}>
            查看原图与校正来源
          </Link>
        </section>
      )}
      <AIGrading
        attemptId={data.attempt.id}
        blocked={dirty || conflict || ops.busy || !!ops.pending}
        onBusyChange={setAiBusy}
        onApplied={() => {
          setAdoptingAI(true);
          ops.reload();
        }}
      />
      <fieldset
        disabled={ops.busy || !!ops.pending || conflict || aiBusy || adoptingAI}
        className="content-work"
      >
        {items.map((item, i) => (
          <section className="panel" key={i}>
            <h2>第{i + 1}题 · 原题与依据</h2>
            {data.official && <OriginalGradeComparison official={data.official} index={i} current={item} maximum={data.snapshot.items[i]!.score}/>}
            <QuestionPreview
              content={data.snapshot.items[i]!.content}
              answers
            />
            <div className="student-original">
              <b>学生原答案</b>
              <p>
                <FormulaText
                  text={
                    data.original_answers[i]?.trim()
                      ? data.original_answers[i]!
                      : "未作答"
                  }
                />
              </p>
            </div>
            <p className="muted">
              {data.official
                ? "以下内容用于复核或更正，未发布的修改不影响当前成绩。"
                : "初始匹配仅供核对，尚未作为正式成绩发布。"}
            </p>
            <label>
              第{i + 1}题判定
              <select
                aria-label={`第${i + 1}题判定`}
                value={item.status}
                disabled={!data.original_answers[i]?.trim()}
                onChange={(e) => {
                  const status = e.target.value as Grade["status"];
                  const max = data.snapshot.items[i]!.score;
                  update(i, {
                    status,
                    confirmed: false,
                    score:
                      max === null || status === "pending"
                        ? null
                        : status === "correct"
                          ? max
                          : status === "wrong"
                            ? 0
                            : null,
                  });
                }}
              >
                {Object.entries(gradeNames).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {data.snapshot.items[i]!.score !== null && (
              <label>
                第{i + 1}题得分（满分{data.snapshot.items[i]!.score}）
                <input
                  aria-label={`第${i + 1}题得分`}
                  type="number"
                  min="0"
                  max={data.snapshot.items[i]!.score!}
                  step="0.5"
                  disabled={!data.original_answers[i]?.trim()}
                  value={item.score ?? ""}
                  onChange={(e) =>
                    update(i, {
                      score:
                        e.target.value === "" ? null : Number(e.target.value),
                      confirmed: false,
                    })
                  }
                />
              </label>
            )}
            <label className="check-row">
              <input
                type="checkbox"
                checked={item.confirmed}
                onChange={(e) => update(i, { confirmed: e.target.checked })}
              />
              第{i + 1}题已核对
            </label>
          </section>
        ))}
        <section className="panel">
          <h2>{base ? "评分更正" : "保存与整卷发布"}</h2>
          {base > 0 && (
            <label>
              更正原因类别（必选）
              <select
                aria-label="更正原因类别（必选）"
                value={reason ?? ""}
                onChange={(e) => setReason(e.target.value || null)}
              >
                <option value="">请选择原因，不自动代填</option>
                {data.reason_categories.map((x) => (
                  <option value={x.id} key={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            补充说明（可选）
            <textarea
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <p role="status">
            {dirty
              ? "当前评分有未保存修改"
              : !persisted
                ? base
                  ? "已载入当前正式评分，更正草稿尚未保存。"
                  : "当前为待核对建议，尚未保存评分草稿。"
                : "评分草稿已保存，正式发布需另行确认。"}
          </p>
          {!!incomplete.length && (
            <p>尚未完成核对：第{incomplete.join("、")}题</p>
          )}
          <div className="learning-actions">
            <button onClick={() => void save()}>保存评分草稿</button>
            <button
              className="primary"
              onClick={() => void preparePublication()}
            >
              {base ? "预览发布更正" : "预览发布整卷成绩"}
            </button>
            <button onClick={ops.reload}>重新读取并核对草稿</button>
          </div>
          <p className="muted">
            可以只保存草稿；直接发布会先自动保存，再请你确认。
          </p>
        </section>
      </fieldset>
      <details className="panel">
        <summary>正式评分历史（{data.history.length}版）</summary>
        {data.history.map((x) => (
          <section key={x.version}>
            <h3>
              v{x.version}
              {x.version === data.official?.version
                ? " · 当前有效"
                : " · 历史版本"}
            </h3>
            <GradeSummary value={x.summary} />
            <p>
              {x.reason
                ? data.reason_categories.find((r) => r.id === x.reason)?.label
                : "首次评分"}{" "}
              {x.note}
            </p>
          </section>
        ))}
      </details>
      <RedoBox
        taskId={data.attempt.task_id}
        studentId={data.student.id}
        studentName={personName(data.student.name)}
      />
      {preview && (
        <ConfirmDialog
          title={base ? "核对前后成绩并发布更正" : "核对整卷成绩并发布"}
          confirmLabel={base ? "确认发布更正" : "确认发布整卷成绩"}
          onClose={() => setPreview(false)}
          disabled={ops.busy || !!ops.pending || !!incomplete.length}
          onConfirm={async () => {
            const result = await ops.run(
              `/teacher/grading/${data.attempt.id}/publish`,
              { expected_version: version, base_grade_version: base },
              base ? "发布评分更正" : "发布整卷成绩",
            );
            if (result) {
              localWrite(cacheKey, null);
              setPreview(false);
              ops.reload();
            }
          }}
        >
          <p>
            {personName(data.student.name)} · {data.snapshot.title}
          </p>
          {items.map((x, i) => (
            <p key={i}>
              第{i + 1}题：
              {data.official?.items?.[i]
                ? gradeNames[data.official.items[i]!.status] +
                  (data.official.items[i]!.score !== null
                    ? ` ${data.official.items[i]!.score}分`
                    : "") +
                  " → "
                : ""}
              {gradeNames[x.status]}
              {x.score !== null ? ` ${x.score}分` : " · 无分值"}
              {!x.confirmed ? "（未核对）" : ""}
            </p>
          ))}
          {!!incomplete.length && (
            <Problem>还有未完成核对的题目，暂不能正式发布。</Problem>
          )}
          <p>参考答案开放仍按任务统一设置控制。</p>
        </ConfirmDialog>
      )}
    </>
  );
}
function RedoBox({
  taskId,
  studentId,
  studentName,
}: {
  taskId: string;
  studentId: string;
  studentName: string;
}) {
  const ops = useLearning();
  const [refresh, setRefresh] = useState(0),
    [date, setDate] = useState(""),
    [confirm, setConfirm] = useState(false);
  const r = useRosterData<{
    items: {
      id: string;
      deadline: string | null;
      used: boolean;
      version: number;
    }[];
  }>(
    `/teacher/tasks/${taskId}/redo-grants?student_id=${encodeURIComponent(studentId)}`,
    refresh + ops.generation,
  );
  return (
    <section className="panel">
      <h2>为{studentName}开放独立重做</h2>
      <p>每次明确开放增加1次机会，成功交卷才使用；原作答与主成绩保留。</p>
      <label>
        本次重做截止（可不填，北京时间）
        <input
          type="datetime-local"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      <button
        disabled={ops.busy || !!ops.pending}
        onClick={() => setConfirm(true)}
      >
        预览开放本次重做
      </button>
      <FetchState r={r} />
      {r.data?.items.map((g, i) => (
        <GrantRow
          key={g.id + g.version}
          grant={g}
          index={i}
          onChanged={() => setRefresh((x) => x + 1)}
        />
      ))}
      {confirm && (
        <ConfirmDialog
          title="确认开放对象与截止"
          confirmLabel="确认开放本次重做"
          onClose={() => setConfirm(false)}
          disabled={ops.busy || !!ops.pending}
          onConfirm={async () => {
            const result = await ops.run(
              `/teacher/tasks/${taskId}/redo-grants`,
              { student_id: studentId, deadline: isoDate(date) },
              "开放独立重做",
            );
            if (result) {
              setConfirm(false);
              setRefresh((n) => n + 1);
            }
          }}
        >
          <p>学生：{studentName}</p>
          <p>新增：1次独立重做机会</p>
          <p>
            本次截止：{date ? localDate(isoDate(date)) : "未设置，不额外限时"}
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}
function GrantRow({
  grant,
  index,
  onChanged,
}: {
  grant: {
    id: string;
    deadline: string | null;
    used: boolean;
    version: number;
  };
  index: number;
  onChanged: () => void;
}) {
  const ops = useLearning();
  const [date, setDate] = useState(inputDate(grant.deadline));
  return (
    <div className="grant-row">
      <p>
        机会{index + 1} · {grant.used ? "已使用" : "未使用"} · 截止：
        {localDate(grant.deadline)}
      </p>
      {!grant.used && grant.deadline && (
        <>
          <label>
            延长机会{index + 1}的截止（北京时间）
            <input
              type="datetime-local"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <button
            disabled={ops.busy || !!ops.pending}
            onClick={async () => {
              const result = await ops.run(
                `/teacher/redo-grants/${grant.id}/extend`,
                { expected_version: grant.version, deadline: isoDate(date) },
                "延长本次重做截止",
              );
              if (result) onChanged();
            }}
          >
            确认延长本次机会
          </button>
        </>
      )}
    </div>
  );
}

function WrongTags({ id }: { id: string }) {
  const [tags, save, storage] = useWrongTags();
  const value = tags[id] || { knowledge: "待标注", cause: "待核对" };
  return <details className="classification-tags"><summary>{value.knowledge} · 错因{value.cause} · 分类标签</summary><p className="muted">人工整理标签；未核对前不认定错因，不改变评分或掌握状态。</p><label>标注知识点<select aria-label="标注知识点" value={value.knowledge} onChange={e => save(id, { ...value, knowledge: e.target.value })}>{knowledgeTags.map(x => <option key={x}>{x}</option>)}</select></label><label>标注错因<select aria-label="标注错因" value={value.cause} onChange={e => save(id, { ...value, cause: e.target.value })}>{causeTags.map(x => <option key={x}>{x}</option>)}</select></label>{storage.error && <><p role="alert">{storage.error}</p><button onClick={storage.retry}>重试保存标签</button></>}</details>;
}
function WrongWork() {
  const { id } = useParams();
  const ops = useLearning();
  const [params, setParams] = useSearchParams();
  const archived = params.get("tab") === "archived";
  const setArchived = (value: boolean) => setParams({ tab: value ? "archived" : "active" });
  const r = useRosterData<{
    items: Wrong[];
    counts: {
      total: number;
      archived: number;
      mastered: number;
      week_new?: number;
    };
  }>(
    `/student/wrong?archived=${archived}`,
    ops.generation,
  );
  const detail = useRosterData<Wrong>(
    id ? "/student/wrong/" + id : "/student/wrong",
    ops.generation,
  );
  useEffect(() => {
    if (id && detail.data && !detail.error && !detail.loading) {
      const tab = detail.data.archived ? "archived" : "active";
      if (params.get("tab") !== tab) setParams({ tab, open: id }, { replace: true });
    }
  }, [id, detail.data, detail.error, detail.loading, params, setParams]);
  const sorted = [...(r.data?.items || [])].sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  const open = params.has("open") ? params.get("open") : sorted[0]?.id;
  return (
    <>
      <div className="greeting">
        <span className="eyebrow">REFLECT & GROW</span>
        <h1>错题本</h1>
      </div>
      {id ? (
        <>
          <FetchState r={detail} />
          {detail.data && !detail.loading && !detail.error && (
            <WrongCard wrong={detail.data} expanded />
          )}
        </>
      ) : (
        <>
          <nav className="archive-switch" aria-label="错题归档筛选">
            <button
              aria-pressed={!archived}
              onClick={() => setArchived(false)}
            >
              未归档
            </button>
            <button
              aria-pressed={archived}
              onClick={() => setArchived(true)}
            >
              已归档
            </button>
          </nav>
          <FetchState r={r} />
          {r.data && !r.loading && !r.error && (
            <>
              {sorted.map((w) => (
                <WrongCard key={w.id + w.version} wrong={w} open={open === w.id} onToggle={() => setParams({ tab: archived ? "archived" : "active", open: open === w.id ? "" : w.id })} />
              ))}
              {!r.data.items.length && (
                <section className="panel">{archived ? "暂无已归档错题" : "暂无未归档错题"}</section>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
function WrongCard({
  wrong: w,
  expanded = false,
  open = false,
  onToggle,
}: {
  wrong: Wrong;
  expanded?: boolean;
  open?: boolean;
  onToggle?: () => void;
}) {
  const ops = useLearning();
  async function change(action: string) {
    const result = await ops.run(
      `/student/wrong/${w.id}/state`,
      { expected_version: w.version, action },
      "更新错题状态",
    );
    if (result) ops.reload();
  }
  return (
    <section className="panel wrong-card">
      <div className="content-row">
        <h2>{w.question.title}</h2>
        <span className="pill">
          {w.mastered ? "已掌握 · 学生手动标记" : "未掌握"}
        </span>
      </div>
      <p className="muted wrong-source">来源：{w.sources?.map(x => x.title).join("、") || "暂无来源名称"} · {w.error_count === undefined ? "错误次数待核对" : `有效错误记录 ${w.error_count} 次`}</p>
      {!expanded && <button className="wrong-expand" aria-expanded={open} aria-controls={`wrong-body-${w.id}`} onClick={onToggle}><span className="wrong-expand-text"><FormulaText text={w.question.stem}/></span><span className="wrong-expand-state" aria-hidden="true">{open ? "收起 ∧" : "展开 ∨"}</span></button>}
      {(expanded || open) && <div id={`wrong-body-${w.id}`}>
      <WrongTags id={w.id}/>
      {!w.active && <p>当前错误依据已撤销，保留历史。</p>}
      {expanded ? <PublicQuestion question={w.question} /> : <><div className="question-preview">{w.question.choices.map((x,i) => <p key={i}><b>{"ABCDEFGH"[i]}.</b> <FormulaText text={x}/></p>)}</div>{(w.question.tables.length > 0 || w.question.assets.length > 0) && <PublicQuestion question={{ ...w.question, stem: "", choices: [] }}/>}</>}
      <div className="wrong-answer-overview">
        <div><span>本人原答案：</span><strong>{w.was_blank ? "未作答" : <FormulaText text={w.original_answer}/>}</strong></div>
        <div><span>参考答案：</span><strong className="wrong-reference-answer">{w.answer_available && w.reference ? <FormulaText text={w.reference.answer}/> : "尚未开放"}</strong></div>
      </div>
      <section className="answer-basis wrong-analysis"><h3>题目解析</h3>{w.answer_available && w.reference ? <p><FormulaText text={w.reference.analysis}/></p> : <p className="muted">参考答案与解析尚未开放。</p>}</section>
      <p className="muted wrong-record-note">
        {w.was_blank
          ? "记录未作答事实，尚未据此诊断具体错因。"
          : "记录来源：教师已发布的有效评分。"}
      </p>
      <div className="learning-actions wrong-actions">
        <button
          disabled={!w.active || ops.busy || !!ops.pending}
          onClick={() => void change(w.mastered ? "unmaster" : "master")}
        >
          {w.mastered ? "取消已掌握" : "标记已掌握"}
        </button>
        {w.active && w.answer_available && (
          <Link className="button" to={`/student/variants/${w.id}?tab=${w.archived ? "archived" : "active"}`}>
            生成变式练习
          </Link>
        )}
      </div>
      <p className="muted wrong-review-status">
        {w.auto_enabled
          ? "后续复习自动安排已开启。"
          : "学生手动掌握已暂停后续自动安排，已到期任务仍保留。"}
      </p>
      <WrongTrainingHistory id={w.id} archived={w.archived}/>
      {expanded && (
        <>
          <h3>错误依据与历史</h3>
          {w.evidence.map((e, i) => (
            <p key={i}>
              <Link to={`/student/attempts/${e.attempt_id}/result`}>
                {e.task_title ? e.task_title + " · " : ""}
                {e.round_no === 0 ? "首次作答" : `重做${e.round_no}`} · 评分v
                {e.grade_version}
              </Link>{" "}
              · {e.active ? "有效错误依据" : "错误依据已撤销"}
            </p>
          ))}
          <details>
            <summary>状态变更记录（{w.history?.length ?? 0}条）</summary>
            {w.history?.map((e, i) => (
              <p key={i}>
                {new Date(e.at * 1000).toLocaleString("zh-CN", {
                  timeZone: "Asia/Shanghai",
                })}{" "}
                ·{" "}
                {(
                  {
                    manual_master: "学生手动标记已掌握",
                    manual_unmaster: "学生取消已掌握",
                    manual_archive: "归档",
                    manual_unarchive: "取消归档",
                    review_self_assessed: "学生复习自评",
                    wrong_evidence: "正式评分错误依据",
                    wrong_basis_updated: "错误依据更新",
                  } as Record<string, string>
                )[e.kind] ?? "记录更新"}
              </p>
            ))}
          </details>
        </>
      )}
      </div>}
    </section>
  );
}

function WrongTrainingHistory({ id, archived }: { id: string; archived: boolean }) {
  const [version, setVersion] = useState(0);
  const r = useRosterData<{ items: { id: string; topic: string; state: string; created_at: number; question_count: number; completed: boolean; submitted_at: number | null; correct: number | null }[] }>(`/student/wrong/${id}/variants`, version);
  return <section className="wrong-training-history"><h3>变式训练记录</h3>{r.loading ? <p role="status">正在读取训练记录…</p> : r.error ? <><p role="alert">{r.error}</p><button onClick={() => setVersion(x => x + 1)}>重新读取训练记录</button></> : !r.data?.items.length ? <p className="muted wrong-training-empty">暂无变式训练记录</p> : r.data.items.map(x => <div className="wrong-training-record" key={x.id}><p><strong>{x.topic}</strong> · {x.completed ? "已完成" : x.question_count > 0 ? "待完成" : ({ planned: "待确认", authorized: "待生成", running: "正在生成", failed: "生成未完成", unknown: "结果待确认", cancelled: "已停止" } as Record<string,string>)[x.state] || "暂无可用题目"}</p><p className="muted">{localDate(new Date((x.submitted_at ?? x.created_at) * 1000).toISOString())}{x.completed ? ` · 答对${x.correct}/${x.question_count}题` : ""}</p><Link className="button" to={`/student/variants/${id}?run=${encodeURIComponent(x.id)}&tab=${archived ? "archived" : "active"}`}>{x.completed ? "查看训练结果" : "继续本轮训练"}</Link></div>)}</section>;
}

function ReviewWork() {
  const ops = useLearning();
  const [rawFilter, setFilter] = useState("due"),
    [selected, setSelected] = useState(""),
    [assessment, setAssessment] = useState<boolean | null>(null),
    [confirm, setConfirm] = useState(false);
  const filter = ["due", "future", "completed"].includes(rawFilter) ? rawFilter : "due";
  const [revealed, setRevealed] = useState(false);
  const r = useRosterData<{ items: Review[]; server_time?: number; counts?: { due: number; completed_today: number; mastered: number } }>(
    "/student/reviews",
    ops.generation,
  );
  const all = r.data?.items || [];
  const now = r.data?.server_time ?? Math.floor(Date.now() / 1000);
  const day = (stamp: number) => new Date((stamp + 8 * 3600) * 1000).toISOString().slice(0, 10);
  const today = (x: Review) => !!x.completion && day(x.completion.completed_at) === day(now);
  const items = all.filter(x => filter === "due" ? x.state === "pending" && x.can_complete : filter === "future" ? x.state === "pending" && x.due_at > now : x.state === "completed");
  const active = items.find((x) => x.id === selected) ?? items[0];
  const index = active ? items.indexOf(active) : 0;
  useEffect(() => { setRevealed(false); setAssessment(null); }, [active?.id, filter]);
  const counts = r.data?.counts || { due: all.filter(x => x.can_complete).length, completed_today: all.filter(today).length, mastered: new Set(all.filter(x => x.wrong.mastered).map(x => x.wrong.id)).size };
  return (
    <>
      <div className="greeting">
        <span className="eyebrow">SPACED REVIEW</span>
        <h1>复习中心</h1>
        <p>到期未完成的任务保留原日期，完成一次再记录下一步。</p>
      </div>
      <div className="learning-stats review-metrics">{[["到期待复习", counts.due], ["今日已复习", counts.completed_today], ["已掌握", counts.mastered]].map(([name,count]) => <section className="panel" key={name}><small>{name}</small><strong>{r.loading || r.error ? "—" : count}</strong></section>)}</div>
      <nav className="learning-actions review-tabs" aria-label="复习分类">
        {[
          ["due", "今日待复习"],
          ["future", "后续复习安排"],
          ["completed", "已完成"],
        ].map(([value, label]) => (
          <button
            key={value}
            aria-pressed={filter === value}
            className={filter === value ? "primary" : ""}
            onClick={() => {
              setFilter(value!);
              setSelected("");
              setAssessment(null);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      <FetchState r={r} />
      {r.data && !r.loading && !r.error && (
        <>
          <h2>{({due:"今日待复习",future:"后续复习安排",completed:"全部完成记录"} as Record<string,string>)[filter]}</h2>
          {!items.length ? (
            <section className="panel">{filter === "due" ? "暂无到期复习任务" : filter === "future" ? "暂无后续复习安排" : "暂无已完成复习记录"}</section>
          ) : (
            <>
              <nav className="question-navigation" aria-label="复习题目导航">
                {items.map((x, i) => (
                  <button
                    key={x.id}
                    className={x.id === active?.id ? "current" : ""}
                    onClick={() => {
                      setSelected(x.id);
                      setAssessment(null);
                    }}
                  >
                    {i + 1}
                  </button>
                ))}
              </nav>
              {active && (
                <section className="panel">
                  <div className="content-row">
                    <h2>{active.wrong.question.title}</h2>
                    <span className="pill">
                      {active.overdue
                        ? "逾期未完成"
                        : active.state === "pending"
                          ? active.can_complete
                            ? "已到期"
                            : "尚未到期"
                          : (
                              {
                                paused: "手动暂停",
                                completed: "已完成",
                                invalidated: "依据已撤销",
                              } as Record<string, string>
                            )[active.state]}
                    </span>
                  </div>
                  <p>
                    原到期：
                    {localDate(new Date(active.due_at * 1000).toISOString())}
                  </p>
                  <p className="muted">复习等级：{active.level}</p>
                  <PublicQuestion question={active.wrong.question} />
                  <p>
                    本人原答案：
                    {active.wrong.was_blank ? (
                      "未作答"
                    ) : (
                      <FormulaText text={active.wrong.original_answer} />
                    )}
                  </p>
                  {!revealed ? <div className="review-reveal"><p>请先独立回想或作答，再核对答案与解析。</p><button onClick={() => setRevealed(true)}>查看答案与解析</button></div> : <Reference
                    value={
                      active.wrong.answer_available
                        ? active.wrong.reference
                        : undefined
                    }
                  />}
                  {active.can_complete && revealed && (
                    <fieldset
                      disabled={ops.busy || !!ops.pending}
                      className="review-self"
                    >
                      <legend>
                        本次复习自评（不改变教师评分或自动标记掌握）
                      </legend>
                      <label className="check-row">
                        <input
                          type="radio"
                          name="review-self"
                          checked={assessment === true}
                          onChange={() => setAssessment(true)}
                        />
                        现在能独立完成
                      </label>
                      <label className="check-row">
                        <input
                          type="radio"
                          name="review-self"
                          checked={assessment === false}
                          onChange={() => setAssessment(false)}
                        />
                        仍需巩固
                      </label>
                      <button
                        className="primary"
                        disabled={assessment === null}
                        onClick={() => setConfirm(true)}
                      >
                        记录本次复习
                      </button>
                    </fieldset>
                  )}
                  {active.completion && (
                    <section className="review-result" aria-label="本次复习结果"><h3>本次复习结果</h3><p>
                      学生自评：
                      {active.completion.self_correct
                        ? "现在能独立完成"
                        : "仍需巩固"}
                      。
                    </p><p>原等级：{active.completion.old_level ?? active.level} → 新等级：{active.completion.new_level ?? "未记录变化"}</p><p>{active.completion.next_due_at ? `下次复习：${localDate(new Date(active.completion.next_due_at * 1000).toISOString())}` : active.completion.next_review_id ? "后续安排信息暂不可用，请稍后核对。" : "当前未新增自动复习任务。"}</p>{active.completion.next_state && active.completion.next_state !== "pending" && <p>后续状态：{({paused:"已暂停",completed:"已完成",invalidated:"依据已撤销"} as Record<string,string>)[active.completion.next_state] || active.completion.next_state}</p>}</section>
                  )}
                  <div className="learning-actions review-question-actions">
                    <button
                      disabled={index === 0}
                      onClick={() => {
                        setSelected(items[index - 1]!.id);
                        setAssessment(null);
                      }}
                    >
                      上一题
                    </button>
                    <span>
                      {index + 1}/{items.length}
                    </span>
                    <button
                      disabled={index === items.length - 1}
                      onClick={() => {
                        setSelected(items[index + 1]!.id);
                        setAssessment(null);
                      }}
                    >
                      下一题
                    </button>
                    <Link to={"/student/wrong/" + active.wrong.id}>
                      查看错题及掌握状态
                    </Link>
                  </div>
                  {confirm && (
                    <ConfirmDialog
                      title="确认记录本次复习"
                      confirmLabel="确认记录复习"
                      disabled={
                        ops.busy || !!ops.pending || assessment === null
                      }
                      onClose={() => setConfirm(false)}
                      onConfirm={async () => {
                        const result = await ops.run(
                          `/student/reviews/${active.id}/complete`,
                          { self_correct: assessment },
                          "记录复习自评",
                        );
                        if (result) {
                          setConfirm(false);
                          setAssessment(null);
                          setFilter("completed");
                          setSelected(active.id);
                          ops.reload();
                        }
                      }}
                    >
                      <p>{active.wrong.question.title}</p>
                      <p>
                        本次为学生自评：
                        {assessment ? "现在能独立完成" : "仍需巩固"}
                        。这不会改写原成绩，也不代表已通过新题验证。
                      </p>
                    </ConfirmDialog>
                  )}
                </section>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
