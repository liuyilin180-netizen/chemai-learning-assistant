import { Link } from "react-router-dom";
import { BookOpen, CalendarDays, CheckCheck, Flame, Sprout } from "lucide-react";
import { useParentFamily } from "./ParentFamily";
import { overviewStats, parentLearningRecords } from "./parent-overview-data";
import "./parent-overview.css";

export function ParentFamilyGate() {
  const family = useParentFamily();
  if (!family || family.phase === "ready") return null;
  if (family.phase === "loading") return <section className="panel parent-state" role="status">正在读取孩子信息…</section>;
  return <section className="panel parent-state">
    <h2>{family.phase === "invalid" ? "亲子关联已失效" : "暂时无法读取孩子信息"}</h2>
    <p role="alert">{family.error}</p>
    <div className="parent-state-actions">{family.phase === "invalid" && <Link className="button primary" to="/parent/binding">重新关联</Link>}
      <button onClick={family.retry}>{family.phase === "invalid" ? "核对关联状态" : "重新读取"}</button>
    </div>
    {family.phase === "invalid" && family.children.length > 0 && <label>选择其他已关联孩子<select aria-label="选择其他已关联孩子" defaultValue="" onChange={e => family.select(e.target.value)}><option value="" disabled>请选择孩子</option>{family.children.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
  </section>;
}

export function ParentOverview() {
  const family = useParentFamily();
  if (!family || family.phase !== "ready") return <ParentFamilyGate />;
  const child = family.child;
  if (!child) return <section className="panel parent-state"><Sprout size={32}/><h2>还没有绑定孩子</h2><p>输入孩子提供的绑定码，查看学习概况与周报。</p><Link className="button primary" to="/parent/binding">绑定孩子</Link></section>;
  const stats = overviewStats(child.localId === "小禾" ? parentLearningRecords : []);
  const metrics = [
    { Icon: BookOpen, label: "本周已提交练习", value: stats.submitted, unit: "题" },
    { Icon: CheckCheck, label: "本周正确率", value: stats.rate, unit: "" },
    { Icon: Flame, label: "连续学习天数", value: stats.streak, unit: "天" },
    { Icon: CalendarDays, label: "累计题量", value: stats.total, unit: "题" },
  ];
  return <div className="parent-overview-body">
    <section className="parent-overview-intro"><h2>{child.name}的学习概况</h2><p>本周范围：{stats.start}—{stats.end}</p><p className="muted">{stats.cutoff ? `资料统计截至 ${stats.cutoff} · 北京时间` : "暂无可用于统计的学习资料"}</p></section>
    <section className="parent-overview-metrics" aria-label="本周学习统计">{metrics.map(({Icon, label, value, unit}) => <article className="panel parent-overview-metric" key={label}><div><Icon size={19}/><span>{label}</span></div><strong>{value}<small>{unit}</small></strong></article>)}</section>
    <p className="parent-metric-caption">{stats.judged ? `本周已确认判定${stats.judged}题，其中正确${stats.correct}题；待判定题不计入正确率。` : "本周暂无有效判定，正确率暂不计算。"} 连续学习按截至今天连续有提交的日期计算。</p>
    {!stats.total && <section className="panel parent-empty"><h2>暂无学习资料</h2><p>有已提交的练习后，这里将呈现学习进展。暂无记录不代表没有学习。</p></section>}
    <section className="panel parent-traits"><h2>学习特点</h2><dl>
      <div><dt>概念理解</dt><dd>{stats.total ? "可结合氧化还原、物质的量与化学平衡练习，回顾关键概念。" : "资料不足，暂不作判断。"}</dd></div>
      <div><dt>读题习惯</dt><dd>缺少完整的解题过程记录，暂不作判断。</dd></div>
      <div><dt>表达步骤</dt><dd>可请孩子说明一道题的条件、依据和推理步骤。</dd></div>
    </dl><p className="muted">少量作答不能直接说明掌握程度，建议结合孩子的实际思路交流。</p></section>
    <section className="panel parent-activity"><h2>学习动态</h2>{stats.activity.length ? <ol>{stats.activity.slice(0, 4).map(r => <li key={r.date}><time dateTime={r.date}>{r.date}</time><p>{r.text}</p></li>)}</ol> : <p className="muted">暂无学习动态记录。</p>}</section>
    <section className="panel parent-family-advice"><h2>家庭配合建议</h2><ol><li>先听孩子说明解题思路，再一起核对题设和反应条件。</li><li>约定一次简短的错题回顾，给孩子留出完整表达的时间。</li></ol></section>
    <Link className="button parent-report-link" to="/parent/report">查看学习报告 <span aria-hidden="true">→</span></Link>
  </div>;
}
