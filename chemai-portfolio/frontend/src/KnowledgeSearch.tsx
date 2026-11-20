import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, describe } from "./api";
import { useAuth } from "./auth";
import "./teaching-content.css";
import "./knowledge.css";

type Entry = {
  key: string;
  content: { category: string; description: string };
  citation: { source_sha256: string; entry_key: string };
  relations: { target: string; resolved: boolean }[];
  similarity?: number;
};
type Result = {
  mode: "keyword" | "semantic";
  vector_origin: string;
  new_cloud_request: boolean;
  total: number;
  items: Entry[];
  source: {
    label: string;
    path: string;
    sha256: string;
    entry_count: number;
    unresolved_targets: string[];
  };
  index?: { version: string; model: string; dimension: number };
};
type Run = {
  id: string;
  state: string;
  approved: boolean;
  scope_digest: string;
  scope: {
    query: string;
    max_cost_cny: string;
    max_http_requests: number;
    previous_unknown: boolean;
  };
  external_started: boolean;
  http_state: string | null;
  elapsed_ms: number | null;
  error_code: string | null;
  result: Result | null;
};
type Status = {
  index: {
    version: string;
    model: string;
    dimension: number;
    entries: number;
  } | null;
  examples: { id: string; query: string }[];
  reason: string;
  new_queries_available: boolean;
  query_cost_cap_cny: string;
};
type Pending = { key: string; id?: string; query: string };
type History = { id: string; query: string; state: string };
const states: Record<string, string> = {
  planned: "待确认，尚未调用",
  authorized: "已确认，等待执行",
  running: "正在查询",
  succeeded: "查询完成",
  unknown: "结果未知，未自动重发",
  failed: "查询未完成",
  cancelled: "许可已失效，已停止",
};

export function KnowledgeSearch() {
  const { user } = useAuth();
  const allowed = user?.role === "teacher" || user?.role === "student";
  const [query, setQuery] = useState(""),
    [mode, setMode] = useState<"keyword" | "semantic">("keyword");
  const [status, setStatus] = useState<Status | null>(null),
    [history, setHistory] = useState<History[]>([]);
  const [result, setResult] = useState<Result | null>(null),
    [resultQuery, setResultQuery] = useState("");
  const [run, setRun] = useState<Run | null>(null),
    [pending, setPending] = useState<Pending | null>(null);
  const [accepted, setAccepted] = useState(false),
    [unknownAccepted, setUnknownAccepted] = useState(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const generation = useRef(0);
  const prefix = `chemai:knowledge:${user?.id}:pending`;
  const remember = (p: Pending) => {
    setPending(p);
    try {
      sessionStorage.setItem(prefix, JSON.stringify(p));
    } catch {
      /* Keep the in-memory intent. */
    }
  };
  const acceptRun = (row: Run) => {
    setRun(row);
    setHistory((old) =>
      [
        { id: row.id, query: row.scope.query, state: row.state },
        ...old.filter((x) => x.id !== row.id),
      ].slice(0, 30),
    );
    if (row.result) {
      setResult(row.result);
      setResultQuery(row.scope.query);
    }
  };
  useEffect(() => {
    const g = ++generation.current;
    setQuery("");
    setResult(null);
    setRun(null);
    setPending(null);
    setStatus(null);
    setHistory([]);
    setBusy(false);
    setMessage("");
    setAccepted(false);
    setUnknownAccepted(false);
    if (!allowed) return;
    Promise.all([
      api<Status>("/knowledge/retrieval"),
      api<{ items: History[] }>("/knowledge/query-history"),
    ])
      .then(([s, h]) => {
        if (g === generation.current) {
          setStatus(s);
          setHistory(h.items);
        }
      })
      .catch((e) => {
        if (g === generation.current) setMessage(describe(e));
      });
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(prefix) ?? "null",
      ) as Pending | null;
      if (
        saved &&
        typeof saved.key === "string" &&
        typeof saved.query === "string"
      ) {
        setPending(saved);
        setQuery(saved.query);
        setMode("semantic");
        api<Run>(
          saved.id
            ? `/knowledge/query-runs/${saved.id}`
            : `/knowledge/operations/${saved.key}`,
        )
          .then((row) => {
            if (g === generation.current) acceptRun(row);
          })
          .catch((e) => {
            if (g === generation.current)
              setMessage(describe(e) + " 已保留原操作，不会自动重新调用。");
          });
      }
    } catch {
      /* Ignore malformed browser storage. */
    }
    return () => {
      generation.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, allowed]);
  useEffect(() => {
    if (run?.state !== "running") return;
    const g = generation.current;
    const timer = setTimeout(() => {
      api<Run>(`/knowledge/query-runs/${run.id}`)
        .then((row) => {
          if (g === generation.current) acceptRun(row);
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
        <h1>课程知识检索仅供教师和学生使用</h1>
      </main>
    );

  const requestPlan = async (q: string, g: number) => {
    const p = { key: crypto.randomUUID(), query: q };
    remember(p);
    const row = await api<Run>("/knowledge/query-plans", {
      request_key: p.key,
      query: q,
    });
    if (g === generation.current) {
      remember({ ...p, id: row.id });
      acceptRun(row);
    }
  };
  const search = async (q = query, selectedMode = mode) => {
    if (!q.trim()) {
      setMessage("请输入知识名称或课程问题。");
      return;
    }
    const g = generation.current;
    setBusy(true);
    setMessage("");
    setAccepted(false);
    setUnknownAccepted(false);
    setRun(null);
    setResult(null);
    setPending(null);
    try {
      sessionStorage.removeItem(prefix);
    } catch {
      /* Browser storage is optional. */
    }
    try {
      const data = await api<Result>("/knowledge/search", {
        query: q,
        mode: selectedMode,
        limit: 3,
      });
      if (g === generation.current) {
        setResult(data);
        setResultQuery(q);
      }
    } catch (e) {
      if (g !== generation.current) return;
      if (
        e instanceof ApiError &&
        e.code === "SEMANTIC_QUERY_ALLOWANCE_REQUIRED"
      ) {
        try {
          await requestPlan(q, g);
        } catch (planError) {
          if (g === generation.current) {
            setMessage(
              describe(planError) +
                " 普通搜索仍可单独使用，未自动改用其他方式。",
            );
            if (
              planError instanceof ApiError &&
              planError.status > 0 &&
              planError.status < 500
            ) {
              setPending(null);
              try {
                sessionStorage.removeItem(prefix);
              } catch {
                /* Keep the typed query. */
              }
            }
          }
        }
      } else setMessage(describe(e));
    } finally {
      if (g === generation.current) setBusy(false);
    }
  };
  const readRun = async () => {
    if (!pending && !run) return;
    const g = generation.current;
    setBusy(true);
    setMessage("");
    try {
      const row = await api<Run>(
        run?.id || pending?.id
          ? `/knowledge/query-runs/${run?.id ?? pending?.id}`
          : `/knowledge/operations/${pending?.key}`,
      );
      if (g === generation.current) acceptRun(row);
    } catch (e) {
      if (g === generation.current) setMessage(describe(e));
    } finally {
      if (g === generation.current) setBusy(false);
    }
  };
  const process = async (row: Run, g: number) => {
    const output = await api<Run>(
      `/knowledge/query-runs/${row.id}/process`,
      {},
    );
    if (g === generation.current) acceptRun(output);
  };
  const confirm = async () => {
    if (!run || !accepted) return;
    const g = generation.current;
    setBusy(true);
    setMessage("");
    try {
      const row = await api<Run>(`/knowledge/query-runs/${run.id}/confirm`, {
        scope_digest: run.scope_digest,
        accept_query_and_limit: true,
        acknowledge_unknown_previous: unknownAccepted,
      });
      if (g === generation.current) {
        acceptRun(row);
        await process(row, g);
      }
    } catch (e) {
      if (g === generation.current)
        setMessage(describe(e) + " 请查询本次记录，系统不会自动重发。");
    } finally {
      if (g === generation.current) setBusy(false);
    }
  };
  return (
    <main className="teaching-content knowledge-search">
      <div className="content-row">
        <div>
          <p className="eyebrow">COURSE EVIDENCE</p>
          <h1>课程知识检索</h1>
        </div>
      </div>
      <p>
        只查找现有21条课程知识。结果用于寻找依据，相关条目不代表前置关系或已验证的解题结论。
      </p>
      {message && (
        <p role="status" className="knowledge-notice">
          {message}
        </p>
      )}
      <form
        className="card"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void search();
        }}
      >
        <fieldset className="content-work" disabled={busy}>
          <label>
            想查的知识或问题
            <textarea
              aria-label="想查的知识或问题"
              maxLength={200}
              required
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setAccepted(false);
              }}
            />
          </label>
          <label>
            搜索方式
            <select
              aria-label="搜索方式"
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as "keyword" | "semantic");
                setAccepted(false);
              }}
            >
              <option value="keyword">普通搜索（文字匹配）</option>
              <option value="semantic">语义搜索（按含义找资料）</option>
            </select>
          </label>
          <p>
            {mode === "keyword"
              ? "普通搜索在本地进行，不调用云服务。"
              : "已有问题可直接查看保存的结果；新问题需单独确认1次云查询。"}
          </p>
          <button className="primary">
            {busy ? "正在处理…" : "搜索课程知识"}
          </button>
        </fieldset>
      </form>
      {status?.examples.length ? (
        <section className="card">
          <h2>历史查询</h2>
          <p>选择问题，查看已保存的查询结果。</p>
          <div className="knowledge-examples">
            {status.examples.map((e) => (
              <button
                disabled={busy}
                key={e.id}
                onClick={() => {
                  setQuery(e.query);
                  setMode("semantic");
                  void search(e.query, "semantic");
                }}
              >
                {e.query}
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {status && !status.index && (
        <p className="knowledge-notice">
          {status.reason.replaceAll("已有示例", "历史查询")}。普通搜索可单独使用。
        </p>
      )}
      {run && (
        <section className="card" aria-label="本次语义查询记录">
          <h2>本次语义查询</h2>
          <p>{run.scope.query}</p>
          <p>
            只将这条查询发送至阿里云百炼Embedding，最多
            {run.scope.max_http_requests}次请求，费用上限
            {run.scope.max_cost_cny}元。此金额是保守预留，不是实际账单。
          </p>
          <p role="status">{states[run.state] ?? run.state}</p>
          {run.state === "planned" && run.scope.query === query && (
            <div className="content-work">
              <label>
                <input
                  type="checkbox"
                  aria-label="同意本次查询及费用上限"
                  checked={accepted}
                  disabled={busy}
                  onChange={(e) => setAccepted(e.target.checked)}
                />
                我同意发送上述查询，并接受本次费用上限。
              </label>
              {run.scope.previous_unknown && (
                <label>
                  <input
                    type="checkbox"
                    aria-label="确认未知查询可能重复计费"
                    checked={unknownAccepted}
                    disabled={busy}
                    onChange={(e) => setUnknownAccepted(e.target.checked)}
                  />
                  此前相同查询结果未知，可能已产生费用；我确认这是一次新的调用。
                </label>
              )}
              <button
                className="primary"
                disabled={
                  busy ||
                  !accepted ||
                  (run.scope.previous_unknown && !unknownAccepted)
                }
                onClick={confirm}
              >
                确认并开始语义查询
              </button>
            </div>
          )}
          {run.state === "authorized" && (
            <button
              disabled={busy}
              onClick={async () => {
                const g = generation.current;
                setBusy(true);
                try {
                  await process(run, g);
                } catch (e) {
                  if (g === generation.current) setMessage(describe(e));
                } finally {
                  if (g === generation.current) setBusy(false);
                }
              }}
            >
              执行已确认的查询
            </button>
          )}
          <button disabled={busy} onClick={readRun}>
            查询本次执行记录
          </button>
          {run.external_started && (
            <p>
              已记录1次请求 ·{" "}
              {run.http_state === "responded"
                ? "已收到响应"
                : run.http_state === "unknown"
                  ? "结果未知，不自动重发"
                  : "请求未完成"}
              {run.elapsed_ms !== null ? ` · ${run.elapsed_ms}毫秒` : ""}
            </p>
          )}
          {run.error_code && (
            <p>查询未完成，可保留这条问题并手动选择普通搜索。</p>
          )}
        </section>
      )}
      {pending && !run && (
        <section className="knowledge-notice">
          <p>查询计划尚未确认，请先读取已有记录，刷新不会自动重发。</p>
          <button disabled={busy} onClick={readRun}>
            查询已保存的计划
          </button>
        </section>
      )}
      {result && (
        <section aria-label="知识搜索结果">
          <h2>
            {result.mode === "semantic" ? "语义搜索结果" : "普通搜索结果"}
          </h2>
          <p>查询：{resultQuery}</p>
          <p>
            {result.total
              ? `共检索到${result.total}条候选，显示前${result.items.length}条。`
              : "没有找到符合文字条件的课程条目。"}
          </p>
          {result.mode === "semantic" && (
            <p className="knowledge-notice">
              排序表示含义相近程度，不代表事实正确。
              {result.vector_origin === "reused_approved_course_query"
                ? "本次使用已保存的查询结果，没有再次联网。"
                : "当前读取已保存的个人查询结果，不重新调用。"}
            </p>
          )}
          {result.items.map((e, i) => (
            <article className="card" key={e.key}>
              <p className="eyebrow">
                {i + 1} · {e.content.category}
              </p>
              <h3>{e.key}</h3>
              <p>{e.content.description}</p>
              <details>
                <summary>查看来源与相关条目</summary>
                <p>{result.source.label}</p>
                <p>来源条目：{e.citation.entry_key}</p>
                <code>{e.citation.source_sha256}</code>
                <ul>
                  {e.relations.map((r, j) => (
                    <li key={j}>
                      {r.target}
                      {r.resolved
                        ? " · 原素材中的相关条目"
                        : " · 缺失目标，尚无对应条目"}
                    </li>
                  ))}
                </ul>
                <p>原素材未提供前置关系，不能据此建立前置链。</p>
              </details>
            </article>
          ))}
          {result.index && (
            <details className="card">
              <summary>真实向量及来源版本</summary>
              <p>
                模型：{result.index.model} · {result.index.dimension}维 ·
                21条课程索引
              </p>
              <code>{result.index.version}</code>
              <p>当前只读取课程素材，不包含私有题目、原答或成绩。</p>
            </details>
          )}
        </section>
      )}
      {history.length > 0 && (
        <details className="card">
          <summary>我的近期查询记录</summary>
          {history.map((h) => (
            <button
              key={h.id}
              disabled={busy}
              onClick={async () => {
                const g = generation.current;
                setBusy(true);
                try {
                  const row = await api<Run>(`/knowledge/query-runs/${h.id}`);
                  if (g === generation.current) {
                    setQuery(row.scope.query);
                    setMode("semantic");
                    setAccepted(false);
                    acceptRun(row);
                  }
                } catch (e) {
                  if (g === generation.current) setMessage(describe(e));
                } finally {
                  if (g === generation.current) setBusy(false);
                }
              }}
            >
              {h.query} · {states[h.state] ?? h.state}
            </button>
          ))}
        </details>
      )}
    </main>
  );
}
