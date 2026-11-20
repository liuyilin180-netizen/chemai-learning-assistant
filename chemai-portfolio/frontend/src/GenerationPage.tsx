import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { api, ApiError, describe } from "./api";
import { useAuth } from "./auth";
import {
  QuestionPreview,
  type QuestionContent,
} from "./ChemContent";
import "./teaching-content.css";
import "./generation.css";
import { readWorkspaceDraft, writeWorkspaceDraft } from "./workspace-drafts";
import { OriginalWrong, StudentVariantSession } from "./StudentVariantSession";
import type { Wrong } from "./learning-types";

type Check = { dimension: string; status: string; reason: string };
type Candidate = {
  id: string;
  position: number;
  ready: boolean;
  content?: QuestionContent;
  reference?: { answer: string; analysis: string };
  checks?: Check[];
  question_id?: string | null;
  reason?: string;
};
type RequestData = {
  purpose: string;
  topic: string;
  knowledge_key: string;
  difficulty: string;
  question_type: string;
  count: number;
  revision_id?: string | null;
  wrong_id?: string | null;
};
export type Run = {
  id: string;
  state: string;
  request: RequestData;
  scope_digest: string;
  approved: boolean;
  max_cost_cny: string;
  max_http_requests: number;
  candidates: Candidate[];
  unavailable_count: number;
  external_started: boolean;
  http_state: string | null;
  error_code: string | null;
  error_message?: string;
  previous_unknown?: boolean;
  practice: {
    answers: string[];
    results: { candidate_id: string; status: string }[];
  } | null;
  invalid_items: { position: number; reason: string }[];
};
type Status = {
  available: boolean;
  reason: string;
  knowledge_keys: string[];
  history: { id: string; topic: string; state: string }[];
};
type Pending = { key: string; id?: string; request: RequestData };
const labels: Record<string, string> = {
  planned: "待确认，尚未调用",
  authorized: "已确认，等待执行",
  running: "正在生成",
  succeeded: "生成结束，请查看校验结果",
  partial: "部分候选可保留，缺失项未补造",
  failed: "生成未完成",
  unknown: "结果未知，未自动重发",
  cancelled: "许可已失效，已停止",
};
const dimensions: Record<string, string> = {
  balance: "配平与守恒",
  conditions: "条件",
  products: "产物与答案",
  structure: "结构与必要题图",
};
const checks: Record<string, string> = {
  verified: "自动核对通过",
  not_applicable: "此题不适用",
  needs_review: "需教师核对",
  teacher_reviewed: "教师已核对",
  failed: "未通过",
  blocked: "缺少必要内容",
};

export function GenerationPage() {
  const { user } = useAuth();
  const { wrongId } = useParams();
  const [params, setParams] = useSearchParams();
  const historyRun = params.get("run");
  const navigate = useNavigate();
  const student = user?.role === "student",
    allowed = user?.role === "teacher" || (student && !!wrongId);
  const [status, setStatus] = useState<Status | null>(null),
    [run, setRun] = useState<Run | null>(null),
    [pending, setPending] = useState<Pending | null>(null);
  const form = !student ? readWorkspaceDraft<Partial<RequestData>>(user?.id || "", "generation-form") : null;
  const [topic, setTopic] = useState(form?.topic || ""),
    [knowledge, setKnowledge] = useState(form?.knowledge_key || "原子结构"),
    [difficulty, setDifficulty] = useState(form?.difficulty || "medium"),
    [type, setType] = useState(form?.question_type || "single_choice"),
    [count, setCount] = useState(form?.count || 3);
  const [purpose, setPurpose] = useState(
      params.get("revision_id") ? "variants" : form?.purpose || "questions",
    ),
    [revision, setRevision] = useState(params.get("revision_id") ?? form?.revision_id ?? "");
  const [blueprintOpen, setBlueprintOpen] = useState(false), [blueprintQuery, setBlueprintQuery] = useState("");
  const [revisions, setRevisions] = useState<{ id: string; label: string; source: string; content?: QuestionContent }[]>(
      [],
    ),
    [sourceOpen, setSourceOpen] = useState(true);
  const [unknownAccepted, setUnknownAccepted] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [sourceWrong, setSourceWrong] = useState<Wrong | null>(null);
  const [sourcePhase, setSourcePhase] = useState("loading");
  const [sourceError, setSourceError] = useState("");
  const [practiceUncertain, setPracticeUncertain] = useState(false);
  useEffect(() => { if (!student && user) try { writeWorkspaceDraft(user.id, "generation-form", { topic, knowledge_key: knowledge, difficulty, question_type: type, count, purpose, revision_id: revision }); } catch { setMessage("出题要求暂未保存，请保留当前页面。"); } }, [user?.id, student, topic, knowledge, difficulty, type, count, purpose, revision]);
  const generation = useRef(0);
  const prefix = student ? `chemai:generation:${user?.id}:wrong:${wrongId}:pending` : `chemai:generation:${user?.id}:pending`;
  const remember = (p: Pending) => {
    setPending(p);
    try {
      sessionStorage.setItem(prefix, JSON.stringify(p));
    } catch {
      /* Keep the in-memory operation. */
    }
  };
  const apply = (row: Run) => {
    if (student && row.request.wrong_id !== wrongId) {
      setMessage("该训练不属于当前错题，请从原错题的训练记录进入。");
      return;
    }
    setRun(row);
    if (student) {
      const key = `chemai:generation:${user?.id}:practice:${row.id}`;
      if (row.practice) { setPracticeUncertain(false); try { sessionStorage.removeItem(key); } catch { /* Server record remains authoritative. */ } }
      else try { setPracticeUncertain(sessionStorage.getItem(key) === "pending"); } catch { /* Preserve in-memory state. */ }
    }
    setUnknownAccepted(false);
    if (row.practice)
      setAnswers(
        Object.fromEntries(
          row.candidates
            .filter((c) => c.ready)
            .map((c, i) => [c.id, row.practice!.answers[i] ?? ""]),
        ),
      );
    else if (student) {
      try {
        const saved = JSON.parse(
          sessionStorage.getItem(
            `chemai:generation:${user?.id}:answers:${row.id}`,
          ) ?? "{}",
        );
        setAnswers(
          Object.fromEntries(
            row.candidates
              .filter((c) => c.ready && typeof saved[c.id] === "string")
              .map((c) => [c.id, saved[c.id]]),
          ),
        );
      } catch {
        /* Keep the current in-memory draft. */
      }
    }
  };
  const readSource = async (g: number) => {
    setSourcePhase("loading"); setSourceError(""); setSourceWrong(null); setSourceOpen(false);
    try {
      const w = await api<Wrong>(`/student/wrong/${wrongId}`);
      if (g !== generation.current) return;
      setSourceWrong(w);
      setSourcePhase(w.active === false ? "inactive" : w.answer_available ? "open" : "closed");
      setSourceOpen(w.active !== false && w.answer_available);
      setTopic(w.question.title); setPurpose("variants"); setType("single_choice");
      setKnowledge(/核反应|核素|质量数|居里/.test(w.question.stem) ? "原子结构" : /物质的量|摩尔质量/.test(w.question.stem) ? "物质的量" : "氧化还原反应");
      if (typeof w.archived === "boolean") setParams(old => { const next = new URLSearchParams(old); next.set("tab", w.archived ? "archived" : "active"); return next; }, { replace: true });
    } catch (e) {
      if (g !== generation.current) return;
      setSourcePhase(e instanceof ApiError && [403,404].includes(e.status) ? "denied" : "error");
      setSourceError(describe(e));
    }
  };
  useEffect(() => {
    const g = ++generation.current;
    setStatus(null);
    setRun(null);
    setPending(null);
    setBusy(false);
    setMessage("");
    setUnknownAccepted(false);
    setAnswers({});
    setPracticeUncertain(false);
    setSourceOpen(!student);
    if (!allowed) return;
    api<Status>("/generation/status")
      .then((s) => {
        if (g === generation.current) setStatus(s);
      })
      .catch((e) => {
        if (g === generation.current) setMessage(describe(e));
      });
    if (student && wrongId) {
      void readSource(g);
    } else
      api<{
        items: {
          source?: { label: string };
          content: { title: string };
          revisions: { id: string; version: number; content?: QuestionContent }[];
        }[];
      }>("/teacher/questions?state=confirmed&page_size=50")
        .then((list) => {
          if (g === generation.current)
            setRevisions(
              list.items.flatMap((q) =>
                q.revisions.map((r) => ({
                  id: r.id,
                  label: q.content.title + " · v" + r.version,
                  source: q.source?.label || "已确认题库",
                  content: r.content,
                })),
              ),
            );
        })
        .catch((e) => {
          if (g === generation.current) setMessage(describe(e));
        });
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(prefix) ?? (student ? sessionStorage.getItem(`chemai:generation:${user?.id}:pending`) : null) ?? "null",
      ) as Pending | null;
      if (student && historyRun) {
        api<Run>(`/generation/runs/${encodeURIComponent(historyRun)}`).then(row => { if (g === generation.current) apply(row); }).catch(e => { if (g === generation.current) setMessage(describe(e)); });
      } else if (
        saved &&
        typeof saved.key === "string" &&
        saved.request &&
        (saved.request.wrong_id ?? null) === (wrongId ?? null)
      ) {
        remember(saved);
        setTopic(saved.request.topic);
        setKnowledge(saved.request.knowledge_key);
        setDifficulty(saved.request.difficulty);
        setType(saved.request.question_type);
        setCount(saved.request.count);
        setPurpose(saved.request.purpose);
        setRevision(saved.request.revision_id ?? "");
        api<Run>(
          saved.id
            ? `/generation/runs/${saved.id}`
            : `/generation/operations/${saved.key}`,
        )
          .then((row) => {
            if (g === generation.current) apply(row);
          })
          .catch((e) => {
            if (g === generation.current)
              setMessage(describe(e) + " 已保留原操作，不自动重发。");
          });
      }
    } catch {
      /* Ignore malformed local storage. */
    }
    return () => {
      generation.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, wrongId, allowed, historyRun]);
  useEffect(() => {
    if (run?.state !== "running") return;
    const g = generation.current;
    const timer = setTimeout(() => {
      api<Run>(`/generation/runs/${run.id}`)
        .then((row) => {
          if (g === generation.current) apply(row);
        })
        .catch((e) => {
          if (g === generation.current) setMessage(describe(e));
        });
    }, 2000);
    return () => clearTimeout(timer);
  }, [run]);
  if (!allowed)
    return (
      <main>
        <h1>请从题库或本人错题进入出题工具</h1>
      </main>
    );
  const query = async () => {
    if (!run && !pending) return;
    const g = generation.current;
    setBusy(true);
    setMessage("");
    try {
      const row = await api<Run>(
        run?.id || pending?.id
          ? `/generation/runs/${run?.id ?? pending?.id}`
          : `/generation/operations/${pending?.key}`,
      );
      if (g === generation.current) apply(row);
      if (g === generation.current && student && !row.practice) {
        setPracticeUncertain(false);
        try { sessionStorage.removeItem(`chemai:generation:${user?.id}:practice:${row.id}`); } catch { /* Same-run retry is immutable on the server. */ }
        setMessage("已查询本轮记录，尚无已提交结果，可继续本轮作答。");
      }
    } catch (e) {
      if (g === generation.current) setMessage(describe(e));
    } finally {
      if (g === generation.current) setBusy(false);
    }
  };
  const prepare = async (e: FormEvent) => {
    e.preventDefault();
    const g = generation.current;
    setBusy(true);
    setMessage("");
    setRun(null);
    const request: RequestData = {
      purpose: student ? "variants" : purpose,
      topic,
      knowledge_key: knowledge,
      difficulty,
      question_type: type,
      count,
      revision_id: student ? null : revision || null,
      wrong_id: wrongId ?? null,
    };
    const p = { key: crypto.randomUUID(), request };
    remember(p);
    try {
      const row = await api<Run>("/generation/plans", {
        ...request,
        request_key: p.key,
      });
      if (g === generation.current) {
        remember({ ...p, id: row.id });
        apply(row);
      }
    } catch (e) {
      if (g === generation.current) {
        setMessage(describe(e));
        if (e instanceof ApiError && e.status > 0 && e.status < 500) {
          setPending(null);
          try {
            sessionStorage.removeItem(prefix);
          } catch {
            /* Keep form values. */
          }
        }
      }
    } finally {
      if (g === generation.current) setBusy(false);
    }
  };
  const execute = async (row: Run, g: number) => {
    const result = await api<Run>(`/generation/runs/${row.id}/process`, {});
    if (g === generation.current) apply(result);
  };
  const confirm = async () => {
    if (!run || (run.previous_unknown && !unknownAccepted)) return;
    const g = generation.current;
    setBusy(true);
    setMessage("");
    try {
      const row = await api<Run>(`/generation/runs/${run.id}/confirm`, {
        scope_digest: run.scope_digest,
        accept_scope_and_limit: true,
        acknowledge_unknown_previous: unknownAccepted,
      });
      if (g === generation.current) {
        apply(row);
        await execute(row, g);
      }
    } catch (e) {
      if (g === generation.current)
        setMessage(describe(e) + " 请先查询本次记录，不要重复调用。");
    } finally {
      if (g === generation.current) setBusy(false);
    }
  };
  const studentReady = student && sourcePhase === "open" && sourceWrong && run && ["succeeded", "partial"].includes(run.state) && run.candidates.some(c => c.ready && c.content);
  if (studentReady) return <StudentVariantSession key={run.id} run={run} wrong={sourceWrong} owner={user!.id} answers={answers} busy={busy} message={message} uncertain={practiceUncertain} setAnswer={(id, answer) => {
    const next = { ...answers, [id]: answer }; setAnswers(next);
    try { sessionStorage.setItem(`chemai:generation:${user?.id}:answers:${run.id}`, JSON.stringify(next)); } catch { setMessage("当前作答暂未保存到本机，请保留此页面后提交。"); }
  }} submit={async () => {
    const g = generation.current; setBusy(true); setMessage("");
    try { sessionStorage.setItem(`chemai:generation:${user?.id}:practice:${run.id}`, "pending"); } catch { /* Keep input in memory until confirmed. */ }
    try { const row = await api<Run>(`/generation/runs/${run.id}/practice`, { answers: run.candidates.filter(c => c.ready).map(c => answers[c.id] || "") }); if (g === generation.current) apply(row); }
    catch (e) { if (g === generation.current) { setMessage(describe(e) + " 请查询本轮提交结果，当前作答已保留。"); setPracticeUncertain(true); } }
    finally { if (g === generation.current) setBusy(false); }
  }} query={query} prepareAgain={() => {
    try {
      sessionStorage.removeItem(prefix);
      const legacy = `chemai:generation:${user?.id}:pending`;
      const old = JSON.parse(sessionStorage.getItem(legacy) || "null") as Pending | null;
      if (old?.request?.wrong_id === wrongId) sessionStorage.removeItem(legacy);
    } catch { /* Keep the saved run in history; never call a provider here. */ }
    setRun(null); setPending(null); setMessage(""); setAnswers({}); setPracticeUncertain(false);
    setParams(old => { const next = new URLSearchParams(old); next.delete("run"); return next; }, { replace: true });
  }}/>;
  return (
    <main className="teaching-content generation-page">
      <div className="content-row">
        <div>
          <p className="eyebrow">QUESTION WORKSPACE</p>
          <h1>{student ? "错题变式练习" : "AI出题与变式"}</h1>
        </div>
      </div>
      <p>
        {student
          ? "根据本人有效错题生成新候选，自动校验通过的题目可直接练习。"
          : "按现有课程来源生成候选，保留适用校验结果，采用后进入题库草稿。"}
      </p>
      {message && (
        <p role="status" className="generation-notice">
          {message}
        </p>
      )}
      {student && sourcePhase === "loading" && <p role="status">正在读取原错题…</p>}
      {student && ["error", "denied"].includes(sourcePhase) && <section className="generation-notice"><p role="alert">{sourceError}</p>{sourcePhase === "error" && <button type="button" onClick={() => void readSource(generation.current)}>重新读取原题</button>}</section>}
      {student && sourcePhase === "inactive" && <p role="alert">原错题的有效错误依据已撤销，暂不能继续训练。</p>}
      {student && sourcePhase === "open" && sourceWrong && <OriginalWrong wrong={sourceWrong}/>}
      {student && sourcePhase === "closed" && (
        <p role="alert">相关考试答案尚未开放，暂不能通过变式获取解题依据。</p>
      )}
      <form className="card" onSubmit={prepare}>
        <fieldset className="content-work" disabled={busy || !sourceOpen}>
          {!student && (
            <label>
              生成方式
              <select
                aria-label="生成方式"
                value={purpose}
                onChange={(e) => {
                  setPurpose(e.target.value);
                }}
              >
                <option value="questions">按知识生成新题</option>
                <option value="variants">基于已确认题目生成变式</option>
              </select>
            </label>
          )}
          {!student && purpose === "variants" && (
            <label>
              已确认原题
              <select
                aria-label="已确认原题"
                required
                value={revision}
                onChange={(e) => {
                  setRevision(e.target.value);
                }}
              >
                <option value="">请选择确认版本</option>
                {revisions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
                {revision && !revisions.some((r) => r.id === revision) && (
                  <option value={revision}>已选择的历史确认版本</option>
                )}
              </select>
            </label>
          )}
          {!student && <section className="blueprint-preview" aria-label="题目蓝本"><h3>题目蓝本（可选）</h3>{revision ? <><p>{revisions.find(r => r.id === revision)?.label || "已选择的历史确认版本"}</p><p>{revisions.find(r => r.id === revision)?.source}</p><button type="button" onClick={() => setBlueprintOpen(true)}>更换蓝本</button><button type="button" onClick={() => { setRevision(""); setPurpose("questions"); }}>取消蓝本</button></> : <button type="button" onClick={() => setBlueprintOpen(true)}>选择题目蓝本</button>}</section>}
          <label>
            {student ? "本轮学习目标" : "出题主题"}
            <input
              aria-label={student ? "本轮学习目标" : "出题主题"}
              required
              readOnly={student}
              value={topic}
              maxLength={120}
              onChange={(e) => {
                setTopic(e.target.value);
              }}
            />
          </label>
          <label>
            课程知识来源
            <select
              aria-label="课程知识来源"
              value={knowledge}
              onChange={(e) => {
                setKnowledge(e.target.value);
              }}
            >
              {status?.knowledge_keys.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <div className="generation-settings">
            <label>
              目标难度
              <select
                aria-label="目标难度"
                value={difficulty}
                onChange={(e) => {
                  setDifficulty(e.target.value);
                }}
              >
                <option value="easy">容易</option>
                <option value="medium">中等</option>
                <option value="hard">困难</option>
              </select>
            </label>
            {!student && (
              <label>
                题型
                <select
                  aria-label="题型"
                  value={type}
                  onChange={(e) => {
                    setType(e.target.value);
                  }}
                >
                  <option value="single_choice">单选题</option>
                  <option value="multiple_choice">多选题</option>
                  <option value="fill_blank">填空题</option>
                  <option value="short_answer">简答题</option>
                  <option value="calculation">计算题</option>
                </select>
              </label>
            )}
            <label>
              题目数量
              <select
                aria-label="题目数量"
                value={count}
                onChange={(e) => {
                  setCount(Number(e.target.value));
                }}
              >
                {[1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n}题
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button className="primary" disabled={!status?.available}>
            {busy ? "正在处理…" : "预览本次生成范围"}
          </button>
          {status && !status.available && (
            <p>{status.reason || "当前模型配置或共享预留额度不可用。"}</p>
          )}
        </fieldset>
      </form>
      {blueprintOpen && <section className="panel blueprint-picker" role="dialog" aria-modal="true" aria-label="选择题目蓝本"><h2>选择题目蓝本</h2><label>搜索题目或来源<input aria-label="搜索蓝本" value={blueprintQuery} onChange={e => setBlueprintQuery(e.target.value)}/></label>{revisions.filter(r => (r.label + r.source).includes(blueprintQuery.trim())).map(r => <section className="panel" key={r.id}><h3>{r.label}</h3><p>{r.source}</p>{r.content?.stem && <details><summary>查看蓝本原题与参考</summary><QuestionPreview content={r.content} answers/></details>}<button type="button" onClick={() => { setRevision(r.id); setBlueprintOpen(false); }}>使用此蓝本</button></section>)}{!revisions.length && <p>暂无可用确认版本，请先到题库核对题目。</p>}<Link className="button" to="/teacher/questions?state=confirmed">到题库选择</Link><button type="button" onClick={() => setBlueprintOpen(false)}>关闭蓝本选择</button></section>}
      {run && (
        <section className="card">
          <h2>本次生成记录</h2>
          <p>
            {run.request.topic} · {run.request.count}题 ·{" "}
            {run.request.knowledge_key}
          </p>
          <p>
            {
              { easy: "容易", medium: "中等", hard: "困难" }[
                run.request.difficulty
              ]
            }{" "}
            ·{" "}
            {
              {
                single_choice: "单选题",
                multiple_choice: "多选题",
                fill_blank: "填空题",
                short_answer: "简答题",
                calculation: "计算题",
              }[run.request.question_type]
            }{" "}
            ·{" "}
            {run.request.purpose === "variants"
              ? "基于选定原题的变式"
              : "按知识生成新题"}
          </p>
          <p role="status">{labels[run.state] ?? run.state}</p>
          {run.error_message && <p role="alert">{run.error_message}</p>}
          {run.state === "planned" && (
            <>
              <p>
                将上述条件和选定课程/原题内容发送至DeepSeek，最多
                {run.max_http_requests}次请求，费用上限{run.max_cost_cny}
                元。此金额为保守预留，不是实际账单。
              </p>
              {run.previous_unknown && (
                <label className="check-row">
                  <input
                    type="checkbox"
                    aria-label="确认未知生成可能重复计费"
                    checked={unknownAccepted}
                    disabled={busy}
                    onChange={(e) => setUnknownAccepted(e.target.checked)}
                  />
                  如此前相同生成结果未知，我确认本次是可能另计费的新调用。
                </label>
              )}
              <button
                className="primary"
                disabled={
                  busy ||
                  (!!run.previous_unknown && !unknownAccepted)
                }
                onClick={confirm}
              >
                确认并开始生成
              </button>
            </>
          )}
          {run.state === "authorized" && (
            <button
              disabled={busy}
              onClick={async () => {
                const g = generation.current;
                setBusy(true);
                try {
                  await execute(run, g);
                } catch (e) {
                  if (g === generation.current) setMessage(describe(e));
                } finally {
                  if (g === generation.current) setBusy(false);
                }
              }}
            >
              执行已确认的生成
            </button>
          )}
          <button disabled={busy} onClick={query}>
            查询本次生成记录
          </button>
          {run.external_started && (
            <p>
              已记录1次请求 ·{" "}
              {run.http_state === "responded"
                ? "已收到响应"
                : run.http_state === "unknown"
                  ? "结果未知，未重发"
                  : "请求未完成"}
            </p>
          )}
          {!!run.unavailable_count &&
            ["succeeded", "partial", "failed"].includes(run.state) && (
              <p>
                有{run.unavailable_count}题未达到自动使用条件，请查看本次记录。
              </p>
            )}
        </section>
      )}
      {pending && !run && (
        <div className="generation-notice">
          <p>计划结果尚未确认，当前输入已保留。</p>
          <button disabled={busy} onClick={query}>
            查询已保存的生成计划
          </button>
        </div>
      )}
      {!student && run?.candidates.map((c, i) => (
        <section className="card" key={c.id}>
          <div className="content-row">
            <h2>
              {student ? "变式" : "候选"}
              {i + 1}
              {c.content ? " · " + c.content.title : ""}
            </h2>
            <span className="pill">
              {c.ready ? "自动校验通过" : student ? "暂不可用" : "待核对"}
            </span>
          </div>
          {c.content ? (
            <>
              <QuestionPreview content={c.content} answers />
              {c.checks && (
                <details>
                  <summary>适用校验结果</summary>
                  {c.checks.map((check) => (
                    <p key={check.dimension}>
                      {dimensions[check.dimension]}：
                      {checks[check.status] ?? check.status} · {check.reason}
                    </p>
                  ))}
                </details>
              )}
              {!student && (
                <button
                  disabled={busy}
                  onClick={async () => {
                    const g = generation.current;
                    setBusy(true);
                    try {
                      const result = await api<{ question_id: string }>(
                        `/generation/candidates/${c.id}/use`,
                        {},
                      );
                      if (g === generation.current)
                        navigate("/teacher/questions/" + result.question_id);
                    } catch (e) {
                      if (g === generation.current)
                        setMessage(
                          describe(e) + " 可查询原候选，重复采用不会新增题目。",
                        );
                    } finally {
                      if (g === generation.current) setBusy(false);
                    }
                  }}
                >
                  {c.question_id ? "打开已采用题目" : "采用为题库草稿"}
                </button>
              )}
            </>
          ) : (
            <p>{c.reason}</p>
          )}
        </section>
      ))}
      {!student && status?.history.length ? (
        <details className="card">
          <summary>我的生成记录</summary>
          {status.history.map((h) => (
            <button
              key={h.id}
              disabled={busy}
              onClick={async () => {
                const g = generation.current;
                try {
                  const row = await api<Run>(`/generation/runs/${h.id}`);
                  if (g === generation.current) apply(row);
                } catch (e) {
                  if (g === generation.current) setMessage(describe(e));
                }
              }}
            >
              {h.topic} · {labels[h.state] ?? h.state}
            </button>
          ))}
        </details>
      ) : null}
    </main>
  );
}
