import { useEffect, useState } from "react";
import { useRosterData } from "./roster-api";
import { QuestionPreview, type QuestionContent } from "./ChemContent";
type Q = { id: string; content: QuestionContent; revisions: { id: string; content: QuestionContent }[] };
type Draft = { selected: string[]; status: string; note: string; needsReview?: boolean };
export function TargetedExercise({ owner, student, exam, name, weak }: { owner: string; student: string; exam: string; name: string; weak: string | null }) {
  const key = `chemai:targeted-exercise:${owner}:${student}:${exam}`;
  const [draft, setDraft] = useState<Draft>(() => { try { const d = JSON.parse(sessionStorage.getItem(key) || "null"); return d && Array.isArray(d.selected) ? d : { selected: [], status: "草稿", note: "" }; } catch { return { selected: [], status: "草稿", note: "" }; } });
  const [preview, setPreview] = useState(false), [reject, setReject] = useState(false), [notice, setNotice] = useState("");
  const questions = useRosterData<{ items: Q[] }>("/teacher/questions?state=confirmed&page_size=50");
  useEffect(() => { try { sessionStorage.setItem(key, JSON.stringify(draft)); } catch { setNotice("草稿保存失败，请保留当前页面后重试。"); } }, [key, draft]);
  const items = questions.data?.items.filter(q => draft.selected.includes(q.id)) || [];
  return <section className="student-plan"><h3>{name}的针对性练习</h3><p>薄弱知识点：{weak || "待补充"} · {draft.status}</p><p>选择已确认题目，核对题干、参考答案和练习对象。</p>
    {draft.needsReview && <section className="plan-preview"><p>诊断依据已更新，请重新核对练习。</p><button onClick={() => setDraft(d => ({ ...d, needsReview: false, status: "草稿" }))}>已核对最新诊断依据</button></section>}
    {questions.loading ? <p role="status">正在读取可选练习…</p> : questions.error ? <p role="alert">{questions.error}</p> : <>{questions.data?.items.map(q => <label className="exercise-choice" key={q.id}><input type="checkbox" checked={draft.selected.includes(q.id)} onChange={e => { setPreview(false); setDraft(d => ({ ...d, status: "草稿", selected: e.target.checked ? [...d.selected, q.id] : d.selected.filter(id => id !== q.id) })); }}/>{q.content.title}</label>)}{!questions.data?.items.length && <p>暂无可用确认题目。</p>}</>}
    <p>已选{items.length}题 · 知识点、题量与学习计划分别核对</p><div className="local-actions"><button disabled={!items.length} onClick={() => setPreview(true)}>预览针对性练习</button><button disabled={!items.length} onClick={() => setReject(true)}>打回修改</button><button onClick={() => { setDraft(d => ({ ...d, status: "草稿保留" })); setPreview(false); setNotice("已放弃本次布置，练习草稿保留。"); }}>放弃本次布置</button></div>
    {reject && <section className="plan-preview"><label>修改意见<textarea aria-label="练习修改意见" value={draft.note} onChange={e => setDraft(d => ({ ...d, note: e.target.value }))}/></label><button disabled={!draft.note.trim()} onClick={() => { setDraft(d => ({ ...d, status: "待修改" })); setReject(false); setNotice("修改意见已保存。"); }}>保存练习修改意见</button></section>}
    {preview && <section className="plan-preview" aria-label="针对性练习预览"><h4>确认练习安排</h4><p>对象：{name} · 共{items.length}题</p>{items.map(q => <article key={q.id}><QuestionPreview content={q.revisions.at(-1)?.content || q.content} answers/></article>)}<div className="local-actions"><button className="primary" disabled={draft.status === "已确认" || draft.status === "待修改" || draft.needsReview} onClick={() => { setDraft(d => ({ ...d, status: "已确认" })); setPreview(false); setNotice("练习安排已确认。"); }}>确认布置给学生</button><button onClick={() => setPreview(false)}>返回修改</button></div></section>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
