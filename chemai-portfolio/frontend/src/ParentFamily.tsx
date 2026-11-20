import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError, describe, type Person } from "./api";
import { useAuth } from "./auth";
import { childName, personName } from "./presentation";
import type { ReportContext } from "./parent-report-data";

export type FamilyChild = { id: string; name: string; localId?: string };
type Phase = "loading" | "ready" | "error" | "invalid";
type Family = { child: FamilyChild | null; children: FamilyChild[]; phase: Phase; error: string; select: (id: string) => void; retry: () => void; bindLocal: (id: string) => boolean; unbindLocal: () => boolean; reportContext: ReportContext | null; registerReport: (report: ReportContext) => () => void };
const Context = createContext<Family | null>(null);
export const useParentFamily = () => useContext(Context);
function localFamily(key: string) {
    const data = JSON.parse(sessionStorage.getItem(key) || "{}");
    if (!data || typeof data !== "object" || Array.isArray(data) || (data.children !== undefined && !Array.isArray(data.children))) throw new Error("Unreadable family information");
    const valid = (id: unknown): id is string => typeof id === "string" && ["小禾", "小青"].includes(id);
    const children = [...new Set<string>(Array.isArray(data.children) ? data.children.filter(valid) : valid(data.child) ? [data.child] : [])];
    return { children, child: children.includes(data.child) ? data.child as string : null };
}
function savedSelection(key: string) {
  return sessionStorage.getItem(key) || "";
}
export function ParentFamilyProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const owner = user?.id || "";
  const localKey = `chemai:demo:${owner}`, selectionKey = `chemai:parent-family:${owner}`;
  const [restored] = useState(() => {
    try { return { local: localFamily(localKey), selected: savedSelection(selectionKey), error: "" }; }
    catch { return { local: { children: [] as string[], child: null as string | null }, selected: "", error: "孩子关联信息暂时无法读取，原记录仍保留。" }; }
  });
  const [local, setLocal] = useState(restored.local);
  const [selected, setSelected] = useState(restored.selected);
  const [localError, setLocalError] = useState(restored.error);
  const [list, setList] = useState<{ phase: Phase; items: Person[]; error: string }>({ phase: "loading", items: [], error: "" });
  const [revision, setRevision] = useState(0);
  const [summary, setSummary] = useState<{ key: string; phase: Phase; name?: string; error: string }>({ key: "", phase: "loading", error: "" });
  const [storageError, setStorageError] = useState("");
  const [reportContext, setReportContext] = useState<ReportContext | null>(null);
  const registerReport = useCallback((report: ReportContext) => {
    setReportContext(report);
    return () => setReportContext(current => current === report ? null : current);
  }, []);
  const previousLocal = useRef(local.child);
  const persist = useCallback((id: string) => {
    try { sessionStorage.setItem(selectionKey, id); setStorageError(""); }
    catch { setStorageError("当前孩子未能保存，刷新后请重新选择。"); }
    setSelected(id);
  }, [selectionKey]);
  useEffect(() => {
    const sync = () => {
      try {
      const next = localFamily(localKey);
      if (next.child !== previousLocal.current) {
        if (next.child) persist(`local:${next.child}`);
        else if (selected.startsWith("local:")) persist("");
        previousLocal.current = next.child;
      }
      setLocal(next);
      setLocalError("");
      } catch { setLocalError("孩子关联信息暂时无法读取，原记录仍保留。"); }
    };
    window.addEventListener("chemai:demo-change", sync);
    return () => window.removeEventListener("chemai:demo-change", sync);
  }, [localKey, persist, selected]);
  const retry = useCallback(() => {
    try { const next = localFamily(localKey), selection = savedSelection(selectionKey); setLocal(next); previousLocal.current = next.child; setSelected(selection); setLocalError(""); }
    catch { setLocalError("孩子关联信息暂时无法读取，原记录仍保留。"); }
    setList({ phase: "loading", items: [], error: "" }); setRevision(n => n + 1);
  }, [localKey, selectionKey]);
  useEffect(() => { window.addEventListener("focus", retry); return () => window.removeEventListener("focus", retry); }, [retry]);
  useEffect(() => {
    const controller = new AbortController();
    api<{ items: Person[] }>("/parent/children", undefined, controller.signal).then(data => {
      if (!Array.isArray(data.items) || data.items.some(p => typeof p.id !== "string" || typeof p.display_name !== "string")) throw new Error("孩子信息无法确认，请重新读取。");
      if (!controller.signal.aborted) setList({ phase: "ready", items: data.items, error: "" });
    }).catch(e => {
      if (!controller.signal.aborted) setList({ phase: e instanceof ApiError && [403, 404].includes(e.status) ? "invalid" : "error", items: [], error: describe(e) });
    });
    return () => controller.abort();
  }, [owner, revision]);
  const available: FamilyChild[] = [...list.items.map(p => ({ id: `account:${p.id}`, name: personName(p.display_name) })), ...local.children.map(id => ({ id: `local:${id}`, name: childName(id), localId: id }))];
  const lostAccount = selected.startsWith("account:") && !available.some(c => c.id === selected);
  const candidate = available.find(c => c.id === selected) || (lostAccount ? null : available.find(c => c.localId === local.child) || available[0] || null);
  const account = candidate && !candidate.localId ? candidate.id.slice(8) : null;
  const summaryKey = `${owner}:${revision}:${account || ""}`;
  useEffect(() => {
    if (!account || list.phase !== "ready") return;
    const controller = new AbortController();
    api<Person>(`/parent/children/${encodeURIComponent(account)}/summary`, undefined, controller.signal).then(data => {
      if (data.id !== account) throw new Error("孩子信息不匹配，请重新读取。");
      if (!controller.signal.aborted) setSummary({ key: summaryKey, phase: "ready", name: personName(data.display_name), error: "" });
    }).catch(e => {
      if (!controller.signal.aborted) setSummary({ key: summaryKey, phase: e instanceof ApiError && [403, 404].includes(e.status) ? "invalid" : "error", error: describe(e) });
    });
    return () => controller.abort();
  }, [account, summaryKey, list.phase]);
  let phase = list.phase, error = list.error;
  if (phase === "ready" && lostAccount) { phase = "invalid"; error = "当前孩子的关联已失效。"; }
  if (phase === "ready" && account) { phase = summary.key === summaryKey ? summary.phase : "loading"; error = summary.key === summaryKey ? summary.error : ""; }
  if (list.phase === "ready" && localError) { phase = "error"; error = localError; }
  useEffect(() => {
    if (!selected && candidate && phase === "ready") persist(candidate.id);
  }, [selected, candidate?.id, phase, persist]);
  const select = (id: string) => {
    const next = available.find(c => c.id === id);
    if (!next) return;
    setSummary({ key: "", phase: "loading", error: "" });
    let saved = true;
    if (next.localId) {
      try {
        const data = JSON.parse(sessionStorage.getItem(localKey) || "{}");
        sessionStorage.setItem(localKey, JSON.stringify({ ...data, child: next.localId }));
        previousLocal.current = next.localId;
        setLocal(localFamily(localKey));
        window.dispatchEvent(new Event("chemai:demo-change"));
      } catch { saved = false; }
    }
    persist(id);
    if (!saved) setStorageError("当前孩子未能保存，刷新后请重新选择。");
  };
  const child = phase === "ready" && candidate ? { ...candidate, name: account ? summary.name || candidate.name : candidate.name } : null;
  const updateBinding = (id: string | null) => {
    if (id && !["小禾", "小青"].includes(id)) return false;
    if (!id && !child?.localId) return false;
    try {
      const data = JSON.parse(sessionStorage.getItem(localKey) || "{}");
      const current = localFamily(localKey);
      const ids = id ? [...new Set([...current.children, id])] : current.children.filter(c => c !== child!.localId);
      const active = id || ids[0] || null;
      sessionStorage.setItem(localKey, JSON.stringify({ ...data, children: ids, child: active }));
      previousLocal.current = active;
      setLocal({ children: ids, child: active });
      persist(active ? `local:${active}` : "");
      window.dispatchEvent(new Event("chemai:demo-change"));
      return true;
    } catch { setStorageError("关联信息未能保存，请重试。"); return false; }
  };
  const choices = list.phase === "ready" ? available.filter(c => !(phase === "invalid" && c.id === candidate?.id)) : [];
  return <Context.Provider value={{ child, children: choices, phase, error, select, retry, bindLocal: id => updateBinding(id), unbindLocal: () => updateBinding(null), reportContext: child && reportContext?.childId === child.id ? reportContext : null, registerReport }}>
    {storageError && <p role="alert">{storageError}</p>}{children}
  </Context.Provider>;
}
