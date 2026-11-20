import { useEffect, useRef, useState } from "react";
import { api, ApiError, describe } from "./api";

type Page = {
  id: string;
  page_no: number;
  state: string;
  original_text: string;
  engine: string;
};
type Run = {
  id: string;
  file_id: string;
  input_version: number;
  approved: boolean;
  state: string;
  scope_digest: string;
  max_cost_cny: string;
  max_requests: number;
  error_code: string | null;
  scope: {
    filename: string;
    purpose: string;
    mode: string;
    pages: { page_no: number; previous_unknown: boolean }[];
  };
  calls: {
    sequence: number;
    kind: string;
    page_no: number | null;
    state: string;
    elapsed_ms: number | null;
  }[];
};
type Status = {
  available: boolean;
  reason: string;
  remaining_reservation_cny: string;
  items: Run[];
};
const states: Record<string, string> = {
  planned: "待确认，尚未调用",
  queued: "已确认，等待执行",
  running: "正在识别",
  succeeded: "识别结束，请对照原图核对",
  partial: "部分页面完成，其余页面待处理",
  waiting_ocr: "尚未识别",
  failed: "识别未完成",
  unknown: "结果未知，未自动重发",
  cancelled: "权限或资料已变化，已停止",
  stale: "资料版本已变化，已停止",
};

export function MaterialOCR({
  fileId,
  version,
  pages,
  disabled,
  onFinished,
}: {
  fileId: string;
  version: number;
  pages: Page[];
  disabled: boolean;
  onFinished: () => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [mode, setMode] = useState("accurate_basic");
  const [selected, setSelected] = useState<string[]>([]);
  const [accepted, setAccepted] = useState(false),
    [unknownAccepted, setUnknownAccepted] = useState(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [uncertain, setUncertain] = useState<{
    key: string;
    action: "plan" | "confirm" | "process";
  } | null>(null);
  const generation = useRef(0);
  const finished = useRef<string | null>(null);
  const done = useRef(onFinished);
  done.current = onFinished;
  const eligible = pages.filter(
    (p) =>
      ["waiting_ocr", "failed", "unknown"].includes(p.state) &&
      !p.original_text &&
      !p.engine.startsWith("baidu_"),
  );
  const eligibleKey = eligible.map((p) => p.id).join(",");
  useEffect(() => {
    const g = ++generation.current;
    setRun(null);
    setStatus(null);
    setUncertain(null);
    setMessage("");
    setBusy(false);
    setAccepted(false);
    setUnknownAccepted(false);
    api<Status>(`/teacher/materials/${fileId}/ocr`)
      .then((x) => {
        if (g === generation.current) {
          setStatus(x);
          setRun(x.items.find((r) => r.approved) ?? x.items[0] ?? null);
        }
      })
      .catch((e) => {
        if (g === generation.current) setMessage(describe(e));
      });
    return () => {
      generation.current++;
    };
  }, [fileId]);
  useEffect(() => {
    setSelected(
      pages
        .filter(
          (p) =>
            ["waiting_ocr", "failed", "unknown"].includes(p.state) &&
            !p.original_text &&
            !p.engine.startsWith("baidu_"),
        )
        .map((p) => p.id),
    );
    setAccepted(false);
    setUnknownAccepted(false);
    // A new processing generation must be previewed again before new consent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, version, eligibleKey]);

  const readRun = async (identifier: string, g: number) => {
    const row = await api<Run>(`/teacher/material-ocr-runs/${identifier}`);
    if (g === generation.current) {
      setRun(row);
      if (
        row.approved &&
        !["queued", "running"].includes(row.state) &&
        finished.current !== row.id
      ) {
        finished.current = row.id;
        done.current();
      }
    }
    return row;
  };
  useEffect(() => {
    if (run?.state !== "running") return;
    const g = generation.current;
    const timer = setTimeout(() => {
      readRun(run.id, g).catch((e) => {
        if (g === generation.current) setMessage(describe(e));
      });
    }, 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);
  const process = async (row: Run, g: number) => {
    setUncertain({ key: row.id, action: "process" });
    await api(`/teacher/material-ocr-runs/${row.id}/process`, {});
    if (g !== generation.current) return;
    await readRun(row.id, g);
    if (g === generation.current) setUncertain(null);
  };
  const prepare = async () => {
    const g = generation.current,
      key = crypto.randomUUID();
    setBusy(true);
    setMessage("");
    setAccepted(false);
    setUnknownAccepted(false);
    setUncertain({ key, action: "plan" });
    try {
      const result = await api<{ ocr_run_id: string }>(
        `/teacher/materials/${fileId}/ocr-plans`,
        {
          request_key: key,
          expected_file_version: version,
          page_ids: selected,
          mode,
        },
      );
      if (g !== generation.current) return;
      await readRun(result.ocr_run_id, g);
      if (g === generation.current) setUncertain(null);
    } catch (e) {
      if (g === generation.current) {
        setMessage(describe(e) + " 尚未获得确认时不会调用OCR，请先查询记录。");
        if (e instanceof ApiError && e.status > 0 && e.status < 500)
          setUncertain(null);
      }
    } finally {
      if (g === generation.current) setBusy(false);
    }
  };
  const confirm = async () => {
    if (!run || !accepted) return;
    const g = generation.current,
      key = crypto.randomUUID();
    setBusy(true);
    setMessage("");
    setUncertain({ key, action: "confirm" });
    try {
      await api(`/teacher/material-ocr-runs/${run.id}/confirm`, {
        request_key: key,
        scope_digest: run.scope_digest,
        accept_external_upload_and_limit: true,
        acknowledge_unknown_previous: unknownAccepted,
      });
      if (g !== generation.current) return;
      const row = await readRun(run.id, g);
      if (g === generation.current) await process(row, g);
    } catch (e) {
      if (g === generation.current) {
        setMessage(describe(e) + " 请查询本次记录，系统不会自动重发。");
        if (e instanceof ApiError && e.status > 0 && e.status < 500)
          setUncertain(null);
      }
    } finally {
      if (g === generation.current) setBusy(false);
    }
  };
  const query = async () => {
    const g = generation.current;
    setBusy(true);
    setMessage("");
    try {
      let identifier = run?.id;
      if (uncertain?.action === "plan") {
        const op = await api<{ ocr_run_id: string }>(
          "/teacher/materials/operations/" + uncertain.key,
        );
        identifier = op.ocr_run_id;
      }
      if (identifier && g === generation.current) await readRun(identifier, g);
      if (g === generation.current) setUncertain(null);
    } catch (e) {
      if (g === generation.current) setMessage(describe(e));
    } finally {
      if (g === generation.current) setBusy(false);
    }
  };
  const locked = busy || disabled;
  return (
    <section className="card material-ocr" aria-label="云端文字识别">
      <h2>云端文字识别</h2>
      <p>
        先选择页面并预览，确认后才将这些原图发送至百度OCR。公式、上下标及手写结果仍需对照原图核对。
      </p>
      {message && <p role="status">{message}</p>}
      {status && !status.available && <p>{status.reason}。</p>}
      {status?.available && eligible.length > 0 && (
        <fieldset disabled={locked}>
          <legend>选择本次识别范围</legend>
          <label>
            识别类型
            <select
              aria-label="识别类型"
              value={mode}
              onChange={(e) => {
                setMode(e.target.value);
                setAccepted(false);
              }}
            >
              <option value="accurate_basic">印刷文字（高精度）</option>
              <option value="handwriting">手写文字</option>
            </select>
          </label>
          <div className="content-actions">
            {eligible.map((p) => (
              <label key={p.id}>
                <input
                  type="checkbox"
                  aria-label={`识别第${p.page_no}页`}
                  checked={selected.includes(p.id)}
                  onChange={(e) => {
                    setSelected((old) =>
                      e.target.checked
                        ? [...old, p.id]
                        : old.filter((x) => x !== p.id),
                    );
                    setAccepted(false);
                  }}
                />
                第{p.page_no}页
              </label>
            ))}
          </div>
          <button disabled={!selected.length} onClick={prepare}>
            预览识别范围与费用
          </button>
        </fieldset>
      )}
      {run && (
        <div className="material-notice">
          <h3>本次识别记录</h3>
          <p>
            {run.scope.filename} ·{" "}
            {run.scope.purpose === "answer_sheet" ? "学生答题卡" : "题库资料"} ·{" "}
            {run.scope.mode === "handwriting"
              ? "手写文字"
              : "印刷文字（高精度）"}
          </p>
          <p>
            第{run.scope.pages.map((p) => p.page_no).join("、")}页；最多
            {run.max_requests}次请求（含1次鉴权），费用上限
            {Number(run.max_cost_cny).toFixed(2)}元。
          </p>
          <p>
            此金额为保守预留，不是实际账单；免费资源是否抵扣以服务商记录为准。
          </p>
          <p role="status">{states[run.state] ?? run.state}</p>
          {!run.approved && run.input_version === version && !uncertain && (
            <div>
              <label>
                <input
                  type="checkbox"
                  aria-label="同意识别范围与费用上限"
                  checked={accepted}
                  onChange={(e) => setAccepted(e.target.checked)}
                  disabled={locked}
                />
                我同意将上述页面发送至百度OCR，并接受本次费用上限。
              </label>
              {run.scope.pages.some((p) => p.previous_unknown) && (
                <label>
                  <input
                    type="checkbox"
                    checked={unknownAccepted}
                    onChange={(e) => setUnknownAccepted(e.target.checked)}
                  />
                  上次结果未知，可能已产生费用；我确认本次是一次新的识别。
                </label>
              )}
              <button
                className="primary"
                disabled={
                  locked ||
                  !accepted ||
                  (run.scope.pages.some((p) => p.previous_unknown) &&
                    !unknownAccepted)
                }
                onClick={confirm}
              >
                确认并开始识别
              </button>
            </div>
          )}
          {run.approved && run.state === "queued" && !uncertain && (
            <button
              disabled={locked}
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
              执行已确认的识别任务
            </button>
          )}
          {run.error_code && (
            <p>识别未完成，已有成功页面保留。可核对原图并手动校正。</p>
          )}
          <button disabled={locked} onClick={query}>
            查询本次识别记录
          </button>
          {run.calls.length > 0 && (
            <details>
              <summary>实际请求记录（{run.calls.length}次）</summary>
              {run.calls.map((c) => (
                <p key={c.sequence}>
                  {c.kind === "baidu_auth"
                    ? "服务鉴权"
                    : `第${c.page_no}页识别`}{" "}
                  ·{" "}
                  {c.state === "responded"
                    ? "已收到响应"
                    : c.state === "unknown"
                      ? "结果未知"
                      : "请求失败"}
                  {c.elapsed_ms !== null ? ` · ${c.elapsed_ms}毫秒` : ""}
                </p>
              ))}
            </details>
          )}
        </div>
      )}
      {uncertain && !busy && (
        <p role="alert">
          操作结果尚未确认。请先查询本次识别记录，刷新页面也不会自动重新发送原图。
        </p>
      )}
      {status?.items.filter((x) => x.id !== run?.id).length ? (
        <details>
          <summary>此前识别记录</summary>
          {status.items
            .filter((x) => x.id !== run?.id)
            .map((x) => (
              <button
                disabled={locked}
                key={x.id}
                onClick={() => {
                  setRun(x);
                  setAccepted(false);
                }}
              >
                {x.scope.filename} · 第
                {x.scope.pages.map((p) => p.page_no).join("、")}页 ·{" "}
                {states[x.state] ?? x.state}
              </button>
            ))}
        </details>
      ) : null}
    </section>
  );
}
