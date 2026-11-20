import { useEffect, useState, type ReactNode } from "react";
type Draft = { period: string; goal: string; days: string; minutes: number; status: string; version: number; opinion: string; needsReview?: boolean };
type Revision = Draft & { at: string };
type PlanState = { draft: Draft | null; history: Revision[] };
const initial = (): Draft => ({ period: "2026-11-02—2026-11-08", goal: "读清反应条件，说明守恒关系与推导步骤。", days: "周一：回顾守恒依据\n周三：练习条件判断\n周五：整理错题并说明原因", minutes: 20, status: "草稿", version: 1, opinion: "" });
function restore(key: string, legacy: string): PlanState {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || "null");
    const valid = (d: Draft) => d && typeof d.period === "string" && typeof d.goal === "string" && typeof d.days === "string" && typeof d.status === "string" && Number.isFinite(d.minutes) && Number.isFinite(d.version);
    if (value && (value.draft === null || valid(value.draft)) && Array.isArray(value.history)) return { draft: value.draft, history: value.history.filter(valid) };
    const old = JSON.parse(sessionStorage.getItem(legacy) || "null");
    if (old && typeof old.goal === "string" && Array.isArray(old.days)) return { draft: { ...initial(), goal: old.goal, period: old.period || initial().period, days: old.days.join("\n"), minutes: old.minutes || 20 }, history: [] };
  } catch { /* A corrupt or absent record is not an assigned plan. */ }
  return { draft: null, history: [] };
}
export function TeacherLearningPlan({ owner, student, name, historyOnly = false, headerAction }: { owner: string; student: string; name: string; historyOnly?: boolean; headerAction?: ReactNode }) {
  const key = `chemai:student-plan:${owner}:${student}`;
  const [state, setState] = useState(() => restore(key, `chemai:plan:${owner}:student:${student}`));
  const [preview, setPreview] = useState(false), [reject, setReject] = useState(false), [opinion, setOpinion] = useState(""), [message, setMessage] = useState("");
  useEffect(() => { try { sessionStorage.setItem(key, JSON.stringify(state)); } catch { setMessage("当前浏览器无法保存草稿，请保留页面后重试。"); } }, [key, state]);
  const draft = state.draft;
  const edit = (changes: Partial<Draft>) => { setState(s => ({ ...s, draft: { ...s.draft!, ...changes, status: "草稿" } })); setMessage(""); setPreview(false); };
  const record = (status: string, note = "") => {
    if (!draft) return;
    const updated = { ...draft, status, opinion: note || draft.opinion, version: draft.version + 1 };
    setState(s => ({ draft: updated, history: [{ ...draft, status, opinion: note || draft.opinion, at: new Date().toLocaleString("zh-CN") }, ...s.history] }));
    setPreview(false); setReject(false); setMessage(status === "已确认" ? "学习计划已确认。" : status === "待修改" ? "修改意见已保存，请调整草稿。" : status === "草稿保留" ? "已放弃本次发送，草稿保留。" : "草稿已保存。");
  };
  const heading = <div className="student-plan-heading"><h3>{name}的{historyOnly ? "历史计划" : "学习计划"}</h3>{headerAction}</div>;
  if (historyOnly) return <section className="student-plan">{heading}{!state.history.length && <p>暂无历史计划。</p>}{state.history.map((r, i) => <details key={i}><summary>v{r.version} · {r.status} · {r.at}</summary><p>{r.period} · 每日{r.minutes}分钟</p><p>{r.goal}</p><p className="pre-wrap">{r.days}</p>{r.opinion && <p>修改意见：{r.opinion}</p>}</details>)}</section>;
  return <section className="student-plan">{heading}{message && <p role="status">{message}</p>}{!draft ? <><p>暂无学习计划草稿。</p><button className="primary" onClick={() => setState(s => ({ ...s, draft: initial() }))}>生成学习计划草稿</button></> : <>
    {draft.needsReview && <section className="plan-preview"><p>诊断依据已更新，请重新核对本计划。</p><button onClick={() => edit({ needsReview: false })}>已核对最新诊断依据</button></section>}
    <p><span className="pill">{draft.status}</span> · v{draft.version}</p>
    <label>计划周期<input aria-label="计划周期" value={draft.period} maxLength={80} onChange={e => edit({ period: e.target.value })}/></label>
    <label>本周目标<textarea aria-label="本周目标" rows={3} maxLength={500} value={draft.goal} onChange={e => edit({ goal: e.target.value })}/></label>
    <label>每日学习时长（分钟）<input aria-label="每日学习时长" type="number" min={5} max={120} value={draft.minutes} onChange={e => edit({ minutes: Math.max(5, Math.min(120, +e.target.value || 5)) })}/></label>
    <label>每日任务<textarea aria-label="调整学习计划" rows={5} maxLength={2000} value={draft.days} onChange={e => edit({ days: e.target.value })}/></label>
    {draft.opinion && <p>修改意见：{draft.opinion}</p>}
    <div className="local-actions"><button disabled={!draft.goal.trim() || !draft.days.trim() || !draft.period.trim()} onClick={() => record("草稿")}>保存草稿</button><button className="primary" disabled={!draft.goal.trim() || !draft.days.trim() || !draft.period.trim()} onClick={() => setPreview(true)}>预览学习计划</button><button onClick={() => setReject(true)}>打回修改</button><button onClick={() => record("草稿保留")}>放弃本次发送</button></div>
    {reject && <section className="plan-preview"><label>修改意见<textarea aria-label="计划修改意见" rows={3} value={opinion} onChange={e => setOpinion(e.target.value)}/></label><div className="local-actions"><button disabled={!opinion.trim()} onClick={() => record("待修改", opinion.trim())}>保存修改意见</button><button onClick={() => setReject(false)}>取消打回</button></div></section>}
    {preview && <section className="plan-preview" aria-label="学习计划预览"><h4>确认学习计划</h4><p>对象：{name}</p><p>{draft.period} · 每日{draft.minutes}分钟</p><p>{draft.goal}</p><p className="pre-wrap">{draft.days}</p><div className="local-actions"><button className="primary" disabled={draft.status === "已确认" || draft.status === "待修改" || draft.needsReview} onClick={() => record("已确认")}>确认发送给学生</button><button onClick={() => setPreview(false)}>返回修改</button><button onClick={() => record("草稿保留")}>放弃本次发送</button></div></section>}
  </>}</section>;
}
