import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError, describe } from "./api";
import { useAuth } from "./auth";
import { useRosterData } from "./Roster";
import { personName, classroomName } from "./presentation";
import { QuestionPreview, type QuestionContent } from "./ChemContent";
import "./teaching-content.css";
import { readWorkspaceDraft, writeWorkspaceDraft, clearWorkspaceDraft } from "./workspace-drafts";

type Q = {
  id: string;
  version: number;
  content: QuestionContent;
  confirmed_current: boolean;
  issues: string[];
  generation_checks?: { dimension: string; status: string; reason: string }[];
  source: {
    label: string;
    original?: unknown;
    adaptations: string[];
    material_file_id?: string;
  };
  source_assets: { id: string; url: string }[];
  revisions: { id: string; version: number; content: QuestionContent }[];
};
type Paper = {
  id: string;
  version: number;
  content: {
    title: string;
    kind: string;
    items: { revision_id: string; score: number | null }[];
  };
};
type Policy = {
  deadline: string | null;
  answers_at: string | null;
  business_timezone?: string;
};
type Snapshot = {
  title: string;
  kind: string;
  class_id: string;
  items: {
    revision_id: string;
    version: number;
    content: QuestionContent;
    score: number | null;
  }[];
  recipients: { id: string; display_name: string; student_number: string }[];
  policy: Policy;
  total_score: number | null;
  score_state: string;
};
type Task = {
  id: string;
  snapshot: Snapshot;
  policy_version: number;
  policy: Policy;
};
type Pending = { key: string; label: string };
type Run = <T>(path: string, body: object, label: string) => Promise<T | null>;
const typeNames: Record<string, string> = {
  single_choice: "单选题",
  multiple_choice: "多选题",
  fill_blank: "填空题",
  short_answer: "简答题",
  calculation: "计算题",
};
const kindName = (kind: string) => (kind === "exam" ? "考试" : "平时练习");
export const localDate = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("zh-CN", {
        timeZone: "Asia/Shanghai",
        dateStyle: "medium",
        timeStyle: "short",
        hour12: false,
      }).format(new Date(value)) + "（北京时间）"
    : "未设置";
export const inputDate = (s: string | null) =>
  s ? new Date(Date.parse(s) + 8 * 3600000).toISOString().slice(0, 16) : "";
export const isoDate = (s: string) => (s ? s + ":00+08:00" : null);

function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="notice error">
      {children}
    </p>
  );
}
function Loading({
  loading,
  error,
  retry,
}: {
  loading: boolean;
  error: string;
  retry: () => void;
}) {
  return loading ? (
    <p role="status">正在读取…</p>
  ) : error ? (
    <>
      <Alert>{error}</Alert>
      <button onClick={retry}>重新读取</button>
    </>
  ) : null;
}

export function TeachingContent({
  tab,
}: {
  tab: "questions" | "papers" | "publications";
}) {
  const { user } = useAuth();
  if (user?.role !== "teacher")
    return (
      <main className="dashboard">
        <Alert>当前身份无权访问教师内容</Alert>
      </main>
    );
  return <Workspace key={user.id + tab} owner={user.id} tab={tab} />;
}

function Workspace({
  owner,
  tab,
}: {
  owner: string;
  tab: "questions" | "papers" | "publications";
}) {
  const navigate = useNavigate();
  const storageKey = "chemai:content-operation:" + owner;
  const [pending, setPending] = useState<Pending | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    } catch {
      return null;
    }
  });
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [version, setVersion] = useState(0);
  const alive = useRef(true),
    retry = useRef<{ path: string; body: object } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  function remember(value: Pending | null) {
    setPending(value);
    if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
    else sessionStorage.removeItem(storageKey);
  }
  async function send<T>(path: string, payload: object): Promise<T | null> {
    setBusy(true);
    setMessage("");
    try {
      const result = await api<T>(path, payload);
      if (!alive.current) return null;
      remember(null);
      retry.current = null;
      setVersion((v) => v + 1);
      setMessage("操作已确认成功");
      return result;
    } catch (e) {
      if (alive.current) {
        setMessage(describe(e));
        if (e instanceof ApiError && e.status > 0 && e.status < 500) {
          remember(null);
          retry.current = null;
        }
      }
      return null;
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const run: Run = async <T,>(path: string, body: object, label: string) => {
    if (busy || pending) return null;
    const key = crypto.randomUUID();
    remember({ key, label });
    const payload = { ...body, request_key: key };
    retry.current = { path, body: payload };
    return send<T>(path, payload);
  };
  async function recover() {
    if (!pending) return;
    setBusy(true);
    try {
      const found = await api<{ kind: string; target_id: string }>(
        "/teacher/operations?request_key=" + encodeURIComponent(pending.key),
      );
      if (!alive.current) return;
      remember(null);
      retry.current = null;
      setMessage("已找回原操作结果，没有重复执行");
      setVersion((v) => v + 1);
      navigate(
        "/teacher/" +
          (found.kind.startsWith("question")
            ? "questions"
            : found.kind === "paper-save"
              ? "papers"
              : "publications") +
          "/" +
          found.target_id,
      );
    } catch (e) {
      if (alive.current)
        setMessage(describe(e) + "。保持待确认，可再次核对原结果。");
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <main className="dashboard teaching-content">
      <div className="greeting">
        <span className="eyebrow">TEACHING MATERIALS</span>
        <h1>
          {tab === "questions"
            ? "题库"
            : tab === "papers"
              ? "组卷与发布"
              : "已发布任务"}
        </h1>
      </div>
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {pending && (
        <section className="panel recovery">
          <b>{pending.label}：结果待确认</b>
          <p>
            先核对同一次操作，确认前暂停其他修改。刷新后仍可找回已提交结果。
          </p>
          <button disabled={busy} onClick={() => void recover()}>
            核对原操作结果
          </button>
          {retry.current && (
            <button
              disabled={busy}
              onClick={() => {
                const item = retry.current;
                if (item) void send(item.path, item.body);
              }}
            >
              重试同一次操作
            </button>
          )}
        </section>
      )}
      <fieldset className="content-work" disabled={busy || pending !== null}>
        {tab === "questions" ? (
          <Questions run={run} version={version} />
        ) : tab === "papers" ? (
          <Papers run={run} version={version} />
        ) : (
          <Publications run={run} version={version} />
        )}
      </fieldset>
    </main>
  );
}

function Questions({ run, version }: { run: Run; version: number }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [query, setQuery] = useState(""),
    [state, setState] = useState("all"),
    [page, setPage] = useState(1),
    [refresh, setRefresh] = useState(0);
  const r = useRosterData<{ items: Q[]; total: number }>(
    `/teacher/questions?q=${encodeURIComponent(query)}&state=${state}&page=${page}`,
    version + refresh,
  );
  return (
    <>
      <div className="content-toolbar">
        <label>
          搜索题目
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="标题或题干"
          />
        </label>
        <label>
          核对状态
          <select
            value={state}
            onChange={(e) => {
              setState(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">全部</option>
            <option value="pending">待核对</option>
            <option value="confirmed">当前版本已确认</option>
          </select>
        </label>
        <button onClick={() => navigate("/teacher/questions/new")}>
          录入题目
        </button>
        <Link className="button primary" to="/teacher/generate">
          AI出题与变式
        </Link>
      </div>
      <Loading {...r} retry={() => setRefresh((v) => v + 1)} />
      {id ? (
        <QuestionEditor key={id} id={id} version={version} run={run} />
      ) : (
        r.data && (
          <>
            <p className="muted">
              共{r.data.total}题 ·
              新候选保留适用校验结果，已确认版本可直接复用。
            </p>
            <div className="question-list">
              {r.data.items.map((q) => (
                <Link
                  className="panel question-card"
                  to={"/teacher/questions/" + q.id}
                  key={q.id}
                >
                  <div className="content-row">
                    <h2>{q.content.title}</h2>
                    <span className="pill">
                      {q.confirmed_current ? "已确认" : "待核对"} · v{q.version}
                    </span>
                  </div>
                  <p className="muted">
                    {typeNames[q.content.question_type]} · {q.source.label}
                  </p>
                  <p className="question-excerpt">{q.content.stem}</p>
                  <span>查看与核对 →</span>
                </Link>
              ))}
            </div>
            {!r.data.items.length && (
              <section className="panel">暂无符合条件的题目</section>
            )}
            <div className="content-actions">
              <button
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
              >
                上一页
              </button>
              <span>第{page}页</span>
              <button
                disabled={page * 20 >= r.data.total}
                onClick={() => setPage((p) => p + 1)}
              >
                下一页
              </button>
            </div>
          </>
        )
      )}
    </>
  );
}
const blank: QuestionContent = {
  title: "新题目",
  question_type: "single_choice",
  stem: "",
  choices: ["", "", "", ""],
  answer: "",
  analysis: "",
  issues: [],
  reviewed_materials: false,
  assets: [],
  tables: [],
};
function QuestionEditor({
  id,
  run,
  version,
}: {
  id: string;
  run: Run;
  version: number;
}) {
  const navigate = useNavigate();
  const [refresh, setRefresh] = useState(0);
  const r = useRosterData<Q>(
    id === "new"
      ? "/teacher/questions?page_size=1"
      : "/teacher/questions/" + id,
    version + refresh,
  );
  if (id !== "new" && (!r.data || r.loading || r.error))
    return <Loading {...r} retry={() => setRefresh((v) => v + 1)} />;
  return (
    <QuestionForm
      key={id + (id !== "new" ? r.data?.version : 0) + version}
      q={id === "new" ? null : r.data}
      onSaved={(q) => navigate("/teacher/questions/" + q.id)}
      run={run}
    />
  );
}
function QuestionForm({
  q,
  run,
  onSaved,
}: {
  q: Q | null;
  run: Run;
  onSaved: (q: Q) => void;
}) {
  const { user } = useAuth();
  const cached = readWorkspaceDraft<QuestionContent>(user?.id || "", "new-question");
  const [c, setC] = useState<QuestionContent>(q?.content ?? cached ?? blank),
    [dirty, setDirty] = useState(!q && !!cached);
  useEffect(() => { if (!q && user) try { writeWorkspaceDraft(user.id, "new-question", c); } catch { /* Retain the active form. */ } }, [q, user?.id, c]);
  function change<K extends keyof QuestionContent>(
    key: K,
    value: QuestionContent[K],
  ) {
    setC((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  }
  async function save() {
    const result = await run<Q>(
      "/teacher/questions" + (q ? "/" + q.id + "/draft" : ""),
      { expected_version: q?.version ?? 0, content: c },
      "保存题目草稿",
    );
    if (result) {
      if (!q && user) clearWorkspaceDraft(user.id, "new-question");
      setDirty(false);
      onSaved(result);
    }
  }
  return (
    <section className="panel editor">
      <div className="content-row">
        <h2>{q ? `题目草稿 v${q.version}` : "录入题目"}</h2>
      </div>
      {q && (
        <details>
          <summary>来源与适配记录</summary>
          <p>{q.source.label}</p>
          {q.source.material_file_id && (
            <Link to={"/teacher/materials/" + q.source.material_file_id}>
              查看原图与校正记录
            </Link>
          )}
          <ul>
            {q.source.adaptations.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
          {q.source_assets.map((a) => (
            <a key={a.id} href={a.url} target="_blank" rel="noreferrer">
              <img
                className="source-page"
                src={a.url}
                alt="来源原页（含答案，仅教师可见）"
              />
            </a>
          ))}
          <details>
            <summary>原始材料文字</summary>
            <pre className="source-original">
              {JSON.stringify(q.source.original, null, 2)}
            </pre>
          </details>
        </details>
      )}
      <label>
        题目标题
        <input
          value={c.title}
          maxLength={120}
          onChange={(e) => change("title", e.target.value)}
        />
      </label>
      <label>
        题型
        <select
          value={c.question_type}
          onChange={(e) => change("question_type", e.target.value)}
        >
          {Object.entries(typeNames).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        题干
        <textarea
          aria-label="题干"
          value={c.stem}
          rows={6}
          onChange={(e) => change("stem", e.target.value)}
        />
      </label>
      {c.question_type.includes("choice") && (
        <label>
          选项（每行一个，按A、B、C顺序）
          <textarea
            value={c.choices.join("\n")}
            rows={4}
            onChange={(e) => change("choices", e.target.value.split("\n"))}
          />
        </label>
      )}
      <label>
        参考答案
        <input
          value={c.answer}
          onChange={(e) => change("answer", e.target.value)}
        />
      </label>
      <label>
        答案依据
        <textarea
          value={c.analysis}
          rows={4}
          onChange={(e) => change("analysis", e.target.value)}
        />
      </label>
      <label>
        待处理问题（解决后移除对应条目）
        <textarea
          value={c.issues.join("\n")}
          rows={2}
          onChange={(e) =>
            change("issues", e.target.value.split("\n").filter(Boolean))
          }
        />
      </label>
      <label className="check-row">
        <input
          type="checkbox"
          checked={c.reviewed_materials}
          onChange={(e) => change("reviewed_materials", e.target.checked)}
        />
        我已核对题干、选项、必要题图、答案和依据
      </label>
      {!!q?.generation_checks?.length && (
        <details>
          <summary>AI候选四项校验与来源</summary>
          {q.generation_checks.map((check) => (
            <p key={check.dimension}>
              {
                {
                  balance: "配平与守恒",
                  conditions: "条件",
                  products: "产物与答案",
                  structure: "结构与题图",
                }[check.dimension]
              }
              ：{check.reason}
            </p>
          ))}
          <p>
            自动规则不足的项目需教师核对；缺图、重复选项或已发现的配平错误不能只勾选后直接确认。
          </p>
        </details>
      )}
      {!!q?.revisions.length && (
        <Link
          className="button"
          to={`/teacher/generate?revision_id=${q.revisions[0].id}`}
        >
          作蓝本 · 生成变式
        </Link>
      )}
      <p className="muted">
        {dirty
          ? "有尚未保存的修改"
          : q?.confirmed_current
            ? "当前保存版本已确认，编辑后需另存并再次确认。"
            : "保存草稿后再明确确认版本。"}
      </p>
      <div className="content-actions">
        <button className="primary" onClick={() => void save()}>
          保存题目草稿
        </button>
        <button
          disabled={!q || dirty || q.confirmed_current}
          onClick={async () => {
            if (q) {
              const result = await run<Q>(
                `/teacher/questions/${q.id}/confirm`,
                { expected_version: q.version },
                "确认题目版本",
              );
              if (result) onSaved(result);
            }
          }}
        >
          确认此版本可用于组卷
        </button>
      </div>
      {q && !dirty && !!q.issues.length && (
        <ul className="review-issues">
          {q.issues.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      )}
      <details open>
        <summary>内容预览（教师可见答案）</summary>
        <QuestionPreview content={c} answers />
      </details>
      {!!q?.revisions.length && (
        <details>
          <summary>已确认历史版本（{q.revisions.length}）</summary>
          {q.revisions.map((r) => (
            <div key={r.id}>
              <h3>v{r.version}</h3>
              <QuestionPreview content={r.content} answers />
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

function Papers({ run, version }: { run: Run; version: number }) {
  const { id } = useParams();
  const [refresh, setRefresh] = useState(0);
  const r = useRosterData<{ items: Paper[] }>(
    "/teacher/papers",
    version + refresh,
  );
  return (
    <>
      <div className="content-toolbar">
        <Link className="button primary" to="/teacher/papers/new">
          新建组卷
        </Link>
      </div>
      <Loading {...r} retry={() => setRefresh((v) => v + 1)} />
      {id ? (
        <PaperEditor id={id} version={version} run={run} />
      ) : (
        r.data && (
          <div className="question-list">
            {r.data.items.map((p) => (
              <Link
                className="panel question-card"
                key={p.id}
                to={"/teacher/papers/" + p.id}
              >
                <h2>{p.content.title}</h2>
                <p>
                  {kindName(p.content.kind)} · {p.content.items.length}题 ·
                  草稿v{p.version}
                </p>
                <span>继续编辑 / 预览发布 →</span>
              </Link>
            ))}
            {!r.data.items.length && (
              <section className="panel">
                暂无组卷草稿，先从已确认题目开始。
              </section>
            )}
          </div>
        )
      )}
    </>
  );
}
function PaperEditor({
  id,
  version,
  run,
}: {
  id: string;
  version: number;
  run: Run;
}) {
  const [refresh, setRefresh] = useState(0);
  const r = useRosterData<Paper>(
    id === "new" ? "/teacher/papers" : "/teacher/papers/" + id,
    version + refresh,
  );
  if (id !== "new" && (!r.data || r.loading || r.error))
    return <Loading {...r} retry={() => setRefresh((v) => v + 1)} />;
  return (
    <PaperForm
      key={id + version}
      paper={id === "new" ? null : r.data}
      run={run}
    />
  );
}
function TimeFields({
  value,
  change,
  kind,
}: {
  value: Policy;
  change: (p: Policy) => void;
  kind: string;
}) {
  return (
    <>
      <p className="muted">以下均为北京时间（UTC+8）</p>
      <label>
        首次作答截止（可不填）
        <input
          type="datetime-local"
          value={inputDate(value.deadline)}
          onChange={(e) =>
            change({ ...value, deadline: isoDate(e.target.value) })
          }
        />
      </label>
      {kind === "exam" && (
        <label>
          全卷参考答案统一开放时间（可不填）
          <input
            type="datetime-local"
            value={inputDate(value.answers_at)}
            onChange={(e) =>
              change({ ...value, answers_at: isoDate(e.target.value) })
            }
          />
        </label>
      )}
      <p className="muted">
        截止留空表示无该时间限制；考试答案时间留空保持关闭。参考答案开放与正式成绩确认分开。
      </p>
    </>
  );
}
function PaperForm({ paper, run }: { paper: Paper | null; run: Run }) {
  const navigate = useNavigate();
  const [c, setC] = useState<Paper["content"]>(
    paper?.content ?? { title: "", kind: "practice", items: [] },
  );
  const [dirty, setDirty] = useState(false),
    [classId, setClassId] = useState(""),
    [students, setStudents] = useState<string[]>([]),
    [policy, setPolicy] = useState<Policy>({
      deadline: null,
      answers_at: null,
    }),
    [preview, setPreview] = useState<{ id: string; snapshot: Snapshot } | null>(
      null,
    ),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [page, setPage] = useState(1),
    [refresh, setRefresh] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const configFingerprint = JSON.stringify([c, classId, students, policy]);
  const latestConfig = useRef(configFingerprint);
  latestConfig.current = configFingerprint;
  const questions = useRosterData<{ items: Q[] }>(
    "/teacher/questions?page_size=50",
    refresh,
  );
  const classes = useRosterData<{ items: { id: string; name: string }[] }>(
    "/teacher/classes",
    refresh,
  );
  const roster = useRosterData<{
    items: { id: string; display_name: string; student_number: string }[];
    total: number;
  }>(
    `/teacher/roster?class_id=${encodeURIComponent(classId)}&page_size=50&page=${page}`,
    refresh,
  );
  const versions =
    questions.data?.items.flatMap((q) =>
      q.revisions.map((r) => ({ ...r, title: q.content.title })),
    ) ?? [];
  function edit(next: Paper["content"]) {
    setC(next);
    setDirty(true);
    setPreview(null);
  }
  async function save() {
    const result = await run<Paper>(
      "/teacher/papers" + (paper ? "/" + paper.id + "/draft" : ""),
      { expected_version: paper?.version ?? 0, content: c },
      "保存组卷草稿",
    );
    if (result) navigate("/teacher/papers/" + result.id);
  }
  async function prepare() {
    if (!paper || dirty) return;
    if (!c.title.trim() || c.title.trim() === "新学习任务") { setError("发布前请填写可辨认的任务名称，例如氧化还原周练。"); return; }
    setLoading(true);
    setError("");
    setPreview(null);
    const attemptedConfig = configFingerprint;
    try {
      const result = await api<{ id: string; snapshot: Snapshot }>(
        `/teacher/papers/${paper.id}/publication-preview`,
        {
          expected_version: paper.version,
          class_id: classId,
          student_ids: students,
          policy,
        },
      );
      if (alive.current && latestConfig.current === attemptedConfig)
        setPreview(result);
    } catch (e) {
      if (alive.current) setError(describe(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }
  return (
    <section className="panel editor">
      <div className="content-row">
        <h2>{paper ? `组卷草稿 v${paper.version}` : "新建组卷"}</h2>
      </div>
      <label>
        任务名称
        <input
          value={c.title}
          maxLength={120}
          placeholder="例如：氧化还原反应周练"
          onChange={(e) => edit({ ...c, title: e.target.value })}
        />
      </label>
      <label>
        任务类型
        <select
          value={c.kind}
          onChange={(e) => {
            edit({ ...c, kind: e.target.value });
            setPolicy((p) => ({ ...p, answers_at: null }));
          }}
        >
          <option value="practice">平时练习</option>
          <option value="exam">考试</option>
        </select>
      </label>
      <Loading {...questions} retry={() => setRefresh((v) => v + 1)} />
      <label>
        加入已确认题目版本
        <select
          aria-label="加入已确认题目版本"
          value=""
          onChange={(e) => {
            if (e.target.value)
              edit({
                ...c,
                items: [
                  ...c.items,
                  { revision_id: e.target.value, score: null },
                ],
              });
          }}
        >
          <option value="">选择题目及版本</option>
          {versions
            .filter((v) => !c.items.some((x) => x.revision_id === v.id))
            .map((v) => (
              <option key={v.id} value={v.id}>
                {v.title} · v{v.version}
              </option>
            ))}
        </select>
      </label>
      {!versions.length && (
        <p>
          暂无已确认题目。<Link to="/teacher/questions">先到题库核对确认</Link>
        </p>
      )}
      {c.items.map((item, i) => (
        <div className="paper-item" key={item.revision_id}>
          <b>
            第{i + 1}题 ·{" "}
            {versions.find((v) => v.id === item.revision_id)?.title ??
              "已引用题目版本"}
          </b>
          <label>
            分值（可空）
            <input
              aria-label={`第${i + 1}题分值`}
              type="number"
              min="0"
              max="1000"
              step="0.5"
              value={item.score ?? ""}
              onChange={(e) =>
                edit({
                  ...c,
                  items: c.items.map((x, j) =>
                    j === i
                      ? {
                          ...x,
                          score:
                            e.target.value === ""
                              ? null
                              : Number(e.target.value),
                        }
                      : x,
                  ),
                })
              }
            />
          </label>
          <div className="content-actions">
            <button
              disabled={i === 0}
              onClick={() => {
                const next = [...c.items];
                [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                edit({ ...c, items: next });
              }}
            >
              上移第{i + 1}题
            </button>
            <button
              onClick={() =>
                edit({ ...c, items: c.items.filter((_, j) => j !== i) })
              }
            >
              移除第{i + 1}题
            </button>
          </div>
        </div>
      ))}
      <p className="muted">
        {dirty
          ? "修改尚未保存，保存后再预览。"
          : "组卷草稿不等于已发布。分值未全部设置时不显示整卷总分。"}
      </p>
      <button className="primary" onClick={() => void save()}>
        保存组卷草稿
      </button>
      {paper && (
        <section className="publication-config">
          <h3>设置接收对象与时间</h3>
          <Loading {...classes} retry={() => setRefresh((v) => v + 1)} />
          <label>
            目标班级
            <select
              value={classId}
              onChange={(e) => {
                setClassId(e.target.value);
                setStudents([]);
                setPage(1);
                setPreview(null);
              }}
            >
              <option value="">请选择当前授权班级</option>
              {classes.data?.items.map((x) => (
                <option value={x.id} key={x.id}>
                  {classroomName(x.name)}
                </option>
              ))}
            </select>
          </label>
          {classId && (
            <>
              <Loading {...roster} retry={() => setRefresh((v) => v + 1)} />
              <p>已选择{students.length}人；以下显示当前页名单</p>
              {roster.data?.items.map((s) => (
                <label className="check-row" key={s.id}>
                  <input
                    type="checkbox"
                    checked={students.includes(s.id)}
                    onChange={(e) => {
                      setStudents((prev) =>
                        e.target.checked
                          ? [...prev, s.id]
                          : prev.filter((id) => id !== s.id),
                      );
                      setPreview(null);
                    }}
                  />
                  {personName(s.display_name)} · {s.student_number}
                </label>
              ))}
              <div className="content-actions">
                <button
                  disabled={page === 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  名单上一页
                </button>
                <button
                  disabled={!roster.data || page * 50 >= roster.data.total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  名单下一页
                </button>
              </div>
            </>
          )}
          <TimeFields
            value={policy}
            kind={c.kind}
            change={(p) => {
              setPolicy(p);
              setPreview(null);
            }}
          />
          {error && <Alert>{error}</Alert>}
          <button
            disabled={dirty || loading || !classId || !students.length}
            onClick={() => void prepare()}
          >
            {loading ? "正在核对…" : "预览发布"}
          </button>
          {preview && (
            <section className="publication-preview">
              <h3>发布前核对</h3>
              <SnapshotView snapshot={preview.snapshot} />
              <button
                className="primary"
                onClick={async () => {
                  const result = await run<Task>(
                    "/teacher/publications",
                    { preview_id: preview.id },
                    "发布学习任务",
                  );
                  if (result) navigate("/teacher/publications/" + result.id);
                }}
              >
                确认发布给这{preview.snapshot.recipients.length}位学生
              </button>
            </section>
          )}
        </section>
      )}
    </section>
  );
}

function SnapshotView({ snapshot: s }: { snapshot: Snapshot }) {
  return (
    <>
      <h3>{s.title}</h3>
      <p>
        {kindName(s.kind)} · {s.items.length}题 ·{" "}
        {s.total_score === null
          ? s.score_state === "partial"
            ? "分值未完整配置"
            : "未设置分值"
          : `总分${s.total_score}`}
      </p>
      <p>
        接收对象：
        {s.recipients
          .map((x) => personName(x.display_name) + "（" + x.student_number + "）")
          .join("、")}
      </p>
      <p>首次截止：{localDate(s.policy.deadline)}</p>
      {s.kind === "exam" && (
        <p>
          答案统一开放：
          {s.policy.answers_at
            ? localDate(s.policy.answers_at)
            : "未设置，保持关闭"}
        </p>
      )}
      {s.items.map((item, i) => (
        <details key={item.revision_id}>
          <summary>
            第{i + 1}题 · v{item.version} ·{" "}
            {item.score === null ? "无分值" : item.score + "分"}
          </summary>
          <QuestionPreview content={item.content} answers />
        </details>
      ))}
    </>
  );
}
function Publications({ run, version }: { run: Run; version: number }) {
  const { id } = useParams();
  const [refresh, setRefresh] = useState(0);
  const r = useRosterData<{ items: Task[] }>(
    "/teacher/publications",
    version + refresh,
  );
  const item = useRosterData<Task>(
    id ? "/teacher/publications/" + id : "/teacher/publications",
    version + refresh,
  );
  return (
    <>
      <Loading {...(id ? item : r)} retry={() => setRefresh((v) => v + 1)} />
      {id
        ? item.data &&
          !item.loading &&
          !item.error && (
            <PublishedEditor key={id + version} task={item.data} run={run} />
          )
        : r.data && (
            <div className="question-list">
              {r.data.items.map((t) => (
                <Link
                  className="panel question-card"
                  key={t.id}
                  to={"/teacher/publications/" + t.id}
                >
                  <h2>{t.snapshot.title}</h2>
                  <p>
                    {kindName(t.snapshot.kind)} · {t.snapshot.items.length}题 ·
                    已分配{t.snapshot.recipients.length}人
                  </p>
                  <p>截止：{localDate(t.policy.deadline)}</p>
                  <span>查看内容快照与设置 →</span>
                </Link>
              ))}
              {!r.data.items.length && (
                <section className="panel">
                  暂无当前授权范围内的已发布任务
                </section>
              )}
            </div>
          )}
    </>
  );
}
function PublishedEditor({ task, run }: { task: Task; run: Run }) {
  const [policy, setPolicy] = useState(task.policy);
  return (
    <section className="panel editor">
      <div className="content-row">
        <h2>已发布内容快照</h2>
      </div>
      <p className="muted">发布内容固定；之后编辑题库不会改变这份任务。</p>
      <SnapshotView snapshot={{ ...task.snapshot, policy: task.policy }} />
      <section className="publication-config">
        <h3>调整任务设置 · v{task.policy_version}</h3>
        <TimeFields
          value={policy}
          change={setPolicy}
          kind={task.snapshot.kind}
        />
        <p className="muted">
          可延长已有截止、补设或调整未生效的考试开放时间。已生效开放不撤回。学生交卷后可到判卷与复核查看。
        </p>
        <button
          className="primary"
          onClick={() =>
            void run(
              `/teacher/publications/${task.id}/policy`,
              {
                expected_version: task.policy_version,
                policy: {
                  deadline: policy.deadline,
                  answers_at: policy.answers_at,
                },
              },
              "更新发布设置",
            )
          }
        >
          确认更新任务设置
        </button>
      </section>
    </section>
  );
}

export function StudentTasks() {
  const { user } = useAuth();
  if (user?.role !== "student")
    return (
      <main className="dashboard">
        <Alert>当前身份无权访问学生任务</Alert>
      </main>
    );
  return <TaskList key={user.id} />;
}
function TaskList() {
  const [refresh, setRefresh] = useState(0);
  const [params, setParams] = useSearchParams();
  const completed = params.get("tab") === "completed";
  const selectTab = (tab: "pending" | "completed") => { const next = new URLSearchParams(params); next.set("tab", tab); setParams(next); };
  const r = useRosterData<{ items: { id: string; title: string; kind: string; question_count: number; deadline: string | null; first_deadline?: string | null; round_no?: number; deadline_reached: boolean; learning_state?: string; answered_count?: number; attempt_id?: string | null; grade_version?: number | null }[] }>("/student/tasks", refresh);
  const pending = r.data?.items.filter(t => t.learning_state !== "completed") || [];
  const done = r.data?.items.filter(t => t.learning_state === "completed") || [];
  const shown = completed ? done : pending;
  return <main className="dashboard teaching-content student-task-list"><div className="greeting"><h1>学习任务</h1><p>查看教师布置的任务、作答进度与本轮结果。</p></div>
    <Loading {...r} retry={() => setRefresh(v => v + 1)}/>
    {r.data && !r.loading && !r.error && <><nav className="archive-switch" aria-label="任务完成筛选"><button aria-pressed={!completed} onClick={() => selectTab("pending")}>待完成（{pending.length}）</button><button aria-pressed={completed} onClick={() => selectTab("completed")}>已完成（{done.length}）</button></nav><div className="question-list">
      {shown.map(t => <section className="panel" key={t.id}><div className="content-row"><h2>{t.title}</h2><span className="pill">{kindName(t.kind)}</span></div><p>{t.question_count}题 · {(t.round_no ?? 0) > 0 ? `重做${t.round_no}截止` : "首次截止"}：{localDate(t.deadline)}</p><p className="learning-task-progress">教师布置 · {t.learning_state === "completed" ? (t.grade_version ? "已完成 · 结果已发布" : "已交卷 · 等待批阅") : t.learning_state === "in_progress" ? "进行中" : "未开始"} · {t.answered_count ?? 0}/{t.question_count}已作答</p>{t.deadline_reached && t.learning_state !== "completed" && <p>本轮已到截止时间</p>}<Link className="button primary" state={{ taskListTab: completed ? "completed" : "pending" }} to={completed && t.attempt_id ? `/student/attempts/${t.attempt_id}/result` : `/student/tasks/${t.id}`}>{completed ? "查看结果" : t.learning_state === "in_progress" ? "继续作答" : "开始练习"}</Link>{completed && <Link className="button" state={{ taskListTab: "completed" }} to={`/student/tasks/${t.id}`}>查看任务与重做</Link>}</section>)}
      {!shown.length && <section className="panel"><h2>{r.data.items.length ? (completed ? "暂无已完成任务" : "暂无待完成任务") : "暂无分配给你的任务"}</h2>{!r.data.items.length && <><p>老师发布并选择你后，任务会出现在这里。</p><button onClick={() => setRefresh(v => v + 1)}>刷新任务</button></>}</section>}
    </div></>}
  </main>;
}
