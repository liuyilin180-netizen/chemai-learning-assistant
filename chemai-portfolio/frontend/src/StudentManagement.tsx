import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { UserPlus, FileUp, ChevronLeft, ChevronRight } from "lucide-react";
import { useRosterData } from "./roster-api";
import { useClassRoster } from "./teacher-scope";
import { Feedback, Modal } from "./roster-ui";
import { ImportDialog } from "./RosterImport";
import type { Classroom, Recovery, RosterStudent } from "./roster-types";
import { classroomName, personName } from "./presentation";
import { barrierLabel, emptyManagement, filterStudents, managementRows, readManagement, type ManagedStudent, type ManagementState, type StudentRow } from "./student-management-data";
import { TeacherLearningPlan } from "./TeacherLearningPlan";
import "./student-management.css";

const noStudents: ManagedStudent[] = [], noClasses: Classroom[] = [];
export function StudentManagement({ owner }: { owner: string }) {
  const [params, setParams] = useSearchParams();
  const group = params.get("class") || "", detailId = params.get("student");
  const [version, setVersion] = useState(0), [query, setQuery] = useState(""), [barrier, setBarrier] = useState(""), [page, setPage] = useState(1);
  const [modal, setModal] = useState<"add" | "csv" | "single" | "recovery" | null>(null);
  const [recovery, setRecovery] = useState<Recovery | null>(() => { try { return JSON.parse(sessionStorage.getItem("chemai:roster:" + owner) || "null"); } catch { return null; } });
  const key = "chemai:student-management:" + owner;
  const [local, setLocal] = useState<ManagementState>(() => readManagement(key));
  const [notice, setNotice] = useState("");
  const classes = useRosterData<{ items: Classroom[] }>("/teacher/classes", version);
  const groups = classes.data?.items || noClasses;
  const roster = useClassRoster("", version, !classes.loading && !classes.error && !!groups.length);
  const actual = roster.data?.items || noStudents;
  const available = useMemo(() => [
    ...actual.filter(s => s.classes.some(c => groups.some(g => c.id === g.id))),
    ...local.students.filter(s => s.classes.some(c => groups.some(g => c.id === g.id)) && !actual.some(a => a.student_number === s.student_number)),
  ], [actual, local.students, groups]);
  const profile = useMemo(() => managementRows(owner, groups, available, group), [owner, groups, available, group]);
  useEffect(() => { for (const w of profile.writes) try { sessionStorage.setItem(w.key, JSON.stringify(w.value)); } catch { /* Current view remains usable. */ } }, [profile]);
  const saveLocal = (next: ManagementState) => { setLocal(next); try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { setNotice("当前浏览器无法保存，请保留页面后重试。"); } };
  const remember = (value: Recovery | null) => { setRecovery(value); if (value) sessionStorage.setItem("chemai:roster:" + owner, JSON.stringify(value)); else sessionStorage.removeItem("chemai:roster:" + owner); };
  useEffect(() => { const refresh = () => setVersion(v => v + 1); window.addEventListener("focus", refresh); return () => window.removeEventListener("focus", refresh); }, []);
  useEffect(() => {
    if ([401, 403].includes(classes.status) || roster.status === 403 || (!classes.loading && classes.data && !groups.length)) {
      setModal(null); if (detailId) setParams(p => { const next = new URLSearchParams(p); next.delete("student"); return next; }, { replace: true });
    }
  }, [classes.status, classes.loading, classes.data, roster.status]);
  useEffect(() => { setQuery(""); setBarrier(""); setPage(1); setNotice(""); }, [group]);
  const scope = profile.rows.filter(r => !group || r.classes.some(c => c.id === group));
  const filtered = filterStudents(profile.rows, query, group, barrier);
  const totalPages = Math.max(1, Math.ceil(filtered.length / 20)), currentPage = Math.min(page, totalPages);
  const scored = scope.filter(r => r.score !== null);
  const active = scope.filter(r => r.activity && r.activity.slice(0, 10) >= "2026-10-25").length;
  const mean = scored.length ? Math.round(scored.reduce((n, r) => n + r.score!, 0) / scored.length * 10) / 10 : null;
  const selected = scope.find(r => r.id === detailId);
  const loading = classes.loading || roster.loading;
  const forbiddenClass = !!group && !groups.some(c => c.id === group);
  const unavailable = loading || !!classes.error || !!roster.error || !groups.length || forbiddenClass;
  const closeDetail = () => setParams(p => { const next = new URLSearchParams(p); next.delete("student"); return next; }, { replace: true });
  const openDetail = (id: string) => setParams(p => { const next = new URLSearchParams(p); next.set("student", id); return next; });
  return <main className="dashboard roster-page student-management">
    <header className="roster-heading"><div><h1>学生管理</h1><p className="muted">查看学生画像、学习进展与计划。</p></div><div className="roster-actions"><button disabled={unavailable || !!recovery} onClick={() => setModal("add")}><UserPlus size={17}/>添加学生</button><button className="primary" disabled={unavailable || !!recovery} onClick={() => setModal("csv")}><FileUp size={17}/>批量导入</button></div></header>
    {notice && <p role="status" className="notice">{notice}</p>}
    {recovery && <div className="roster-recovery"><span>保留了一次名单操作，可先核对原结果。</span><button onClick={() => setModal("recovery")}>查看原操作</button></div>}
    {loading ? <section className="panel" role="status"><p>正在读取学生资料…</p><div className="management-skeleton" aria-hidden="true"><i/><i/><i/></div></section> : classes.error || roster.error ? <section className="panel"><Feedback>{classes.error || roster.error}</Feedback><button onClick={() => setVersion(v => v + 1)}>重新读取</button></section> : !groups.length ? <section className="panel"><h2>暂无授权班级</h2><p>当前身份没有可查看的学生名单。</p></section> : forbiddenClass ? <section className="panel"><h2>无此班级查看权限</h2><button onClick={() => setParams({})}>查看授权名单</button></section> : <>
      <div className="management-stats">{[["总人数", scope.length + "人"], ["近7天活跃", active + "人"], ["需关注", scope.filter(r => r.attention).length + "人"], ["平均表现", mean === null ? "暂无成绩" : mean + "分"]].map(([label, value]) => <section className="panel" key={label}><span>{label}</span><strong>{value}</strong></section>)}</div>
      <p className="management-coverage">统计截至2026-10-31；活跃范围10月25日—31日。平均表现为最近考试均分（满分100分），成绩覆盖{scored.length}/{scope.length}人。</p>
      <section className="panel roster-panel"><div className="roster-filters">
        <label>班级<select aria-label="班级筛选" value={group} onChange={e => setParams(e.target.value ? { class: e.target.value } : {})}><option value="">全部授权班级</option>{groups.map(c => <option key={c.id} value={c.id}>{classroomName(c.name)}</option>)}</select></label>
        <label>主导障碍<select aria-label="主导障碍筛选" value={barrier} onChange={e => { setBarrier(e.target.value); setPage(1); }}><option value="">全部障碍类型</option><option value="0">概念理解障碍</option><option value="1">审题信息提取障碍</option><option value="2">化学表述障碍</option><option value="pending">待诊断</option></select></label>
        <label className="roster-search">搜索学生<input aria-label="搜索学生" value={query} maxLength={100} placeholder="输入学号或姓名" onChange={e => { setQuery(e.target.value); setPage(1); }}/></label><button className="clear-filter" onClick={() => { setQuery(""); setBarrier(""); setPage(1); setParams({}); }}>清除筛选</button>
      </div>
      {!filtered.length ? <div className="empty"><h2>没有符合条件的学生</h2><p>请调整筛选，或添加学生档案。</p></div> : <div className="roster-table-wrap"><table className="roster-table management-table"><thead><tr>{["学生", "学号", "所属班级", "成绩 / 正确率", "主导障碍", "薄弱知识点", "近期活动", "操作"].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{filtered.slice((currentPage - 1) * 20, currentPage * 20).map(s => <tr key={s.id}>
        <td data-label="学生"><span className="student-name"><span className="avatar">{s.display_name[0]}</span>{personName(s.display_name)}</span>{s.attention && <small className="management-attention">需关注</small>}</td><td data-label="学号">{s.student_number}</td><td data-label="所属班级">{s.classes.map(c => classroomName(c.name)).join("、")}</td><td data-label="成绩 / 正确率">{s.score === null ? "暂无成绩" : <>{s.score}分<small className="block">正确率{s.rate}%</small></>}</td><td data-label="主导障碍">{barrierLabel(s)}</td><td data-label="薄弱知识点">{s.weak || "暂无诊断"}</td><td data-label="近期活动">{s.activity || "暂无活动记录"}</td><td data-label="操作"><button className="text-button" onClick={() => openDetail(s.id)}>画像</button></td>
      </tr>)}</tbody></table></div>}
      <footer className="roster-pagination"><span>共 {filtered.length} 名学生</span><div><button aria-label="上一页" disabled={currentPage <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={16}/></button><span>第 {currentPage} / {totalPages} 页</span><button aria-label="下一页" disabled={currentPage >= totalPages} onClick={() => setPage(p => p + 1)}><ChevronRight size={16}/></button></div></footer></section>
      {detailId && !selected && <section className="panel"><p>该学生不在当前授权班级名单中。</p><button onClick={closeDetail}>关闭学生详情</button></section>}
      {selected && <StudentDrawer key={selected.id + ":" + group} row={selected} group={group || selected.classes[0]?.id || ""} owner={owner} version={version} close={closeDetail}/>}
    </>}
    {modal === "add" && !unavailable && <AddStudent classes={groups} group={group} students={available} state={local} save={saveLocal} close={() => setModal(null)} existing={() => setModal("single")}/>}
    {modal && modal !== "add" && <ImportDialog mode={modal} classes={groups} classesKnown={!classes.loading && !!classes.data} initialClass={group} recovery={recovery} remember={remember} onSaved={() => setVersion(v => v + 1)} onClose={() => setModal(null)}/>}
  </main>;
}
function StudentDrawer({ row, group, owner, version, close }: { row: StudentRow; group: string; owner: string; version: number; close: () => void }) {
  return <Modal title="学生画像" className="student-drawer" onClose={close}>{row.local ? <ProfileContent row={row} group={group} owner={owner}/> : <AuthorizedProfile row={row} group={group} owner={owner} version={version}/>}</Modal>;
}
function AuthorizedProfile({ row, group, owner, version }: { row: StudentRow; group: string; owner: string; version: number }) {
  const [retry, setRetry] = useState(0);
  const detail = useRosterData<RosterStudent>("/teacher/roster/" + encodeURIComponent(row.id), version + retry);
  if (detail.loading) return <div className="student-drawer-body" role="status">正在读取学生资料…</div>;
  if (detail.error) return <div className="student-drawer-body"><Feedback>{detail.error}</Feedback><button onClick={() => setRetry(n => n + 1)}>重新读取学生详情</button></div>;
  if (!detail.data || detail.data.id !== row.id || !detail.data.classes.some(c => c.id === group)) return <div className="student-drawer-body"><p>该学生当前没有可查看的详情。</p><button onClick={() => setRetry(n => n + 1)}>重新读取学生详情</button></div>;
  return <ProfileContent row={{ ...row, display_name: detail.data.display_name, student_number: detail.data.student_number, classes: detail.data.classes }} group={group} owner={owner}/>;
}
function ProfileContent({ row, group, owner }: { row: StudentRow; group: string; owner: string }) {
  const [tab, setTab] = useState("overview");
  return <div className="student-drawer-body"><section className="student-identity"><h3>{personName(row.display_name)}</h3><p>{row.student_number} · {row.classes.map(c => classroomName(c.name)).join("、")}</p>{row.attention && <p className="management-attention">{row.attention}</p>}</section>
    <nav className="student-detail-tabs" aria-label="学生详情分区">{[["overview", "学习概况"], ["plan", "学习计划"], ["history", "历史计划"]].map(([id, title]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id!)}>{title}</button>)}</nav>
    {tab === "overview" ? <>
      <section><h3>学习统计</h3><dl className="profile-metrics"><div><dt>测验记录</dt><dd>{row.records.length}次</dd></div><div><dt>最近成绩</dt><dd>{row.score === null ? "暂无成绩" : row.score + "分"}</dd></div><div><dt>正确率</dt><dd>{row.rate === null ? "暂无数据" : row.rate + "%"}</dd></div></dl></section>
      <section><h3>障碍画像</h3>{row.radar ? <><p className="muted">障碍表现强度（0—100），越高越需关注</p>{row.radar.map((value, i) => <label className="profile-bar" key={i}><span>{["概念理解", "审题信息提取", "化学表述"][i]}</span><progress max={100} value={value}/><strong>{value}</strong></label>)}</> : <p>暂无诊断画像，待补充学习记录。</p>}</section>
      <section><h3>薄弱知识点</h3><p>{row.weak || "暂无诊断数据"}</p><p className="muted">{row.advice || "补充学习记录后再确定教学建议。"}</p></section>
      <section><h3>成绩趋势</h3>{row.records.length < 2 ? <p>趋势数据不足{row.records.length ? `，当前只有一次成绩：${row.records[0]!.score}分。` : "，暂无有效考试记录。"}</p> : <><svg role="img" aria-label="学生已有成绩趋势" viewBox="0 0 400 150"><polyline points={row.records.map((r, i) => `${35 + i * 320 / (row.records.length - 1)},${120 - r.score}`).join(" ")} fill="none" stroke="#0d7377" strokeWidth="3"/>{row.records.map((r, i) => <g key={r.id}><circle cx={35 + i * 320 / (row.records.length - 1)} cy={120 - r.score} r="4" fill="#0d7377"/><text x={35 + i * 320 / (row.records.length - 1)} y={108 - r.score} textAnchor="middle">{r.score}分</text><text x={35 + i * 320 / (row.records.length - 1)} y="145" textAnchor="middle">{r.title}</text></g>)}</svg><details><summary>查看成绩记录</summary>{row.records.map(r => <p key={r.id}>{r.date} · {r.title} · {r.score}分</p>)}</details></>}</section>
      <section><h3>活动记录</h3>{row.activity && <p>{row.activity} · 学习记录更新</p>}{row.records.map(r => <p key={r.id}>{r.date} · {r.title} · 成绩记录</p>)}{!row.activity && !row.records.length && <p>暂无活动记录。</p>}</section>
      {!row.local && <div className="local-actions"><Link className="button" to={`/teacher/overview?student=${encodeURIComponent(row.id)}&class=${encodeURIComponent(group)}`}>查看该学生学情</Link><Link className="button" to={`/teacher/plan?student=${encodeURIComponent(row.id)}&class=${encodeURIComponent(group)}`} state={{ returnTo: `/teacher/students?student=${encodeURIComponent(row.id)}&class=${encodeURIComponent(group)}` }}>查看学习计划</Link></div>}
    </> : <TeacherLearningPlan key={row.id + tab} owner={owner} student={row.id} name={personName(row.display_name)} historyOnly={tab === "history"}/>}
  </div>;
}
function AddStudent({ classes, group, students, state, save, close, existing }: { classes: Classroom[]; group: string; students: ManagedStudent[]; state: ManagementState; save: (s: ManagementState) => void; close: () => void; existing: () => void }) {
  const [tab, setTab] = useState("manual"), [classId, setClassId] = useState(group || classes[0]?.id || "");
  const [name, setName] = useState(""), [number, setNumber] = useState(""), [message, setMessage] = useState("");
  const invitation = state.invitations[classId];
  const valid = invitation && invitation.expires > Date.now();
  return <Modal title="添加学生" onClose={close}><div className="import-body"><nav className="student-detail-tabs" aria-label="添加方式"><button aria-pressed={tab === "manual"} onClick={() => { setTab("manual"); setMessage(""); }}>手动录入</button><button aria-pressed={tab === "invite"} onClick={() => { setTab("invite"); setMessage(""); }}>班级邀请码</button><button onClick={existing}>加入已有学生</button></nav>
    <label className="form-label">班级<select aria-label="添加学生班级" value={classId} onChange={e => { setClassId(e.target.value); setMessage(""); }}>{classes.map(c => <option key={c.id} value={c.id}>{classroomName(c.name)}</option>)}</select></label>
    {message && <p role="status" className="notice">{message}</p>}
    {tab === "manual" ? <form onSubmit={e => { e.preventDefault(); if (!name.trim()) { setMessage("请填写学生姓名。"); return; } if (!/^\d{8}$/.test(number)) { setMessage("请填写8位数字学号。"); return; } if (students.some(s => s.student_number === number)) { setMessage("该学号已存在，请勿重复添加。"); return; } const classroom = classes.find(c => c.id === classId); if (!classroom) { setMessage("请选择当前授权班级。"); return; } save({ ...state, students: [...state.students, { id: "local-student:" + crypto.randomUUID(), local: true, createdAt: new Date().toISOString(), display_name: name.trim(), student_number: number, classes: [classroom] }] }); setMessage("学生档案已添加。"); setName(""); setNumber(""); }}>
      <label className="form-label">学生姓名<input aria-label="学生姓名" value={name} maxLength={40} onChange={e => setName(e.target.value)}/></label><label className="form-label">学生学号<input aria-label="学生学号" value={number} maxLength={8} inputMode="numeric" placeholder="8位数字学号" onChange={e => setNumber(e.target.value)}/></label><button className="primary" type="submit">添加学生档案</button>
    </form> : <section className="invitation-card"><h3>{classroomName(classes.find(c => c.id === classId)?.name || "当前班级")}</h3>{invitation ? <><strong className="invitation-code">{invitation.code}</strong><p>有效期至：{new Date(invitation.expires).toLocaleString("zh-CN")} · {valid ? "有效" : "已过期"}</p><button disabled={!valid} onClick={async () => { try { await navigator.clipboard.writeText(invitation.code); setMessage("班级邀请码已复制。"); } catch { setMessage("复制失败，请手动选择邀请码复制。"); } }}>复制邀请码</button></> : <p>尚未生成班级邀请码。</p>}<button className="primary" onClick={() => { const value = crypto.getRandomValues(new Uint32Array(1))[0]!; save({ ...state, invitations: { ...state.invitations, [classId]: { code: value.toString(36).toUpperCase().padStart(7, "0").slice(-7), expires: Date.now() + 7 * 86400000 } } }); setMessage("班级邀请码已生成，有效期7天。"); }}>生成班级邀请码</button></section>}
  </div></Modal>;
}
