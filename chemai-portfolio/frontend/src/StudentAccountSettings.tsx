import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, describe } from "./api";
import { useAuth } from "./auth";
import { Modal } from "./roster-ui";
import { readWorkspaceDraft, writeWorkspaceDraft } from "./workspace-drafts";

export function StudentBindingCode() {
  const { user } = useAuth();
  const [code, setCode] = useState(() => user && readWorkspaceDraft<string>(user.id, "parent-code") === "728190" ? "728190" : "");
  const [message, setMessage] = useState(""), [manual, setManual] = useState(false), [busy, setBusy] = useState(false);
  const actor = useRef(user?.id); actor.current = user?.id;
  return <section className="panel student-binding-code"><h2>家长绑定码</h2><p>将六位绑定码提供给家长，用于关联家长账号。</p>{code ? <p className="binding-code-value" aria-label="当前绑定码">{code}</p> : <p>尚未生成绑定码</p>}<div className="local-actions"><button onClick={() => {
    if (!user) return;
    if (code) { setMessage("当前绑定码可直接复制。"); return; }
    try { writeWorkspaceDraft(user.id, "parent-code", "728190"); setCode("728190"); setMessage("绑定码已生成。"); }
    catch { setMessage("绑定码暂未保存，请重试；原绑定码已保留。"); }
  }}>{code ? "查看绑定码" : "生成绑定码"}</button><button disabled={!code || busy} onClick={async () => {
    const owner = user?.id; setBusy(true); setMessage("");
    try { if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable"); await navigator.clipboard.writeText(code); if (actor.current === owner) setMessage("绑定码已复制。"); }
    catch { if (actor.current === owner) { setMessage("未能自动复制，请手动复制绑定码。"); setManual(true); } }
    finally { if (actor.current === owner) setBusy(false); }
  }}>{busy ? "正在复制…" : "复制绑定码"}</button></div>{message && <p role="status">{message}</p>}
  {manual && <Modal title="手动复制绑定码" className="student-binding-modal" onClose={() => setManual(false)}><div className="binding-copy-content"><p>请选择下方六位码并复制。</p><input aria-label="可手动复制的绑定码" value={code} readOnly onFocus={e => e.currentTarget.select()}/></div></Modal>}</section>;
}

export function StudentLogout() {
  const { user, clear } = useAuth(), navigate = useNavigate();
  const actor = useRef(user?.id), mounted = useRef(true); actor.current = user?.id;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  return <section className="student-logout">{error && <p role="alert">退出结果尚未确认。{error} 请重试退出。</p>}<button className="logout-button" disabled={busy} onClick={async () => {
    const owner = user?.id; setBusy(true); setError("");
    try { await api("/auth/logout", {}); if (mounted.current && actor.current === owner) { clear(); navigate("/student/login", { replace: true }); } }
    catch (e) { if (mounted.current && actor.current === owner) setError(describe(e)); }
    finally { if (mounted.current && actor.current === owner) setBusy(false); }
  }}>{busy ? "正在退出…" : "退出登录"}</button></section>;
}
