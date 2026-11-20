import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "./auth";
import { useParentFamily } from "./ParentFamily";
import { messageStoreKey, parentMessagesFor, type ParentMessage } from "./parent-message-data";

type ReadRecord = { version: 1; owner: string; childId: string; read: string[]; operations: Record<string, string> };
type Operation = { owner: string; childId: string; messageId: string; id: string };
type Ack = { phase: "failed" | "unknown"; text: string; operation?: Operation };
type State = { scope: string; record: ReadRecord | null; acks: Record<string, Ack>; error: string };
type Messages = { items: ParentMessage[]; read: string[]; unread: number | null; loading: boolean; error: string; acks: Record<string, Ack>; retry: () => void; mark: (id: string) => void; check: (id: string) => void };
const Context = createContext<Messages | null>(null);
export const useParentMessages = () => useContext(Context);
function readRecord(owner: string, childId: string): ReadRecord {
  const raw = sessionStorage.getItem(messageStoreKey(owner, childId));
  if (raw !== null) {
    const value = JSON.parse(raw);
    if (!value || value.version !== 1 || value.owner !== owner || value.childId !== childId || !Array.isArray(value.read) || value.read.some((id: unknown) => typeof id !== "string") || !value.operations || typeof value.operations !== "object" || Array.isArray(value.operations) || Object.values(value.operations).some(id => typeof id !== "string")) throw new Error("Invalid message state");
    return value;
  }
  let read = childId === "local:小禾" ? ["notice"] : [];
  if (childId === "local:小禾") {
    const old = JSON.parse(sessionStorage.getItem(`chemai:demo:${owner}`) || "null");
    if (old !== null && (typeof old !== "object" || Array.isArray(old) || (old.read !== undefined && !Array.isArray(old.read)))) throw new Error("Unreadable previous history");
    if (Array.isArray(old?.read)) read = old.read.filter((id: unknown): id is string => typeof id === "string");
  }
  return { version: 1, owner, childId, read, operations: {} };
}
function pendingKey(owner: string, childId: string, messageId: string) { return `${messageStoreKey(owner, childId)}:pending:${messageId}`; }
function readOperation(owner: string, childId: string, messageId: string): Operation | null {
  const value = JSON.parse(sessionStorage.getItem(pendingKey(owner, childId, messageId)) || "null");
  if (value === null) return null;
  if (!value || value.owner !== owner || value.childId !== childId || value.messageId !== messageId || typeof value.id !== "string") throw new Error("Invalid read operation");
  return value;
}
export function ParentMessagesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth(), family = useParentFamily();
  const owner = user?.id || "", childId = family?.phase === "ready" ? family.child?.id || "" : "";
  const scope = `${owner}|${childId}`, currentScope = useRef(scope); currentScope.current = scope;
  const [state, setState] = useState<State>({ scope: "", record: null, acks: {}, error: "" });
  const load = useCallback(() => {
    if (!childId) { setState({ scope, record: null, acks: {}, error: "" }); return; }
    try {
      const record = readRecord(owner, childId), acks: Record<string, Ack> = {};
      for (const message of parentMessagesFor(childId)) {
        const operation = readOperation(owner, childId, message.id);
        if (operation) acks[message.id] = { phase: "unknown", text: "已读保存结果待确认，请先检查原记录。", operation };
      }
      setState({ scope, record, acks, error: "" });
    } catch { setState(previous => ({ scope, record: previous.scope === scope ? previous.record : null, acks: {}, error: "阅读记录暂时无法读取，原记录仍保留。请重试读取。" })); }
  }, [owner, childId, scope]);
  useEffect(() => { load(); }, [load]);
  const items = childId ? parentMessagesFor(childId) : [];
  const active = state.scope === scope ? state : null;
  const update = (fn: (previous: State) => State) => { if (currentScope.current === scope) setState(previous => previous.scope === scope ? fn(previous) : previous); };
  const mark = (id: string) => {
    if (!childId || !active || active.error || !items.some(m => m.id === id) || currentScope.current !== scope) return;
    if (active.acks[id]?.phase === "unknown") return;
    let previous: ReadRecord;
    try {
      previous = readRecord(owner, childId);
      const outstanding = readOperation(owner, childId, id);
      if (outstanding) { update(s => ({ ...s, acks: { ...s.acks, [id]: { phase: "unknown", text: "已读保存结果待确认，请先检查原记录。", operation: outstanding } } })); return; }
    } catch { update(s => ({ ...s, error: "阅读记录暂时无法读取，原记录仍保留。请重试读取。" })); return; }
    if (previous.read.includes(id)) { update(s => ({ ...s, record: previous })); return; }
    const operation: Operation = { owner, childId, messageId: id, id: crypto.randomUUID() };
    let started = false;
    try {
      sessionStorage.setItem(pendingKey(owner, childId, id), JSON.stringify(operation)); started = true;
      const next: ReadRecord = { ...previous, read: [...new Set([...previous.read, id])], operations: { ...previous.operations, [operation.id]: id } };
      sessionStorage.setItem(messageStoreKey(owner, childId), JSON.stringify(next));
      sessionStorage.removeItem(pendingKey(owner, childId, id));
      update(s => { const acks = { ...s.acks }; delete acks[id]; return { ...s, record: next, acks, error: "" }; });
    } catch {
      if (!started) { try { started = readOperation(owner, childId, id)?.id === operation.id; } catch { started = true; } }
      update(s => ({ ...s, acks: { ...s.acks, [id]: started ? { phase: "unknown", text: "已读保存结果暂未确认，消息仍可查看，请先检查原结果。", operation } : { phase: "failed", text: "已读状态未能保存，仍保留未读。恢复后可重试。" } } }));
    }
  };
  const check = (id: string) => {
    if (!childId || !active || !items.some(m => m.id === id) || currentScope.current !== scope) return;
    try {
      const operation = active.acks[id]?.operation || readOperation(owner, childId, id);
      const record = readRecord(owner, childId);
      if (operation && (record.operations[operation.id] === id || record.read.includes(id))) {
        sessionStorage.removeItem(pendingKey(owner, childId, id));
        update(s => { const acks = { ...s.acks }; delete acks[id]; return { ...s, record, acks, error: "" }; });
      } else {
        sessionStorage.removeItem(pendingKey(owner, childId, id));
        update(s => ({ ...s, record, acks: { ...s.acks, [id]: { phase: "failed", text: "未找到已保存的阅读记录，仍保留未读，可以重试保存。" } } }));
      }
    } catch { update(s => ({ ...s, acks: { ...s.acks, [id]: { ...s.acks[id], phase: "unknown", text: "暂时无法核对已读结果，请稍后再次检查。" } } })); }
  };
  const read = active?.record?.read.filter(id => active.acks[id]?.phase !== "unknown") || [];
  const loading = !!childId && !active;
  return <Context.Provider value={{ items, read, unread: !childId ? 0 : loading || active?.error ? null : items.filter(m => !read.includes(m.id)).length, loading, error: active?.error || "", acks: active?.acks || {}, retry: load, mark, check }}>{children}</Context.Provider>;
}
