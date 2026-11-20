import { useEffect, useState } from "react";
import { useGradingScope } from "./GradingScope";
import { readWorkspaceDraft, writeWorkspaceDraft } from "./workspace-drafts";
type Row = { answer: string; blank: boolean; maximum: string; score: string; reason: string };
type Record = { rows: Row[]; version: number; sourceVersion: number; paperVersion: number; at: string };
type State = { rows: Row[]; saved?: Record; history: Record[] };
const blank = (): Row => ({ answer: "", blank: false, maximum: "", score: "", reason: "" });
export function ManualPaperReview({ fileId, sourceVersion, sourceText }: { fileId: string; sourceVersion: number; sourceText: string }) {
  const scope = useGradingScope()!, paper = scope.paper!;
  const slot = `manual-grading:${fileId}:${paper.id}`;
  const [state, setState] = useState<State>(() => readWorkspaceDraft<State>(scope.owner, slot) || { rows: [blank()], history: [] });
  const [preview, setPreview] = useState(false), [accepted, setAccepted] = useState(false), [notice, setNotice] = useState("");
  useEffect(() => { try { writeWorkspaceDraft(scope.owner, slot, state); } catch { setNotice("草稿暂未保存，请保留当前页面。"); } }, [scope.owner, slot, state]);
  const edit = (index: number, field: keyof Row, value: string | boolean) => { setPreview(false); setAccepted(false); setState(s => ({ ...s, rows: s.rows.map((r, i) => i === index ? { ...r, [field]: value } : r) })); };
  const valid = () => {
    if (!paper.reference.trim() || !paper.criteria.trim()) return "请先补齐当前试卷的标准答案与采分准则。";
    if (!sourceText.trim()) return "请先核对并保存答题卡校正文字。";
    for (const [i, row] of state.rows.entries()) {
      if (!row.answer.trim() && !row.blank) return `请填写第${i + 1}题作答或明确标记留空。`;
      if (!row.maximum || !Number.isFinite(+row.maximum) || +row.maximum <= 0 || !row.score || !Number.isFinite(+row.score) || +row.score < 0 || +row.score > +row.maximum) return `第${i + 1}题分值须在0至本题满分之间。`;
      if (!row.reason.trim()) return `请填写第${i + 1}题的判定依据。`;
    }
    return "";
  };
  return <section className="card manual-paper-review"><h2>手动批改与结果核对</h2><p>当前试卷：{paper.title} · 未关联考试</p><details><summary>核对标准答案、采分准则与校正原文</summary><p className="pre-wrap">{paper.reference}</p><p className="pre-wrap">{paper.criteria}</p><p className="pre-wrap">{sourceText || "暂无已保存校正文字"}</p></details>
    {state.saved && <p>已保存v{state.saved.version} · {state.saved.at}{(state.saved.sourceVersion !== sourceVersion || state.saved.paperVersion !== paper.version) ? " · 原文或评分依据已更新，请重新核对" : ""}</p>}
    {state.rows.map((row, i) => <fieldset className="manual-review-row" key={i}><legend>第{i + 1}题</legend><label>学生作答<textarea aria-label={`第${i + 1}题手动作答`} rows={2} value={row.answer} disabled={row.blank} onChange={e => edit(i, "answer", e.target.value)}/></label><label className="check-row"><input type="checkbox" checked={row.blank} onChange={e => edit(i, "blank", e.target.checked)}/>该题留空</label><div className="diagnosis-filters"><label>本题满分<input aria-label={`第${i + 1}题手动满分`} type="number" min={0.1} step={0.5} value={row.maximum} onChange={e => edit(i, "maximum", e.target.value)}/></label><label>本题得分<input aria-label={`第${i + 1}题手动得分`} type="number" min={0} max={row.maximum || undefined} step={0.5} value={row.score} onChange={e => edit(i, "score", e.target.value)}/></label></div><label>判定与扣分依据<textarea aria-label={`第${i + 1}题手动判定依据`} value={row.reason} onChange={e => edit(i, "reason", e.target.value)}/></label></fieldset>)}
    <div className="local-actions"><button onClick={() => setState(s => ({ ...s, rows: [...s.rows, blank()] }))}>添加下一题</button><button onClick={() => { const error = valid(); setNotice(error); if (!error) { setPreview(true); setAccepted(false); } }}>预览批改结果</button></div>
    {preview && <section className="plan-preview"><h3>确认保存批改结果</h3><p>{paper.title} · 共{state.rows.length}题 · 得分{state.rows.reduce((n, r) => n + +r.score, 0)} / {state.rows.reduce((n, r) => n + +r.maximum, 0)}</p>{state.rows.map((r, i) => <p key={i}>第{i + 1}题：{r.score}/{r.maximum}分 · {r.reason}</p>)}<label className="check-row"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)}/>已核对当前试卷、原答、参考及采分准则</label><button className="primary" disabled={!accepted} onClick={() => { const error = valid(); if (error) { setNotice(error); return; } const record: Record = { rows: state.rows, version: (state.saved?.version || 0) + 1, sourceVersion, paperVersion: paper.version, at: new Date().toLocaleString("zh-CN") }; const next = { rows: state.rows, saved: record, history: state.saved ? [state.saved, ...state.history] : state.history }; try { writeWorkspaceDraft(scope.owner, slot, next); setState(next); setPreview(false); setNotice("批改结果已保存。"); } catch { setNotice("保存失败，当前结果已保留，请重试。"); } }}>确认保存批改结果</button></section>}
    {state.history.length > 0 && <details><summary>查看已保存历史结果</summary>{state.history.map(r => <p key={r.version}>v{r.version} · {r.at} · {r.rows.length}题</p>)}</details>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
