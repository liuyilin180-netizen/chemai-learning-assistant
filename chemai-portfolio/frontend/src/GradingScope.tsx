import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "./auth";
import { useRosterData } from "./roster-api";
import { readWorkspaceDraft, writeWorkspaceDraft } from "./workspace-drafts";
import { saveWorkspaceFile, getWorkspaceFile } from "./workspace-files";
export type SavedPaper = { id: string; title: string; filename: string; fileKey: string; reference: string; criteria: string; version: number };
type State = { selected: string; papers: SavedPaper[] };
type Task = { id: string; snapshot: { title: string; items?: { content: { answer: string; analysis: string; title: string }; score: number | null }[] } };
type Scope = { state: State; taskId: string; paper: SavedPaper | undefined; tasks: Task[]; choose: (id: string) => void; save: (paper: SavedPaper) => void; owner: string };
const Context = createContext<Scope | null>(null);
export const useGradingScope = () => useContext(Context);
export function GradingScopeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  const [state, setState] = useState<State>(() => { const saved = readWorkspaceDraft<State>(user!.id, "grading-scope"); return saved && Array.isArray(saved.papers) ? saved : { selected: "", papers: [] }; });
  const tasks = useRosterData<{ items: Task[] }>("/teacher/publications");
  useEffect(() => { try { writeWorkspaceDraft(user!.id, "grading-scope", state); } catch { /* Explicit saves report failure in their form. */ } }, [user?.id, state]);
  return <Context.Provider value={{ state, owner: user!.id, tasks: tasks.data?.items || [], paper: state.papers.find(p => p.id === state.selected), taskId: state.selected.startsWith("local-paper:") ? "" : state.selected, choose: selected => { setState(s => ({ ...s, selected })); const fileId = location.pathname.match(/\/grading\/upload\/([^/]+)$/)?.[1]; if (fileId) try { writeWorkspaceDraft(user!.id, "file-task:" + fileId, { selected, taskId: selected.startsWith("local-paper:") ? "" : selected }); } catch { /* Active context remains usable. */ } }, save: paper => { const next = { selected: paper.id, papers: [...state.papers.filter(p => p.id !== paper.id), paper] }; writeWorkspaceDraft(user!.id, "grading-scope", next); const fileId = location.pathname.match(/\/grading\/upload\/([^/]+)$/)?.[1]; if (fileId) writeWorkspaceDraft(user!.id, "file-task:" + fileId, { selected: paper.id, taskId: "" }); setState(next); } }}>{children}</Context.Provider>;
}
export function GradingSetup() {
  const scope = useGradingScope()!;
  const location = useLocation(), navigate = useNavigate();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false), [title, setTitle] = useState(""), [reference, setReference] = useState(""), [criteria, setCriteria] = useState(""), [file, setFile] = useState<File | null>(null), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const task = scope.tasks.find(t => t.id === scope.taskId);
  return <section className="panel grading-setup"><h2>当前试卷与评分依据</h2><label>选择试卷<select aria-label="当前判卷试卷" value={scope.state.selected} onChange={e => { scope.choose(e.target.value); if (!/\/grading\/(upload|online|pending)(\/|$)/.test(location.pathname)) navigate("/teacher/grading/online"); setEditing(false); setNotice(""); }}><option value="">请选择已发布任务或已保存试卷</option>{scope.tasks.map(t => <option key={t.id} value={t.id}>{t.snapshot.title}</option>)}{scope.state.papers.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label><div className="local-actions"><button onClick={() => { setEditingId(null); setTitle(""); setReference(""); setCriteria(""); setFile(null); setEditing(true); setNotice(""); }}>新建试卷与手动参考</button>{scope.paper && <button onClick={() => { setEditingId(scope.paper!.id); setTitle(scope.paper!.title); setReference(scope.paper!.reference); setCriteria(scope.paper!.criteria); setEditing(true); setFile(null); }}>编辑当前试卷参考</button>}</div>
    {task && <details><summary>查看关联任务的标准答案与采分依据</summary>{task.snapshot.items?.map((q, i) => <article key={i}><b>第{i + 1}题 · {q.content.title}</b><p>参考答案：{q.content.answer || "未提供"}</p><p>采分依据：{q.content.analysis || "未提供"} · 满分{q.score ?? "未设置"}</p></article>)}</details>}
    {scope.paper && !editing && <><p>{scope.paper.title} · {scope.paper.filename} · v{scope.paper.version}</p><button onClick={async () => { try { const blob = await getWorkspaceFile(scope.owner, scope.paper!.fileKey); if (!blob) throw new Error(); const url = URL.createObjectURL(blob); window.open(url, "_blank", "noopener"); setTimeout(() => URL.revokeObjectURL(url), 60000); } catch { setNotice("试卷原文件无法读取，请重新选择并保存。"); } }}>查看试卷原文件</button><details><summary>标准答案与采分准则</summary><p className="pre-wrap">{scope.paper.reference || "标准答案待补充"}</p><p className="pre-wrap">{scope.paper.criteria || "采分准则待补充"}</p></details></>}
    {editing && <form onSubmit={async e => { e.preventDefault(); if (!title.trim()) { setNotice("请填写试卷名称。"); return; } const existing = scope.state.papers.find(p => p.id === editingId); if (!file && !existing) { setNotice("请选择试卷文件后保存。"); return; } if (file && (!/\.(png|jpe?g|pdf)$/i.test(file.name) || (!file.size || file.size > 5 * 1024 * 1024))) { setNotice("请选择5MiB内的PNG、JPEG或PDF试卷。"); return; } setBusy(true); try { const id = existing?.id || "local-paper:" + crypto.randomUUID(), fileKey = existing?.fileKey || id; if (file) await saveWorkspaceFile(scope.owner, fileKey, file); scope.save({ id, title: title.trim(), reference, criteria, filename: file?.name || existing!.filename, fileKey, version: (existing?.version || 0) + 1 }); setEditing(false); setNotice("试卷与评分依据已保存。"); } catch { setNotice("保存失败，内容已保留，请重试。"); } finally { setBusy(false); } }}><label>试卷名称<input aria-label="新试卷名称" maxLength={120} value={title} onChange={e => setTitle(e.target.value)}/></label><label>试卷文件<input aria-label="试卷原文件" type="file" accept=".png,.jpg,.jpeg,.pdf" onChange={e => setFile(e.target.files?.[0] || null)}/></label><label>标准答案<textarea aria-label="手动标准答案" rows={4} value={reference} onChange={e => setReference(e.target.value)}/></label><label>采分准则<textarea aria-label="手动采分准则" rows={3} value={criteria} onChange={e => setCriteria(e.target.value)}/></label><div className="local-actions"><button className="primary" disabled={busy}>保存试卷</button><button type="button" disabled={busy} onClick={() => setEditing(false)}>取消编辑</button></div></form>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
