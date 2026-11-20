import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "./auth";
import { useRosterData } from "./Roster";
import type { RosterStudent } from "./roster-types";
import type { Role } from "./api";
import { DiagnosisPage } from "./DiagnosisPage";
import { TeacherLearningPlan } from "./TeacherLearningPlan";
import { ClassOverview } from "./ClassOverview";
import { childName, classroomName, personName } from "./presentation";
import "./local-insights.css";
import { ParentReport } from "./ParentReport";

export function KnowledgeBars({ values }: { values: number[] }) {
  return <div className="example-bars" aria-label="知识点表现">{["氧化还原", "物质的量", "反应条件"].map((name, i) => <div key={name}><span>{name}</span><div><i style={{ width: values[i] + "%" }} /></div><b>{values[i]}%</b></div>)}</div>;
}

export function LocalReport({ role, child, parentChildName, period, onPeriod }: { role: Role; child: string | null; parentChildName?: string; period: number; onPeriod: (n: number) => void }) {
  const { user } = useAuth();
  if (role === "teacher") return <ClassOverview reportOnly />;
  if (role === "parent") return <ParentReport legacyChild={child} parentChildName={parentChildName}/>;
  const name = personName(user?.display_name);
  const values = child === "小青" ? (period ? [76, 83, 71] : [68, 78, 62]) : (period ? [80, 75, 68] : [72, 65, 54]);
  return <>
    <section className="panel report-summary"><h2>学习概况</h2><p className="report-student">{name} · 个人学习报告</p>
      <label className="report-period">报告周期<select aria-label="报告周期" value={period} onChange={e => onPeriod(Number(e.target.value))}><option value={0}>9月第1周（9.1—9.7）</option><option value={1}>9月第2周（9.8—9.14）</option></select></label>
      {role === "student" && <p className="muted">统计截止：9月{period ? "14" : "7"}日 23:59（北京时间）</p>}
      <div className="example-metrics"><div><small>平均正确率</small><strong>{values[0]}%</strong></div><div><small>完成练习</small><strong>{period ? 5 : 4}</strong></div><div><small>待复习题数</small><strong>{period ? 2 : 3}</strong></div></div>
    </section>
    <section className="panel"><h2>知识点掌握表现</h2><KnowledgeBars values={values}/><p className="muted">结合多次练习回顾学习重点，不以一次作答认定掌握。</p></section>
    {role === "student" && <section className="panel"><h2>作答与错因回顾</h2><div className="report-cause-grid">{[["概念理解",period ? 1 : 2],["审题信息提取",period ? 1 : 2],["化学表达",period ? 0 : 1],["待核对",1]].map(([name,count]) => <div key={name}><span>{name}</span><strong>{count}条</strong></div>)}</div><p className="muted">按本周期错因记录回顾，待核对项不作确定分类。</p><div className="local-actions"><Link className="button" to="/student/tasks">查看学习任务</Link><Link className="button" to="/student/wrong">回顾错题</Link></div></section>}
    <section className="panel report-advice"><details className="report-details"><summary><span><b>学习分析与建议</b><small>查看进步、关注点与下一步安排</small></span></summary><div className="report-insights">{[["学习进展", "物质的量计算有所进步。"], ["需要关注", "核对反应条件，完整读取题设。"], ["下一步建议", "先说明思路，再核对守恒关系和单位。"]].map(([title, text]) => <section className="report-insight" key={title}><div><h3>{title}</h3><p>{text}</p></div></section>)}</div></details></section>
    {role === "student" && <section className="panel"><h2>教师评语</h2><p className="muted">暂无与本周期关联的教师评语。</p></section>}
  </>;
}

type SavedPlan = { period: string; goal: string; minutes: number; days: string[]; confirmed: boolean };
const basePlan = (): SavedPlan => ({ period: "9月第1周（9.1—9.7）", goal: "巩固守恒关系，完整核对反应条件。", minutes: 20, days: ["周一：回顾电子转移方向", "周三：完成物质的量练习", "周五：整理错题与解题步骤"], confirmed: false });
export function StructuredPlan({ id, role, seed = "" }: { id: string; role: Role; seed?: string }) {
  const key = `chemai:plan:${id}`;
  const [plan, setPlan] = useState<SavedPlan>(() => { try { const p = JSON.parse(sessionStorage.getItem(key) || "null"); return p && typeof p.goal === "string" && Array.isArray(p.days) ? { ...basePlan(), ...p } : { ...basePlan(), days: seed ? seed.split("\n") : basePlan().days }; } catch { return basePlan(); } });
  const [tab, setTab] = useState(role === "student" ? "teacher" : "personal");
  const [preview, setPreview] = useState(false);
  const edit = (p: Partial<SavedPlan>) => setPlan(old => ({ ...old, ...p, confirmed: false }));
  useEffect(() => { sessionStorage.setItem(key, JSON.stringify(plan)); }, [key, plan]);
  return <>
    <nav className="workspace-tabs" aria-label="学习计划来源"><button aria-pressed={tab === "teacher"} onClick={() => setTab("teacher")}>{role === "student" ? "教师学习计划" : "班级学习计划"}</button><button aria-pressed={tab === "personal"} onClick={() => setTab("personal")}>{role === "student" ? "个人学习计划" : "计划草稿"}</button></nav>
    {tab === "teacher" ? <section className="panel"><span className="pill">{role === "student" ? "教师安排 · 只读" : "班级安排"}</span><h2>守恒关系巩固计划</h2><p>阶段：理解概念 → 练习应用 → 错题回顾</p><p>周期：9月第1周（9.1—9.7）</p><h3>本周目标</h3><p>读清条件，说明电子转移与守恒依据。</p><ol>{basePlan().days.map(day => <li key={day}>{day} · 20分钟</li>)}</ol><Link className="button" to={role === "student" ? "/student/tasks" : "/teacher/publications"}>{role === "student" ? "进入学习任务" : "查看已发布任务"}</Link></section> : <section className="panel local-plan"><h2>本周学习安排</h2><p className="muted">阶段：理解概念 → 练习应用 → 错题回顾</p><label>计划周期<input aria-label="计划周期" value={plan.period} maxLength={80} onChange={e => edit({ period: e.target.value })}/></label><label>本周目标<textarea aria-label="本周目标" value={plan.goal} maxLength={500} onChange={e => edit({ goal: e.target.value })}/></label><label>每日学习时长（分钟）<input aria-label="每日学习时长" type="number" min={5} max={120} value={plan.minutes} onChange={e => edit({ minutes: Math.max(5, Math.min(120, Number(e.target.value) || 5)) })}/></label><label>调整学习计划<textarea aria-label="调整学习计划" rows={5} value={plan.days.join("\n")} maxLength={2000} onChange={e => edit({ days: e.target.value.split("\n") })}/></label><button disabled={!plan.goal.trim() || !plan.days.some(x => x.trim()) || !plan.period.trim()} onClick={() => setPreview(true)}>预览学习计划</button>{plan.confirmed && <p role="status">学习计划已保存。</p>}</section>}
    {preview && <div className="example-modal-backdrop"><section className="panel example-modal" role="dialog" aria-modal="true" aria-label="确认学习计划"><h2>确认学习计划</h2><p>{plan.period} · 每日{plan.minutes}分钟</p><p>{plan.goal}</p><ol>{plan.days.map((day, i) => <li key={i}>{day}</li>)}</ol><div className="local-actions"><button className="primary" onClick={() => { setPlan(p => ({ ...p, confirmed: true })); setPreview(false); }}>确认学习计划</button><button onClick={() => setPreview(false)}>返回修改</button><button onClick={() => setPreview(false)}>放弃本次确认</button></div></section></div>}
  </>;
}

export function TeacherStudentPlan({ owner, student }: { owner: string; student: string }) {
  const r = useRosterData<RosterStudent>("/teacher/roster/" + encodeURIComponent(student));
  if (r.loading) return <p role="status">正在读取计划对象…</p>;
  if (r.error || !r.data) return <section className="panel"><p role="alert">{r.error || "该学生当前不可查看"}</p><Link to="/teacher/students">返回学生管理</Link></section>;
  return <><section className="panel"><h2>{personName(r.data.display_name)}的学习计划</h2><p>{r.data.student_number} · {r.data.classes.map(c => classroomName(c.name)).join("、")}</p></section><TeacherLearningPlan key={student} owner={owner} student={student} name={personName(r.data.display_name)}/></>;
}
export function TeacherInsights(_: { diagnosis?: boolean; report?: boolean }) { return <DiagnosisPage/>; }
