import { useEffect, useRef, useState } from "react";
import { api, describe, ApiError } from "./api";
import { useAuth } from "./auth";

export type AIRun = {
  id: string;
  kind: "grading" | "chat";
  state: string;
  scope_digest: string;
  max_http_requests: number;
  max_cost_cny: string;
  model: string;
  previous_unknown: boolean;
  stale: boolean;
  applied_version: number | null;
  can_apply?: boolean;
  error_message: string;
  draft_version?: number;
  base_grade_version?: number;
  items?: {
    position: number;
    status: string;
    score: number | null;
    confirmed: boolean;
    reason: string;
  }[];
  messages?: { role: string; content: string }[];
  reply?: string;
  message?: string;
  previous_id?: string | null;
  request_key?: string;
  conversation_id?: string;
  conversation_title?: string;
};
type Pending = { key: string; id?: string };
type Status = {
  available: boolean;
  reason: string;
  history: { id: string; state: string; message: string }[];
  conversations?: { id: string; conversation_id: string; state: string; message: string }[];
};
export const aiLabels: Record<string, string> = {
  planned: "待确认",
  authorized: "已确认，待执行",
  running: "处理中",
  succeeded: "已完成",
  partial: "已有结果，部分需复核",
  unknown: "结果未知，未重发",
  failed: "未完成",
  cancelled: "许可已过期",
};

export function useAssistance(slot: string) {
  const { user } = useAuth();
  const storage = `chemai:assistance:${user?.id}:${slot}`;
  const [run, setRun] = useState<AIRun | null>(null),
    [pending, setPending] = useState<Pending | null>(null);
  const [status, setStatus] = useState<Status | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const alive = useRef(0);
  const [resetVersion, setResetVersion] = useState(0);
  const save = (p: Pending) => {
    setPending(p);
    try {
      sessionStorage.setItem(storage, JSON.stringify(p));
    } catch {
      /* Keep the in-memory operation. */
    }
  };
  const apply = (row: AIRun) => {
    setRun(row);
    save({ key: row.id, id: row.id });
  };
  useEffect(() => {
    const token = ++alive.current;
    setRun(null);
    setPending(null);
    setStatus(null);
    setMessage("");
    setBusy(false);
    if (!user) return;
    void api<Status>(
      "/assistance/status" +
        (slot.startsWith("grading:")
          ? "?attempt_id=" + encodeURIComponent(slot.slice(8))
          : ""),
    )
      .then((s) => {
        if (alive.current === token) setStatus(s);
      })
      .catch((e) => {
        if (alive.current === token) setMessage(describe(e));
      });
    try {
      const p = JSON.parse(
        sessionStorage.getItem(storage) || "null",
      ) as Pending | null;
      if (p?.key) {
        setPending(p);
        void api<AIRun>(
          p.id ? "/assistance/runs/" + p.id : "/assistance/operations/" + p.key,
        )
          .then((r) => {
            if (alive.current === token) {
              setRun(r);
              save({ key: p.key, id: r.id });
            }
          })
          .catch((e) => {
            if (alive.current === token)
              setMessage(describe(e) + " 请查询原记录，未自动重发。");
          });
      }
    } catch {
      /* Invalid local state never starts work. */
    }
    return () => {
      alive.current++;
    };
  }, [storage, slot, user?.id, resetVersion]);
  async function work(action: (token: number) => Promise<void>) {
    if (busy) return false;
    const token = alive.current;
    setBusy(true);
    setMessage("");
    try {
      await action(token);
      return alive.current === token;
    } catch (e) {
      if (alive.current === token)
        setMessage(
          describe(e) + " 操作结果不明确时请查询原记录，不要重复发送。",
        );
      return false;
    } finally {
      if (alive.current === token) setBusy(false);
    }
  }
  async function execute(row: AIRun, token: number) {
    const result = await api<AIRun>(
      "/assistance/runs/" + row.id + "/process",
      {},
    );
    if (alive.current === token) apply(result);
  }
  async function confirm(row: AIRun, token: number, unknown = false) {
    const result = await api<AIRun>("/assistance/runs/" + row.id + "/confirm", {
      scope_digest: row.scope_digest,
      accept_scope_and_limit: true,
      acknowledge_unknown_previous: unknown,
    });
    if (alive.current !== token) return;
    apply(result);
    if (result.state === "authorized") await execute(result, token);
  }
  const query = () =>
    work(async (token) => {
      if (!pending) return;
      const result = await api<AIRun>(
        pending.id
          ? "/assistance/runs/" + pending.id
          : "/assistance/operations/" + pending.key,
      );
      if (alive.current === token) apply(result);
    });
  const prepare = (body: object, send = false, onPrepared?: (row: AIRun) => void, onStarting?: (key: string) => void, onRejected?: () => void) =>
    work(async (token) => {
      const key = crypto.randomUUID();
      const previous = run;
      const previousPending = pending;
      save({ key });
      setRun(null);
      onStarting?.(key);
      let result: AIRun;
      try {
        result = await api<AIRun>("/assistance/plans", { request_key: key, ...body });
      } catch (e) {
        // Only explicit validation rejections before a plan exists release the send lock.
        // Network/5xx/confirm/process failures retain the operation key for lookup.
        if (alive.current === token && e instanceof ApiError && [400, 413, 415, 422].includes(e.status)) {
          setRun(previous);
          setPending(previousPending);
          try {
            if (previousPending) sessionStorage.setItem(storage, JSON.stringify(previousPending));
            else sessionStorage.removeItem(storage);
          } catch { /* In-memory recovery remains usable. */ }
          setMessage(describe(e) + " 本次未创建请求，请修改后重新发送。");
          onRejected?.();
          return;
        }
        throw e;
      }
      if (alive.current !== token) return;
      setRun(result);
      save({ key, id: result.id });
      onPrepared?.(result);
      if (
        send &&
        !result.previous_unknown &&
        result.model === "deepseek-flash" &&
        result.max_http_requests === 1 &&
        Number(result.max_cost_cny) <= 0.05
      )
        await confirm(result, token);
    });
  const reset = () => {
    alive.current++;
    setRun(null);
    setPending(null);
    setMessage("");
    setBusy(false);
    try {
      sessionStorage.removeItem(storage);
    } catch {
      /* No provider action. */
    }
    setResetVersion((x) => x + 1);
  };
  const load = (id: string) =>
    work(async (token) => {
      const r = await api<AIRun>("/assistance/runs/" + id);
      if (alive.current === token) apply(r);
    });
  const restoreOperation = (key: string) =>
    work(async (token) => {
      save({ key });
      setRun(null);
      const r = await api<AIRun>("/assistance/operations/" + key);
      if (alive.current === token) apply(r);
    });
  return {
    run,
    pending,
    status,
    busy,
    message,
    prepare,
    query,
    reset,
    load,
    restoreOperation,
    work,
    accept: (unknown = false) => run && work((t) => confirm(run, t, unknown)),
    resume: () => run && work((t) => execute(run, t)),
    isCurrent: (token: number) => token === alive.current,
  };
}
