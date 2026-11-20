import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError, describe } from "./api";
import { useAuth } from "./auth";
import { useRosterData } from "./roster-api";
import { FileDropZone } from "./FileDropZone";
import { readWorkspaceDraft, writeWorkspaceDraft } from "./workspace-drafts";
import { getWorkspaceFile, saveWorkspaceFile, removeWorkspaceFile } from "./workspace-files";
import { useGradingScope } from "./GradingScope";
import { PaperGradingRecords } from "./PaperGradingRecords";
import { materialState, materialReason } from "./material-status";
import { batchProgress, type BatchMaterial, type BatchGrade } from "./batch-progress";
type Item = { batchId?: string; selection?: { selected: string; taskId: string }; id: string; filename: string; size: number; key: string; state: "selected" | "uploading" | "saved" | "failed" | "unknown"; fileId?: string; jobId?: string; message: string };
type Saved = { file_id: string; job_id?: string };
const labels = { selected: "尚未上传", uploading: "正在保存与本地提取", saved: "待校正与匹配", failed: "保存未完成", unknown: "结果未确认" };
export function BatchAnswerUpload() {
  const { user } = useAuth(); const owner = user!.id, scope = useGradingScope(), navigate = useNavigate();
  const unknownUpload = useRef(false);
  const [batch, setBatch] = useState(() => { const old = readWorkspaceDraft<{ id: string; created: string }>(owner, "answer-batch-info"); return old?.id && old.created ? old : { id: crypto.randomUUID(), created: new Date().toISOString() }; });
  const [rows, setRows] = useState<Item[]>(() => (readWorkspaceDraft<Item[]>(owner, "answer-batch") || []).map(r => ({ ...r, batchId: r.batchId || batch.id, state: r.state === "uploading" ? "unknown" : r.state })));
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(""), [version, setVersion] = useState(0);
  const files = useRosterData<{ items: BatchMaterial[] }>("/teacher/materials", version);
  const grades = useRosterData<{ items: BatchGrade[] }>("/teacher/grading", version);
  const currentRows = rows.filter(r => r.batchId === batch.id);
  const progress = batchProgress(currentRows, files.data?.items || [], grades.data?.items || []);
  useEffect(() => { try { writeWorkspaceDraft(owner, "answer-batch-info", batch); } catch { setNotice("批次编号暂未保存，请保留当前页面。"); } }, [owner, batch]);
  useEffect(() => { try { writeWorkspaceDraft(owner, "answer-batch", rows); } catch { setNotice("文件列表暂未保存，请保留当前页面。"); } }, [owner, rows]);
  const rowReason = (row: Item) => { const file = files.data?.items.find(f => f.id === row.fileId); return row.message || (file ? materialReason(file) : ""); };
  const rowLabel = (row: Item) => { const file = files.data?.items.find(f => f.id === row.fileId); return row.state === "saved" ? file ? materialState(file.state) : "原文件已保存，处理状态待核对" : labels[row.state]; };
  const update = (id: string, patch: Partial<Item>) => setRows(rs => rs.map(r => r.id === id ? { ...r, ...patch } : r));
  const choose = async (selected: File[]) => {
    if (rows.filter(r => r.state !== "saved").length + selected.length > 10) { setNotice("待提交列表最多10份，请先处理已有文件。"); return; }
    setBusy(true); setNotice("");
    try { const nextBatch = currentRows.length && currentRows.every(r => r.state === "saved") ? { id: crypto.randomUUID(), created: new Date().toISOString() } : batch; const added: Item[] = []; for (const file of selected) { const id = crypto.randomUUID(); await saveWorkspaceFile(owner, "answer:" + id, file); added.push({ id, batchId: nextBatch.id, filename: file.name, size: file.size, key: crypto.randomUUID(), state: "selected", message: "" }); } setBatch(nextBatch); setRows(rs => [...rs, ...added]); }
    catch { setNotice("文件保存到本机失败，请重新选择或换较小文件。"); } finally { setBusy(false); }
  };
  const finish = async (row: Item, result: Saved) => {
    let message = "";
    if (result.job_id) try { await api(`/teacher/material-jobs/${result.job_id}/process`, {}); } catch { message = "文件已保存，本地提取结果待核对。"; }
    try { writeWorkspaceDraft(owner, "file-task:" + result.file_id, row.selection || { selected: scope?.state.selected || "", taskId: scope?.taskId || "" }); } catch { message = "文件已保存，试卷选择暂未保留，请进入详情核对。"; }
    update(row.id, { state: "saved", fileId: result.file_id, jobId: result.job_id, message }); setVersion(v => v + 1);
  };
  const upload = async (original: Item): Promise<Saved | null> => {
    const row = { ...original, selection: original.selection || { selected: scope?.state.selected || "", taskId: scope?.taskId || "" } };
    unknownUpload.current = false;
    update(row.id, { state: "uploading", message: "", selection: row.selection });
    try {
      const file = await getWorkspaceFile(owner, "answer:" + row.id); if (!file) throw new Error("原文件无法读取，请移除后重新选择。");
      const base64 = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1] || ""); reader.onerror = () => reject(new Error("文件读取失败。")); reader.readAsDataURL(file); });
      const result = await api<Saved>("/teacher/materials", { request_key: row.key, filename: row.filename, purpose: "answer_sheet", data_base64: base64 }); await finish(row, result); return result;
    } catch (e) { unknownUpload.current = e instanceof ApiError && e.status === 0; update(row.id, { state: e instanceof ApiError && e.status === 0 ? "unknown" : "failed", message: describe(e) }); return null; }
  };
  const uploadBatch = async () => {
    const pending = rows.filter(r => r.state === "selected" || r.state === "failed"); setBusy(true); setNotice(""); let single: Saved | null = null;
    try { for (const row of pending) { const result = await upload(row); if (result) single = result; else if (unknownUpload.current) break; } if (pending.length === 1 && rows.length === 1 && single) navigate("/teacher/grading/upload/" + single.file_id); } finally { setBusy(false); }
  };
  return <section className="materials batch-upload"><section className="panel batch-overview" aria-label="当前批次进度"><h2>批次处理总览</h2><p>批次编号：B-{batch.id.slice(0, 8).toUpperCase()} · 共{progress.files}份</p><label>已完成阶段 {progress.completed} / {progress.total}<progress aria-label="批次总进度" max={Math.max(1, progress.total)} value={progress.completed}/></label>{(files.error || grades.error) && <p role="alert">部分阶段资料未能读取，进度仅显示已有记录。<button onClick={()=>setVersion(v=>v+1)}>重新读取批次状态</button></p>}</section><section className="panel"><h2>答题卡采集与批次列表</h2><p>选择后先预览，点击上传再逐项保存与本地提取。云识别需在每份答题卡中核对范围。</p><FileDropZone disabled={busy} multiple onSelect={f => void choose([f])} onSelectMany={fs => void choose(fs)}/>{notice && <p role="status">{notice}</p>}
    <div className="batch-file-list">{currentRows.map(row => <article key={row.id}><BatchPreview owner={owner} id={row.id}/><div><p>{row.filename} · {rowLabel(row)}</p><small>{(row.size / 1024).toFixed(1)} KiB</small>{rowReason(row) && <p role="status">{rowReason(row)}</p>}</div><div className="local-actions">{row.fileId ? <Link className="button" to={`/teacher/grading/upload/${row.fileId}`}>继续校正与匹配</Link> : row.state === "unknown" ? <button disabled={busy} onClick={async () => { setBusy(true); try { const result = await api<Saved>("/teacher/materials/operations/" + row.key); await finish(row, result); } catch (e) { update(row.id, { message: describe(e) + " 原请求未确认，文件和请求标识已保留。" }); } finally { setBusy(false); } }}>查询该文件原结果</button> : <button disabled={busy || row.state === "uploading"} onClick={() => { void removeWorkspaceFile(owner, "answer:" + row.id).catch(() => {}); setRows(rs => rs.filter(r => r.id !== row.id)); }}>移除文件</button>}{row.state === "failed" && <button disabled={busy} onClick={async () => { setBusy(true); try { await upload(row); } finally { setBusy(false); } }}>重试此文件</button>}</div></article>)}</div>
    <div className="local-actions"><button className="primary" disabled={busy || !rows.some(r => r.state === "selected" || r.state === "failed")} onClick={() => void uploadBatch()}>{busy ? "正在处理文件…" : rows.filter(r => r.state !== "saved").length > 1 ? "上传待提交答题卡" : "上传答题卡"}</button><button disabled={busy || !rows.some(r => r.state === "selected" || r.state === "failed")} onClick={() => { for (const row of rows.filter(r => ["selected", "failed"].includes(r.state))) void removeWorkspaceFile(owner, "answer:" + row.id).catch(() => {}); setRows(rs => rs.filter(r => !["selected", "failed"].includes(r.state))); }}>清空未提交文件</button></div></section>
    <section className="panel"><h2>已保存答题卡</h2>{files.loading ? <p role="status">正在读取答题卡…</p> : files.error ? <><p role="alert">{files.error}</p><button onClick={() => setVersion(v => v + 1)}>重新读取答题卡</button></> : <>{files.data?.items.filter(f => f.purpose === "answer_sheet" && !currentRows.some(r => r.fileId === f.id)).map(f => <Link className="paper-answer" key={f.id} to={`/teacher/grading/upload/${f.id}`}><b>{f.name} · {materialState(f.state)}</b>{materialReason(f) && <p>{materialReason(f)}</p>}继续核对 →</Link>)}{!files.data?.items.some(f => f.purpose === "answer_sheet") && <p>暂无已保存答题卡。</p>}</>}</section><PaperGradingRecords version={version}/>
  </section>;
}

function BatchPreview({ owner, id }: { owner: string; id: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => { let active = true, objectUrl = ""; void getWorkspaceFile(owner, "answer:" + id).then(file => { if (file?.type.startsWith("image/") && active) { objectUrl = URL.createObjectURL(file); setUrl(objectUrl); } }).catch(() => {}); return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); }; }, [owner, id]);
  return url ? <a href={url} target="_blank" rel="noreferrer"><img className="batch-thumb" src={url} alt="所选答题卡预览"/></a> : null;
}
