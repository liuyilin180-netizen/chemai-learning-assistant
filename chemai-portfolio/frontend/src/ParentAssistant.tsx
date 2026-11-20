import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useLocation } from "react-router-dom";
import { useAuth } from "./auth";
import { useParentFamily } from "./ParentFamily";
import { ParentSupport } from "./ParentSupport";
import type { ReportContext } from "./parent-report-data";

export function ParentAssistant() {
  const family = useParentFamily(), { user } = useAuth(), location = useLocation();
  const [open, setOpen] = useState(false);
  const [prefill, setPrefill] = useState<{ id: string; context: ReportContext } | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const allowed = family?.phase === "ready" && !!family.child;
  const childId = family?.child?.id;
  useEffect(() => { setOpen(false); setPrefill(null); }, [childId, allowed, location.pathname]);
  const reportContext = family?.reportContext || null;
  useEffect(() => {
    const interpret = (event: Event) => {
      const request = (event as CustomEvent<ReportContext>).detail;
      if (!allowed || !reportContext || request?.scope !== reportContext.scope || request.owner !== user?.id || request.childId !== childId) return;
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPrefill({ id: crypto.randomUUID(), context: reportContext }); setOpen(true);
    };
    window.addEventListener("chemai:parent-report-ai", interpret);
    return () => window.removeEventListener("chemai:parent-report-ai", interpret);
  }, [allowed, reportContext, user?.id, childId]);
  useEffect(() => {
    if (!open || !allowed) return;
    const element = dialog.current;
    element?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      element?.close();
      document.body.style.overflow = overflow;
      (returnFocus.current?.isConnected ? returnFocus.current : trigger.current)?.focus({ preventScroll: true });
    };
  }, [open, allowed]);
  if (!allowed) return null;
  return <>
    <button ref={trigger} className="parent-ai-entry" onClick={e => { returnFocus.current = e.currentTarget; setOpen(true); }}>问问AI助手</button>
    {open && <dialog ref={dialog} className="parent-ai-modal" aria-label="家长AI助手" onCancel={e => { e.preventDefault(); setOpen(false); }} onClick={e => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="parent-ai-modal-inner"><header className="parent-ai-modal-header"><div><h2>家长AI助手</h2><p>当前孩子：{family.child!.name}</p>{reportContext && <p className="parent-ai-period">当前报告：{reportContext.label}</p>}</div><button aria-label="关闭家长AI助手" onClick={() => { setPrefill(null); setOpen(false); }}><X size={20}/></button></header>
        <ParentSupport key={`${user!.id}:${childId}`} storageKey={`chemai:parent-chat:${user!.id}:${childId}`} owner={user!.id} childId={childId!} reportContext={reportContext} prefill={prefill} onPrefillHandled={() => setPrefill(null)}/>
      </div>
    </dialog>}
  </>;
}
