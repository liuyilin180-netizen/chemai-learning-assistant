import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "./auth";
import { useRosterData } from "./Roster";
import { useClassRoster } from "./teacher-scope";
import type { Classroom, RosterStudent } from "./roster-types";
import { classroomName, personName } from "./presentation";
import { bindProfiles, overviewModel, periods, reportHtml, type OverviewRow, type Period, type ReportSnapshot, type Slots, type Warning, type WarningAction } from "./class-overview-data";
import "./class-overview.css";
import { readCorrections } from "./diagnosis-data";

const emptyStudents: RosterStudent[] = [];
function readLocal<T>(key: string, validate: (value: unknown) => T): T {
  try { return validate(JSON.parse(sessionStorage.getItem(key) || "null")); }
  catch { return validate(null); }
}
const slotsValue = (value: unknown): Slots => bindProfiles(value && typeof value === "object" ? value as Slots : {}, []);
function actionsValue(value: unknown): Record<string, WarningAction> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, WarningAction] => {
    const action = entry[1] as WarningAction;
    return !!action && ["processed", "ignored"].includes(action.state) && typeof action.note === "string" && typeof action.at === "string";
  }));
}
function useLocalRecord<T>(key: string, validate: (value: unknown) => T) {
  const [state, setState] = useState(() => ({ key, value: readLocal(key, validate) }));
  const value = state.key === key ? state.value : readLocal(key, validate);
  useEffect(() => { setState({ key, value: readLocal(key, validate) }); }, [key, validate]);
  const save = (next: T) => {
    setState({ key, value: next });
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep the current page usable. */ }
  };
  return [value, save] as const;
}
function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); return () => ref.current?.close(); }, []);
  return <dialog ref={ref} className="overview-modal" aria-label={title} onCancel={e => { e.preventDefault(); close(); }}><header><h2>{title}</h2><button aria-label={`关闭${title}`} onClick={close}>×</button></header>{children}</dialog>;
}
export class ChartBoundary extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return <section className="panel overview-chart" aria-label={this.props.title}><h2>{this.props.title}</h2>{this.state.failed ? <><p role="alert">此统计图加载失败，其他区域仍可查看。</p><button onClick={() => this.setState({ failed: false })}>重试{this.props.title}</button></> : this.props.children}</section>;
  }
}
function ErrorChart({ values }: { values: ReturnType<typeof overviewModel>["errors"] }) {
  return values.length ? <><p className="muted">关联题目错误率，非掌握率 · 按错误率倒序</p><div className="overview-error-bars">{values.map(x => <div key={x.name}><span>{x.name}</span><div><i style={{ width: `${x.value}%` }}/></div><strong>{x.value}%</strong></div>)}</div></> : <p>当前范围暂无知识点统计。</p>;
}
function BarrierChart({ model }: { model: ReturnType<typeof overviewModel> }) {
  return model.classified ? <><p className="muted">N={model.classified}，按每名学生的主导障碍分类，不重复计数</p><div className="overview-barrier-band" aria-hidden="true">{model.barriers.map((x, i) => <i className={`barrier-${i}`} style={{ width: `${100 * x.count / model.classified}%` }} key={x.name}/>)}</div><ul className="overview-barrier-list">{model.barriers.map(x => <li key={x.name}><span>{x.name}</span><b>{x.count}人 · {(100 * x.count / model.classified).toFixed(1)}%</b></li>)}</ul>{model.scored > model.classified && <p className="muted">另有{model.scored - model.classified}名学生暂无诊断依据，不纳入分布。</p>}</> : <p>当前范围暂无诊断数据，不能据此判断障碍分布。</p>;
}
function TrendChart({ model }: { model: ReturnType<typeof overviewModel> }) {
  if (model.trend.length < 2) return <><p className="overview-state">{model.trend.length ? "仅单次考试，趋势数据不足" : "当前范围暂无考试数据"}</p>{model.trend.map(x => <p key={x.id}>{x.title} · {x.mean}分 · {x.count}人</p>)}<p className="muted">至少两次有效考试才能形成成绩走势。</p></>;
  const points = model.trend.map((x, i) => ({ ...x, x: 45 + i * 410 / Math.max(1, model.trend.length - 1), y: 145 - (x.mean || 0) * 1.2 }));
  return <><p className="muted">均分（满分100分） · 各场次按有效成绩人数统计</p><svg role="img" aria-label="历次考试均分走势" viewBox="0 0 500 175"><title>历次考试均分走势</title>{[0, 50, 100].map(n => <g key={n}><line x1="35" x2="475" y1={145 - n * 1.2} y2={145 - n * 1.2} stroke="#e1e8ee"/><text x="4" y={150 - n * 1.2}>{n}</text></g>)}<polyline points={points.map(x => `${x.x},${x.y}`).join(" ")} fill="none" stroke="#0d7377" strokeWidth="3"/>{points.map(x => <g key={x.id}><circle cx={x.x} cy={x.y} r="5" fill="#0d7377"/><text x={x.x} y={x.y - 12} textAnchor="middle">{x.mean}分</text><text x={x.x} y="170" textAnchor="middle">{x.title}</text></g>)}</svg><details><summary>查看趋势数值</summary>{model.trend.map(x => <p key={x.id}>{x.date} · {x.title} · {x.mean}分（{x.count}人）</p>)}</details></>;
}
function OverviewLoading({ text }: { text: string }) {
  return <section className="panel overview-loading" role="status"><p>{text}</p><div className="overview-skeleton" aria-hidden="true"><i/><i/><i/></div></section>;
}
function ReportContent({ snapshot }: { snapshot: ReportSnapshot }) {
  const { model, period } = snapshot;
  return <article className="overview-report">
    <h3>{snapshot.className} · 班级学情报告</h3><p>{period.label}：{period.start}—{period.end}</p>
    <h3>总体概况</h3><p>考试{model.examCount}次 · 需关注{model.attention.length}人 · 班级{model.total}人 · 最近均分{model.mean === null ? "暂无数据" : model.mean + "分"}</p>
    <p>成绩覆盖{model.scored}/{model.total}人；诊断覆盖{model.classified}/{model.scored}名有成绩学生。</p>
    <h3>核心薄弱知识点</h3>{model.errors.length ? <ul>{model.errors.map(x => <li key={x.name}>{x.name} · 错误率{x.value}%</li>)}</ul> : <p>暂无知识点统计。</p>}
    <h3>主导认知障碍</h3>{model.classified ? <ul>{model.barriers.map(b => <li key={b.name}>{b.name} · {b.count}人</li>)}</ul> : <p>暂无诊断数据。</p>}
    <h3>考试趋势</h3>{model.trend.length < 2 && <p>单次考试或暂无考试，趋势数据不足。</p>}<ul>{model.trend.map(t => <li key={t.id}>{t.title}（{t.date}） · {t.mean}分 · {t.count}人</li>)}</ul>
    <h3>教学建议</h3><p>{model.attention.length ? "优先核对关注学生的原答和失分原因，围绕高频薄弱知识点安排讲评与后续练习。" : "当前范围没有重点关注条目；结合后续有效记录继续跟踪。"}</p>
    <h3>学生明细</h3><div className="overview-table-scroll"><table><thead><tr><th>学生</th><th>学号</th><th>成绩</th><th>正确率</th><th>薄弱知识点</th><th>复核状态</th><th>教学建议</th></tr></thead><tbody>{model.rows.map(r => <tr key={r.id}><td>{personName(r.display_name)}</td><td>{r.student_number}</td><td>{r.score === null ? "暂无成绩" : r.score + "分"}</td><td>{r.rate === null ? "—" : r.rate + "%"}</td><td>{r.weak || "暂无诊断"}</td><td>{r.review || "待补充"}</td><td>{r.advice || "先补充有效记录"}</td></tr>)}</tbody></table></div>
    <h3>预警处置</h3><p>待处理{model.warnings.filter(w => !snapshot.actions[w.id]).length}条，已处理或忽略{model.warnings.filter(w => snapshot.actions[w.id]).length}条。</p><ul>{model.warnings.map(w => <li key={w.id}>{personName(w.name)} · {w.kind}：{w.basis}；{snapshot.actions[w.id] ? <>{snapshot.actions[w.id]!.state === "processed" ? "已处理" : "已忽略"}；备注：{snapshot.actions[w.id]!.note || "未填写"}</> : "待处理"}</li>)}</ul>
  </article>;
}

export function ClassOverview({ reportOnly = false }: { reportOnly?: boolean }) {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [version, setVersion] = useState(0);
  const classes = useRosterData<{ items: Classroom[] }>("/teacher/classes", version);
  const group = params.get("class") || classes.data?.items?.[0]?.id || "";
  const selectedClass = classes.data?.items?.find(c => c.id === group);
  const period = periods.find(p => p.id === params.get("period")) || periods[0];
  const roster = useClassRoster(selectedClass ? group : "", version);
  const students = roster.data?.items || emptyStudents;
  const storage = `chemai:class-overview:${user?.id}:${group}`;
  const [slots, saveSlots] = useLocalRecord(storage + ":profiles", slotsValue);
  const bindings = useMemo(() => bindProfiles(slots, students), [slots, students]);
  useEffect(() => { if (JSON.stringify(bindings) !== JSON.stringify(slots)) saveSlots(bindings); }, [bindings, slots]);
  const model = useMemo(() => overviewModel(students, bindings, period, readCorrections(user!.id, group, "monthly")), [students, bindings, period]);
  const [actions, saveActions] = useLocalRecord(storage + ":warnings", actionsValue);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("score-desc");
  const [page, setPage] = useState(1);
  const [warningTab, setWarningTab] = useState("pending");
  const [warning, setWarning] = useState<Warning | null>(null);
  const [note, setNote] = useState("");
  const [detail, setDetail] = useState<string | null>(params.get("student"));
  const [report, setReport] = useState<ReportSnapshot | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => { setDetail(params.get("student")); setWarning(null); setReport(null); setQuery(""); setPage(1); setNotice(""); }, [group, period.id, params.get("student")]);
  useEffect(() => { const refresh = () => { setVersion(v => v + 1); setReport(null); setWarning(null); }; window.addEventListener("focus", refresh); return () => window.removeEventListener("focus", refresh); }, []);
  const className = classroomName(selectedClass?.name || "当前班级");
  const scopeLabel = `${className} · ${period.start}—${period.end}`;
  const snapshot = (): ReportSnapshot => JSON.parse(JSON.stringify({ className, period, model, actions }));
  const openReport = () => { setReport(snapshot()); setWarning(null); setDetail(null); setNotice(""); };
  const download = (value: ReportSnapshot) => {
    try {
      const blob = new Blob([reportHtml(value)], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = url;
      anchor.download = `${value.className}-${value.period.start}-${value.period.end}-学情报告.html`.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
      document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("HTML报告已生成，请查看浏览器下载记录。");
    } catch { setNotice("HTML报告生成失败，请保留当前范围并重试。"); }
  };
  const retry = () => { setVersion(v => v + 1); setReport(null); };
  if (classes.loading) return <OverviewLoading text="正在读取班级学情…"/>;
  if (classes.error) return <section className="panel"><p role="alert">{classes.status === 401 || classes.status === 403 ? "无此班级教研学情查看权限。" : classes.error}</p><button onClick={retry}>重新读取班级</button></section>;
  if (!classes.data?.items?.length) return <section className="panel"><h2>暂无授权班级</h2><p>当前身份没有可查看的班级学情。</p></section>;
  if (!selectedClass) return <section className="panel"><h2>无此班级教研学情查看权限</h2><button onClick={() => setParams({ class: classes.data!.items[0]!.id, period: period.id })}>返回授权班级</button></section>;
  const loading = roster.loading;
  const pending = model.warnings.filter(w => !actions[w.id]);
  const history = model.warnings.filter(w => actions[w.id]);
  const selectedWarnings = warningTab === "pending" ? pending : history;
  const filtered = model.rows.filter(r => (r.display_name + r.student_number).includes(query.trim())).sort((a, b) => {
    if (sort === "attention" && !!a.attention !== !!b.attention) return a.attention ? -1 : 1;
    if (a.score === null || b.score === null) return a.score === b.score ? a.student_number.localeCompare(b.student_number) : a.score === null ? 1 : -1;
    return sort === "score-asc" ? a.score - b.score : b.score - a.score;
  });
  const pages = Math.max(1, Math.ceil(filtered.length / 10));
  const currentPage = Math.min(page, pages);
  const selectedStudent: OverviewRow | undefined = model.rows.find(r => r.id === detail);
  const navigateScope = (classId: string, chosen: Period) => setParams({ class: classId, period: chosen.id });
  return <div className="class-overview">
    <section className="panel overview-toolbar" aria-label="学情统计范围"><div className="overview-filters"><label>班级<select aria-label="班级" value={group} onChange={e => navigateScope(e.target.value, period)}>{classes.data.items.map(c => <option key={c.id} value={c.id}>{classroomName(c.name)}</option>)}</select></label><label>时间范围<select aria-label="时间范围" value={period.id} onChange={e => navigateScope(group, periods.find(p => p.id === e.target.value)!)}>{periods.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label></div><p className="muted">统计范围：{period.start}—{period.end} · 截至2026-10-31</p><div className="local-actions"><button className="primary" disabled={loading || !!roster.error || !model.examCount} onClick={openReport}>报告预览／导出</button>{reportOnly && <button disabled={!model.examCount} onClick={() => download(snapshot())}>下载HTML报告</button>}</div></section>
    {notice && <p role="status" className="notice">{notice}</p>}
    {loading ? <OverviewLoading text="正在读取所选班级资料…"/> : roster.error ? <section className="panel"><p role="alert">{roster.status === 403 ? "无此班级教研学情查看权限。" : roster.error}</p><button onClick={retry}>重新读取学情</button></section> : !students.length ? <section className="panel"><h2>当前班级暂无可查看的学生</h2><Link className="button" to="/teacher/students">查看学生管理</Link></section> : <>
      {!model.examCount && <section className="panel"><h2>当前范围暂无考试数据</h2><p>请更换时间范围；无成绩不会显示为0分。</p></section>}
      {reportOnly ? <section className="panel"><ReportContent snapshot={snapshot()}/></section> : <>
        <div className="overview-kpis">{[["考试次数", model.examCount + "次"], ["需关注学生", model.attention.length + "人"], ["班级人数", model.total + "人"], ["最近均分", model.mean === null ? "暂无数据" : model.mean + "分"]].map(([label, value]) => <section className="panel" key={label}><span>{label}</span><strong>{value}</strong></section>)}</div>
        <p className="overview-coverage">成绩覆盖{model.scored}/{model.total}人；仅按已有有效记录统计，未覆盖学生不补成绩。</p>
        <div className="overview-charts"><ChartBoundary title="高频失分知识点（Top 5）" key={scopeLabel + "errors"}><ErrorChart values={model.errors}/></ChartBoundary><ChartBoundary title="主导认知障碍分布" key={scopeLabel + "barriers"}><BarrierChart model={model}/></ChartBoundary><ChartBoundary title="历次考试成绩走势" key={scopeLabel + "trend"}><TrendChart model={model}/></ChartBoundary></div>
        <section className="panel"><div className="overview-section-heading"><h2>重点关注学生</h2><span>共{model.attention.length}人，最多展示5名</span></div><div className="overview-attention">{model.attention.slice(0, 5).map(r => <article key={r.id}><h3>{personName(r.display_name)} <small>{r.score}分</small></h3><p>{r.attention}</p><Link className="button" to={`/teacher/students?student=${encodeURIComponent(r.id)}&class=${encodeURIComponent(group)}`}>查看学生详情</Link></article>)}</div>{!model.attention.length && <p>当前范围暂无需重点关注的学生。</p>}</section>
        <section className="panel" aria-label="学情预警"><div className="overview-section-heading"><h2>学情预警</h2><span>{pending.length}条待处理</span></div><nav className="workspace-tabs" aria-label="预警分类"><button aria-pressed={warningTab === "pending"} onClick={() => setWarningTab("pending")}>待处理（{pending.length}）</button><button aria-pressed={warningTab === "history"} onClick={() => setWarningTab("history")}>处理历史（{history.length}）</button></nav>{selectedWarnings.map(w => <article className="overview-warning" key={w.id}><div><h3>{personName(w.name)} · {w.kind}</h3><p>{w.basis}</p><small>触发时间：{w.at}</small>{actions[w.id] && <p>{actions[w.id]!.state === "processed" ? "已处理" : "已忽略"} · {actions[w.id]!.at} · 备注：{actions[w.id]!.note || "未填写"}</p>}</div><button onClick={() => { setWarning(w); setNote(actions[w.id]?.note || ""); setNotice(""); }}>{actions[w.id] ? "查看处置记录" : "查看预警详情"}</button></article>)}{!selectedWarnings.length && <p>{warningTab === "pending" ? "当前范围暂无待处理预警。" : "当前范围暂无处置历史。"}</p>}</section>
        <section className="panel"><h2>班级学生完整成绩与作答名册</h2><p className="muted">{scopeLabel} · 教师授权内查看</p><div className="overview-filters"><label>搜索学生<input aria-label="搜索学生" placeholder="姓名或学号" value={query} onChange={e => { setQuery(e.target.value); setPage(1); }}/></label><label>排序<select aria-label="学生明细排序" value={sort} onChange={e => { setSort(e.target.value); setPage(1); }}><option value="score-desc">成绩降序</option><option value="score-asc">成绩升序</option><option value="attention">优先关注薄弱生</option></select></label></div><div className="overview-table-scroll"><table><thead><tr><th>学号</th><th>姓名</th><th>最近成绩</th><th>正确率</th><th>薄弱知识点</th><th>复核状态</th><th>关注状态</th><th>教学建议</th><th>操作</th></tr></thead><tbody>{filtered.slice((currentPage - 1) * 10, currentPage * 10).map(r => <tr key={r.id}><td>{r.student_number}</td><td>{personName(r.display_name)}</td><td>{r.score === null ? "暂无成绩" : r.score + "分"}</td><td>{r.rate === null ? "—" : r.rate + "%"}</td><td>{r.weak || "暂无诊断"}</td><td>{r.review || "待补充"}</td><td>{r.score === null ? "暂无依据" : r.attention ? "需关注" : "常规跟踪"}</td><td>{r.advice || "先补充有效记录"}</td><td><button onClick={() => setDetail(r.id)}>查看详情</button></td></tr>)}</tbody></table></div>{!filtered.length && <p>没有符合条件的学生。</p>}<div className="overview-pagination"><button disabled={currentPage <= 1} onClick={() => setPage(p => p - 1)}>上一页</button><span>第{currentPage}/{pages}页 · 共{filtered.length}人</span><button disabled={currentPage >= pages} onClick={() => setPage(p => p + 1)}>下一页</button></div></section>
      </>}
    </>}
    {warning && <Modal title="处置学情预警" close={() => setWarning(null)}><h3>{personName(warning.name)} · {warning.kind}</h3><p>{warning.basis}</p><p>班级：{className} · 学号：{warning.number} · 触发：{warning.at}</p>{actions[warning.id] ? <><p>{actions[warning.id]!.state === "processed" ? "已处理" : "已忽略"}</p><p>处置时间：{actions[warning.id]!.at}</p><p>备注：{actions[warning.id]!.note || "未填写"}</p></> : <><label>跟进备注<textarea aria-label="预警跟进备注" maxLength={1000} rows={4} value={note} onChange={e => setNote(e.target.value)}/></label><div className="local-actions">{[["processed", "标记已处理"], ["ignored", "忽略此预警"]].map(([state, label]) => <button key={state} onClick={() => { saveActions({ ...actions, [warning.id]: { state: state as "processed" | "ignored", note, at: new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) } }); setWarning(null); setNotice(state === "processed" ? "已标记为已处理。" : "已忽略并归入历史。"); }}>{label}</button>)}</div></>}</Modal>}
    {selectedStudent && <Modal title="学生学情详情" close={() => setDetail(null)}><h3>{personName(selectedStudent.display_name)}</h3><p>{className} · {selectedStudent.student_number} · {period.start}—{period.end}</p><p>当前薄弱点：{selectedStudent.weak || "暂无诊断"}</p>{selectedStudent.records.length ? selectedStudent.records.map(r => <p key={r.id}>{r.date} · {r.title} · {r.score}分 · 正确率{r.rate}%</p>) : <p>当前范围暂无该学生成绩。</p>}<p>{selectedStudent.advice || "先补充有效记录，再确定教学建议。"}</p><div className="local-actions"><Link className="button" to={`/teacher/students?student=${encodeURIComponent(selectedStudent.id)}&class=${encodeURIComponent(group)}`}>查看学生基础资料</Link><Link className="button" to={`/teacher/plan?student=${encodeURIComponent(selectedStudent.id)}&class=${encodeURIComponent(group)}`} state={{ returnTo: `/teacher/overview?student=${encodeURIComponent(selectedStudent.id)}&class=${encodeURIComponent(group)}&period=${encodeURIComponent(period.id)}` }}>查看学习计划</Link></div></Modal>}
    {report && <Modal title="班级学情报告预览" close={() => setReport(null)}><ReportContent snapshot={report}/><div className="local-actions"><button className="primary" onClick={() => download(report)}>下载HTML报告</button><button onClick={() => setNotice("Word导出暂未提供，可下载HTML报告。")}>Word（暂未提供）</button></div>{notice && <p role="status">{notice}</p>}</Modal>}
  </div>;
}
