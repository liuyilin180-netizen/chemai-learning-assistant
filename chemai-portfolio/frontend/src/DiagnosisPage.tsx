import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "./auth";
import { useRosterData } from "./roster-api";
import { useClassRoster } from "./teacher-scope";
import { Modal, Feedback } from "./roster-ui";
import { managementRows, barrierLabel, type StudentRow } from "./student-management-data";
import { readCorrections, diagnosisKey, invalidateStudentDrafts, type Correction } from "./diagnosis-data";
import { exams, barrierNames } from "./class-overview-data";
import type { Classroom, RosterStudent } from "./roster-types";
import type { Grading } from "./learning-types";
import { QuestionPreview } from "./ChemContent";
import { TeacherLearningPlan } from "./TeacherLearningPlan";
import { TargetedExercise } from "./TargetedExercise";
import { classroomName, personName } from "./presentation";
import "./student-management.css";
import "./diagnosis.css";
import { api } from "./api";

const empty: RosterStudent[] = [];
type Task = { id: string; snapshot: { title: string; class_id: string } };
function useOfficialFacts(exam: string, enabled: boolean, students: RosterStudent[], version: number) {
  const index = useRosterData<{ items: { id: string; task_id: string; student_id: string; round_no: number; grade_version: number }[] }>("/teacher/grading", version);
  const scope = enabled ? exam : "";
  const [state, setState] = useState<{ scope: string; values: Record<string, Grading>; loading: boolean; failed: number }>({ scope, values: {}, loading: false, failed: 0 });
  useEffect(() => {
    const controller = new AbortController();
    if (!enabled) { setState({ scope, values: {}, loading: false, failed: 0 }); return () => controller.abort(); }
    if (index.loading) return () => controller.abort();
    const records = index.data?.items.filter(r => r.task_id === exam && r.round_no === 0 && r.grade_version && students.some(s => s.id === r.student_id)) || [];
    setState({ scope, values: {}, loading: !!records.length, failed: index.error ? 1 : 0 });
    void Promise.allSettled(records.map(r => api<Grading>("/teacher/grading/" + r.id, undefined, controller.signal))).then(results => {
      if (controller.signal.aborted) return;
      const values: Record<string, Grading> = {}; let failed = index.error ? 1 : 0;
      for (const result of results) if (result.status === "fulfilled" && result.value.official && result.value.attempt.task_id === exam && students.some(s => s.id === result.value.student.id)) values[result.value.student.id] = result.value; else failed++;
      setState({ scope, values, loading: false, failed });
    });
    return () => controller.abort();
  }, [scope, enabled, index.data, index.loading, index.error, students]);
  return state.scope === scope ? { ...state, loading: enabled && (state.loading || index.loading) } : { scope, values: {}, loading: enabled, failed: 0 };
}
export function DiagnosisPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [version, setVersion] = useState(0), [localVersion, setLocalVersion] = useState(0), [section, setSection] = useState("overview"), [expanded, setExpanded] = useState<number | null>(0);
  const classes = useRosterData<{ items: Classroom[] }>("/teacher/classes", version);
  const group = params.get("class") || classes.data?.items[0]?.id || "";
  const authorized = classes.data?.items.find(c => c.id === group);
  const roster = useClassRoster(authorized ? group : "", version);
  const tasks = useRosterData<{ items: Task[] }>("/teacher/publications", version);
  const exam = params.get("exam") || "monthly";
  const fixed = exams.find(e => e.id === exam);
  const actualTask = tasks.data?.items.find(t => t.id === exam && t.snapshot.class_id === group);
  const examValid = !!fixed || !!actualTask;
  const students = roster.data?.items || empty;
  const facts = useOfficialFacts(exam, !!actualTask, students, version);
  const profile = useMemo(() => managementRows(user!.id, authorized ? [authorized] : [], students, group, { id: exam, label: fixed?.title || actualTask?.snapshot.title || "本次考试", start: "0000-01-01", end: fixed?.date || "0000-01-01" }, exam), [user?.id, authorized, students, group, exam, localVersion]);
  useEffect(() => { for (const w of profile.writes) try { sessionStorage.setItem(w.key, JSON.stringify(w.value)); } catch { /* No formal records are affected. */ } }, [profile]);
  useEffect(() => { const refresh = () => setVersion(v => v + 1); window.addEventListener("focus", refresh); return () => window.removeEventListener("focus", refresh); }, []);
  const corrections = readCorrections(user!.id, group, exam);
  const rows: StudentRow[] = actualTask ? profile.rows.map(row => {
    const data = facts.values[row.id], summary = data?.official?.summary, correction = corrections[row.id];
    return { ...row, weak: null, advice: null, radar: null, activity: null, score: summary?.score ?? null, rate: summary?.correct_rate == null ? null : Math.round(1000 * summary.correct_rate) / 10, barrier: correction?.barrier ?? null, review: correction ? "教师已复核" : "待核对", records: summary?.score == null || summary.correct_rate == null ? [] : [{ id: exam, title: actualTask.snapshot.title, date: data?.attempt.submitted_at ? new Date(data.attempt.submitted_at * 1000).toISOString().slice(0, 10) : "", score: summary.score, rate: 100 * summary.correct_rate! }] };
  }) : profile.rows;
  const selected = rows.find(r => r.id === params.get("student"));
  const scored = rows.filter(r => r.rate !== null);
  const groups = barrierNames.map((name, i) => ({ name, index: i, rows: rows.filter(r => r.barrier === i) }));
  const pending = rows.filter(r => r.barrier === null);
  const classified = rows.length - pending.length;
  const average = scored.length ? Math.round(scored.reduce((n, r) => n + r.rate!, 0) / scored.length * 10) / 10 : null;
  const select = (student: string, tab = "overview") => setParams({ class: group, exam, student, tab });
  const close = () => setParams({ class: group, exam }, { replace: true });
  const table = (members: StudentRow[]) => <div className="diagnosis-table"><table><thead><tr>{["学生 / 学号", "正确率", "薄弱知识点", "置信度", "复核状态", "操作"].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{members.map(r => <tr key={r.id}><td><button className="text-button" onClick={() => select(r.id)}>{personName(r.display_name)}</button><small className="block">{r.student_number}</small></td><td>{r.rate === null ? "暂无数据" : r.rate + "%"}</td><td>{r.weak || "暂无诊断"}</td><td>未提供</td><td>{corrections[r.id] ? "教师已复核" : "待核对"}</td><td><button onClick={() => select(r.id)}>查看详情</button><button onClick={() => select(r.id, "evidence")}>诊断依据与修正</button></td></tr>)}</tbody></table>{!members.length && <p>此组暂无学生。</p>}</div>;
  return <div className="diagnosis-page">
    <section className="panel"><div className="diagnosis-filters"><label>班级<select aria-label="班级" value={group} onChange={e => setParams({ class: e.target.value, exam: "monthly" })}>{classes.data?.items.map(c => <option key={c.id} value={c.id}>{classroomName(c.name)}</option>)}</select></label><label>考试<select aria-label="诊断考试" value={exam} onChange={e => setParams({ class: group, exam: e.target.value })}>{exams.map(e => <option key={e.id} value={e.id}>{e.title} · {e.date}</option>)}{tasks.data?.items.filter(t => t.snapshot.class_id === group).map(t => <option key={t.id} value={t.id}>{t.snapshot.title}</option>)}</select></label></div><p className="muted">当前范围：{classroomName(authorized?.name || "当前班级")} · {fixed?.title || actualTask?.snapshot.title || "未选择考试"}</p>{tasks.error && <p role="alert">考试列表读取失败：{tasks.error}<button onClick={() => setVersion(v => v + 1)}>重新读取考试</button></p>}</section>
    {classes.loading || roster.loading || (!!actualTask && facts.loading) ? <section className="panel" role="status">正在读取班级与诊断记录…</section> : classes.error || roster.error ? <section className="panel"><Feedback>{classes.error || roster.error}</Feedback><button onClick={() => setVersion(v => v + 1)}>重新读取诊断资料</button></section> : !authorized ? <section className="panel"><h2>暂无此班级查看权限</h2><p>请在已授权班级内查看诊断。</p></section> : !examValid ? <section className="panel"><h2>当前考试不可查看</h2><p>请选择当前班级的有效考试。</p></section> : !students.length ? <section className="panel"><h2>当前班级暂无学生</h2></section> : <>
      {facts.failed > 0 && actualTask && <section className="panel" role="alert">部分成绩依据读取失败，未读取部分保持为空。<button onClick={() => setVersion(v => v + 1)}>重新读取成绩依据</button></section>}
      <div className="diagnosis-metrics">{[["班级人数", rows.length + "人"], ["本次平均正确率", average === null ? "暂无数据" : average + "%"], ["已有主导分类", classified + "人"], ["待核对", rows.filter(r => !corrections[r.id]).length + "人"]].map(([label, value]) => <section className="panel" key={label}><small>{label}</small><strong>{value}</strong></section>)}</div>
      {!scored.length && <section className="panel"><h2>暂无本次考试诊断记录</h2><p>可核对已关联的原题与作答；缺少依据时不推断学生表现。</p></section>}
      <nav className="diagnosis-tabs" aria-label="诊断分区">{[["overview", "诊断概览"], ["groups", "学生分组"], ["lesson", "讲评重点"], ["plan", "学习计划与练习"]].map(([id, label]) => <button key={id} aria-pressed={section === id} onClick={() => setSection(id!)}>{label}</button>)}</nav>
      {section === "overview" && <><section className="panel"><h2>主导认知障碍分布</h2><p className="muted">N={classified}，每名学生只计入一个主导分类；另有{pending.length}人待诊断。置信度与教师复核状态分开呈现。</p>{groups.map(g => <div className="diagnosis-bar" key={g.index}><span>{g.name}</span><progress max={Math.max(1, classified)} value={g.rows.length}/><b>{g.rows.length}人 · {classified ? (100 * g.rows.length / classified).toFixed(1) : "—"}{classified ? "%" : ""}</b></div>)}</section><section className="panel"><h2>学生分组与置信度复核名册</h2>{table(rows)}</section></>}
      {section === "groups" && <section className="panel"><div className="diagnosis-section-title"><h2>三类主导障碍分组</h2><button onClick={() => setExpanded(null)}>全部收起</button></div>{groups.map(g => <section className="diagnosis-group" key={g.index}><button className="diagnosis-group-toggle" aria-expanded={expanded === g.index} onClick={() => setExpanded(expanded === g.index ? null : g.index)}>{expanded === g.index ? "▾" : "▸"} {g.name} · {g.rows.length}人</button>{expanded === g.index && table(g.rows)}</section>)}<h3>待诊断学生 · {pending.length}人</h3>{table(pending)}</section>}
      {section === "lesson" && <section className="panel"><h2>课堂集中讲评建议</h2>{groups.map(g => <article className="diagnosis-group" key={g.index}><h3>{g.name} · {g.rows.length}人</h3>{g.rows.length ? <><p>优先关注：{[...new Set(g.rows.map(r => r.weak).filter(Boolean))].join("、")}</p><ul>{[...new Set(g.rows.map(r => r.advice).filter(Boolean))].map(a => <li key={a}>{a}</li>)}</ul><p>先让学生说明已有条件与依据，再核对推导和表达。可在学生详情中查看同题材料。</p></> : <p>当前范围暂无此类学生，不生成额外诊断结论。</p>}</article>)}</section>}
      {section === "plan" && <section className="panel"><h2>个人学习计划与针对性练习</h2><p>先核对学生与诊断依据，再预览并确认安排。</p>{rows.map(r => <article className="diagnosis-plan-row" key={r.id}><div><b>{personName(r.display_name)}</b><p>{r.weak || "诊断资料待补充"}</p></div><button onClick={() => select(r.id, "plan")}>查看该生计划</button><button onClick={() => select(r.id, "exercise")}>查看针对性练习</button></article>)}</section>}
      {selected && <DiagnosisDrawer key={selected.id + ":" + group + ":" + exam} owner={user!.id} row={selected} group={group} exam={exam} fixed={!!fixed} className={classroomName(authorized.name)} tab={params.get("tab") || "overview"} correction={corrections[selected.id]} close={close} changeTab={tab => select(selected.id, tab)} saved={() => setLocalVersion(v => v + 1)}/>}
      {params.get("student") && !selected && <p>该学生不在本次授权名单中。</p>}
    </>}
  </div>;
}
function DiagnosisDrawer({ owner, row, group, exam, fixed, className, tab, correction, close, changeTab, saved }: { owner: string; row: StudentRow; group: string; exam: string; fixed: boolean; className: string; tab: string; correction?: Correction; close: () => void; changeTab: (s: string) => void; saved: () => void }) {
  const [barrier, setBarrier] = useState(correction?.barrier == null ? row.barrier == null ? "pending" : String(row.barrier) : String(correction.barrier));
  const [note, setNote] = useState(correction?.note || ""), [notice, setNotice] = useState(""), [history, setHistory] = useState(false);
  return <Modal title="学生诊断详情" className="student-drawer" onClose={close}><div className="student-drawer-body"><h3>{personName(row.display_name)}</h3><p>{row.student_number} · {className}</p><nav className="student-detail-tabs" aria-label="学生详情分区">{[["overview", "学习概况"], ["evidence", "诊断依据"], ["plan", "学习计划"], ["exercise", "针对性练习"]].map(([id, name]) => <button key={id} aria-pressed={tab === id} onClick={() => changeTab(id!)}>{name}</button>)}</nav>
    {tab === "overview" && <><section><h3>学习统计</h3><p>测验记录{row.records.length}次 · 正确率{row.rate === null ? "未提供" : row.rate + "%"}</p><p>近期活动：{row.activity || "暂无活动记录"}</p><p>主导分类：{barrierLabel(row)} · 置信度：未提供</p><p>复核状态：{correction ? "教师已复核" : "待核对"}</p></section><section><h3>障碍画像与薄弱知识点</h3>{row.radar ? row.radar.map((v, i) => <label className="profile-bar" key={i}><span>{barrierNames[i]}</span><progress value={v} max={100}/><b>{v}</b></label>) : <p>暂无诊断画像。</p>}<p>{row.weak || "暂无薄弱点记录"}</p></section><section><h3>已有成绩趋势</h3>{row.records.length < 2 ? <p>趋势数据不足；当前{row.records.length}次成绩记录。</p> : <ol>{row.records.map(r => <li key={r.id}>{r.date} · {r.title} · {r.score}分</li>)}</ol>}</section></>}
    {tab === "evidence" && <><DiagnosticEvidence student={row.id} exam={exam} fixed={fixed}/><section className="diagnosis-correction"><h3>教师核对与修正</h3><p>置信度：未提供；教师复核不等于模型提供了高置信度。</p><label>主导障碍类型<select aria-label="人工修正分类" value={barrier} onChange={e => setBarrier(e.target.value)}><option value="pending">待诊断</option>{barrierNames.map((n, i) => <option key={i} value={i}>{n}</option>)}</select></label><label>修正说明<textarea aria-label="诊断修正说明" rows={4} maxLength={1000} value={note} onChange={e => setNote(e.target.value)}/></label><div className="local-actions"><button onClick={() => { if (!note.trim()) { setNotice("请填写本次修正说明。"); return; } try { const all = readCorrections(owner, group, exam); sessionStorage.setItem(diagnosisKey(owner, group, exam), JSON.stringify({ ...all, [row.id]: { barrier: barrier === "pending" ? null : +barrier, note: note.trim(), version: (all[row.id]?.version || 0) + 1, at: new Date().toISOString() } })); invalidateStudentDrafts(owner, row.id); saved(); setNotice("诊断修正已保存。已有计划与练习请重新核对。"); } catch { setNotice("保存失败，修正内容已保留，请重试。"); } }}>保存修正</button><button onClick={() => { setBarrier(correction?.barrier == null ? row.barrier == null ? "pending" : String(row.barrier) : String(correction.barrier)); setNote(correction?.note || ""); setNotice("已放弃未保存修改。"); }}>放弃未保存修改</button></div></section></>}
    {tab === "plan" && <TeacherLearningPlan key={row.id + String(history)} owner={owner} student={row.id} name={personName(row.display_name)} historyOnly={history} headerAction={<button className="plan-history-toggle" aria-pressed={history} onClick={() => setHistory(v => !v)}>{history ? "编辑当前计划" : "查看历史计划"}</button>}/>}
    {tab === "exercise" && <TargetedExercise owner={owner} student={row.id} exam={exam} name={personName(row.display_name)} weak={row.weak}/>}
    {notice && <p role="status">{notice}</p>}
  </div></Modal>;
}
function DiagnosticEvidence({ student, exam, fixed }: { student: string; exam: string; fixed: boolean }) {
  const list = useRosterData<{ items: { id: string; task_id: string; student_id: string; title: string }[] }>("/teacher/grading");
  const matches = fixed ? [] : list.data?.items.filter(r => r.student_id === student && r.task_id === exam) || [];
  const [id, setId] = useState("");
  const chosen = matches.find(r => r.id === id)?.id || matches[0]?.id;
  return <section><h3>同题诊断依据</h3>{list.loading ? <p role="status">正在读取作答依据…</p> : list.error ? <Feedback>{list.error}</Feedback> : !chosen ? <><p>当前考试暂无可关联的原题与作答记录。</p><ul>{["原题及附图", "学生原始作答", "参考答案与采分依据", "逐题错因与置信度"].map(x => <li key={x}>{x}：未提供</li>)}</ul></> : <><label>作答记录<select aria-label="诊断依据作答记录" value={chosen} onChange={e => setId(e.target.value)}>{matches.map(r => <option key={r.id} value={r.id}>{r.title}</option>)}</select></label><GradingEvidence id={chosen} student={student} exam={exam}/></>}</section>;
}
function GradingEvidence({ id, student, exam }: { id: string; student: string; exam: string }) {
  const r = useRosterData<Grading>("/teacher/grading/" + encodeURIComponent(id));
  if (r.loading) return <p role="status">正在读取同题材料…</p>;
  if (r.error) return <Feedback>{r.error}</Feedback>;
  if (!r.data || r.data.student.id !== student || r.data.attempt.task_id !== exam) return <p>该作答与当前学生或考试不匹配。</p>;
  return <>{r.data.snapshot.items.map((item, i) => <article className="diagnosis-group" key={i}><h4>第{i + 1}题</h4><QuestionPreview content={item.content} answers/><p>学生原答：{r.data!.original_answers[i] || "本题留空"}</p><p>题目满分：{item.score ?? "未设置"}</p><p>错因说明与诊断置信度：未提供</p></article>)}</>;
}
