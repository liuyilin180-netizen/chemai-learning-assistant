import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError, describe } from "./api";
import { useAuth } from "./auth";

type Pending = { path: string; body: Record<string, unknown>; label: string };
type Ops = {
  run: <T>(
    path: string,
    body: object,
    label: string,
    quiet?: boolean,
  ) => Promise<T | null>;
  busy: boolean;
  pending: Pending | null;
  generation: number;
  reload: () => void;
  message: string;
  recover: () => void;
  retry: () => void;
};
const Context = createContext<Ops | null>(null);
export function useLearning() {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("Learning provider required");
  return ctx;
}
export function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}
export function localRead<T>(key: string): T | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}
export function localWrite(key: string, value: unknown) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Server save feedback remains authoritative if browser storage is unavailable. */
  }
}
export function LearningProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const alive = useAlive();
  const key = "chemai:learning:operation:" + user!.id;
  const [pending, setPending] = useState<Pending | null>(() => localRead(key));
  const pendingRef = useRef(pending),
    inFlight = useRef(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [generation, setGeneration] = useState(0);
  function remember(value: Pending | null) {
    pendingRef.current = value;
    setPending(value);
    localWrite(key, value);
  }
  function reload() {
    setGeneration((n) => n + 1);
  }
  async function send<T>(operation: Pending, quiet = false): Promise<T | null> {
    if (inFlight.current) return null;
    inFlight.current = true;
    setBusy(true);
    if (!quiet) setMessage("");
    try {
      const result = await api<T>(operation.path, operation.body);
      if (!alive.current) return null;
      remember(null);
      const needsConfirmation =
        typeof result === "object" &&
        result !== null &&
        "requires_confirmation" in result;
      setMessage(
        needsConfirmation
          ? "仍有未作答题目，尚未交卷，请核对后再次确认。"
          : quiet
            ? ""
            : "操作已确认成功",
      );
      return result;
    } catch (e) {
      if (alive.current) {
        setMessage(describe(e));
        if (e instanceof ApiError && e.status > 0 && e.status < 500)
          remember(null);
      }
      return null;
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const run: Ops["run"] = async <T,>(
    path: string,
    body: object,
    label: string,
    quiet = false,
  ) => {
    if (inFlight.current || pendingRef.current) return null;
    const op = {
      path,
      body: { ...body, request_key: crypto.randomUUID() },
      label,
    };
    remember(op);
    return send<T>(op, quiet);
  };
  async function recover() {
    const op = pendingRef.current;
    if (!op || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const data = await api<{
        kind: string;
        target_id: string;
        result: Record<string, unknown>;
      }>(
        "/learning/operations?request_key=" +
          encodeURIComponent(String(op.body.request_key)),
      );
      if (!alive.current) return;
      remember(null);
      setMessage("已核对原操作结果，没有重复执行");
      reload();
      if (data.kind === "submit")
        navigate(`/student/attempts/${String(data.result.id)}/result`);
      else if (data.kind === "draft" || data.kind === "start")
        navigate(
          `/student/tasks/${String(data.result.task_id)}?attempt=${String(data.result.id)}`,
        );
      else if (data.kind.startsWith("grad"))
        navigate(`/teacher/grading/${data.target_id}`);
    } catch (e) {
      if (alive.current)
        setMessage(describe(e) + "；继续保留待确认，可重试同一次操作。");
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function retry() {
    const op = pendingRef.current;
    if (!op) return;
    const result = await send(op);
    if (result) {
      reload();
    }
  }
  return (
    <Context.Provider
      value={{
        run,
        busy,
        pending,
        generation,
        reload,
        message,
        recover: () => void recover(),
        retry: () => void retry(),
      }}
    >
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {pending && !busy && (
        <section className="panel learning-recovery">
          <h2>{pending.label}：结果待确认</h2>
          <p>输入与同一次请求已保留。先核对原结果，确认前暂停新的写入。</p>
          <button onClick={() => void recover()}>核对原操作结果</button>
          <button onClick={() => void retry()}>重试同一次操作</button>
        </section>
      )}
      {children}
    </Context.Provider>
  );
}

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  onConfirm,
  onClose,
  disabled = false,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
    return () => {
      if (d.open && typeof d.close === "function") d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="learning-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <h2>{title}</h2>
      {children}
      <div className="learning-actions">
        <button onClick={onClose}>返回检查</button>
        <button className="primary" disabled={disabled} onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
export function Problem({ children }: { children: ReactNode }) {
  return (
    <p className="notice error" role="alert">
      {children}
    </p>
  );
}
