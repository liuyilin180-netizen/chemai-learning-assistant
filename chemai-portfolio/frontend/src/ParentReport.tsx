import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "./auth";
import { useParentFamily, type FamilyChild } from "./ParentFamily";
import { ParentFamilyGate } from "./ParentOverview";
import { childName } from "./presentation";
import { isSavedParentReport, parentReportData, readReportPeriod, reportScope, reportStorageKey, selectReportPeriod, validReportPeriod, type ParentReportData, type ReportContext, type ReportPeriod } from "./parent-report-data";
import "./parent-report.css";

type SavedReport = { owner: string; scope: string; operationId: string; updatedAt: string; report: ParentReportData };
type Operation = { owner: string; scope: string; operationId: string };
type UpdateState = "idle" | "busy" | "error" | "unknown";
function readSnapshot(key: string, owner: string, scope: string, base: ParentReportData): SavedReport | null {
  const saved = JSON.parse(sessionStorage.getItem(key) || "null");
  if (!saved) return null;
  if (!isSavedParentReport(saved, owner, scope, base)) throw new Error("已保存报告无法确认");
  return saved as SavedReport;
}
function readPending(key: string, owner: string, scope: string): Operation | null {
  const saved = JSON.parse(sessionStorage.getItem(key) || "null");
  if (!saved) return null;
  if (saved.owner !== owner || saved.scope !== scope || typeof saved.operationId !== "string") throw new Error("更新记录无法确认");
  return saved;
}

export function ParentReport({ legacyChild, parentChildName }: { legacyChild: string | null; parentChildName?: string }) {
  const { user } = useAuth(), family = useParentFamily();
  if (family && family.phase !== "ready") return <ParentFamilyGate />;
  const child = family ? family.child : legacyChild ? { id: `local:${legacyChild}`, name: childName(legacyChild), localId: legacyChild } : parentChildName ? { id: "account:unavailable", name: parentChildName } : null;
  if (!child) return <section className="panel"><h2>还没有可查看的学习报告</h2><p>请先绑定孩子，再查看学习周报。</p><Link className="button primary" to="/parent/binding">绑定孩子</Link></section>;
  return <ReportSelection key={`${user!.id}:${child.id}`} owner={user!.id} child={child}/>;
}
function ReportSelection({ owner, child }: { owner: string; child: FamilyChild }) {
  const [selection] = useState(() => { try { return { period: readReportPeriod(owner, child.id), error: "" }; } catch { return { period: "current" as ReportPeriod, error: "报告记录期未能读取，请重新选择。" }; } });
  const [period, setPeriod] = useState(selection.period), [error, setError] = useState(selection.error);
  const [viewedAt] = useState(() => new Date());
  useEffect(() => {
    const sync = () => { try { setPeriod(readReportPeriod(owner, child.id)); setError(""); } catch { setError("报告记录期未能读取，请重新选择。"); } };
    window.addEventListener("chemai:parent-report-change", sync);
    return () => window.removeEventListener("chemai:parent-report-change", sync);
  }, [owner, child.id]);
  const base = useMemo(() => parentReportData(child.localId, period, viewedAt), [child.localId, period, viewedAt]);
  const scope = reportScope(child.id, base);
  const control = <label className="parent-report-period">报告记录期<select aria-label="报告周期" value={period} onChange={e => {
    if (!validReportPeriod(e.target.value)) return;
    try { selectReportPeriod(owner, child.id, e.target.value); setPeriod(e.target.value); setError(""); } catch { setError("报告记录期未能保存，原选择保留，请重试。"); }
  }}><option value="current">本周（{parentReportData(undefined, "current", viewedAt).start}—{parentReportData(undefined, "current", viewedAt).end}）</option><option value="2025-09-01">2025年9月第1周（9.1—9.7）</option><option value="2025-09-08">2025年9月第2周（9.8—9.14）</option></select></label>;
  return <div className="parent-learning-report">{error && <p role="alert">{error}</p>}<ReportPanel key={scope} owner={owner} child={child} period={period} base={base} control={control} viewedAt={viewedAt}/></div>;
}
function ReportPanel({ owner, child, period, base, control, viewedAt }: { owner: string; child: FamilyChild; period: ReportPeriod; base: ParentReportData; control: ReactNode; viewedAt: Date }) {
  const family = useParentFamily();
  const scope = reportScope(child.id, base), key = reportStorageKey(owner, scope), pendingKey = key + ":pending";
  const [restored] = useState(() => {
    let record: SavedReport | null = null, pending: Operation | null = null, uncertain = false, error = "";
    try { pending = readPending(pendingKey, owner, scope); } catch { uncertain = true; error = "原更新记录暂时无法读取，请先核对结果。"; }
    try { record = readSnapshot(key, owner, scope, base); } catch { error = "本机报告记录暂时无法读取，原资料仍保留。"; }
    return { record, pending, uncertain, error };
  });
  const [record, setRecord] = useState(restored.record), [pending, setPending] = useState(restored.pending);
  const [phase, setPhase] = useState<UpdateState>(restored.pending || restored.uncertain ? "unknown" : restored.error ? "error" : "idle"), [message, setMessage] = useState(restored.error);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const report = record?.report || base;
  const context = useMemo<ReportContext>(() => ({ owner, childId: child.id, childName: child.name, scope, period, label: `${report.start}—${report.end}`, report }), [owner, child.id, child.name, scope, period, report]);
  const register = family?.registerReport;
  useEffect(() => register?.(context), [register, context]);
  const startUpdate = () => {
    if (phase === "busy" || phase === "unknown") return;
    const operation: Operation = { owner, scope, operationId: crypto.randomUUID() };
    try { sessionStorage.setItem(pendingKey, JSON.stringify(operation)); }
    catch { setPhase("error"); setMessage("更新未能开始，原报告仍保留。请检查浏览器存储后重试。"); return; }
    setPending(operation); setPhase("busy"); setMessage("");
    timer.current = setTimeout(() => {
      const next: SavedReport = { ...operation, updatedAt: new Date().toISOString(), report: base };
      try {
        sessionStorage.setItem(key, JSON.stringify(next));
        sessionStorage.removeItem(pendingKey);
        setRecord(next); setPending(null); setPhase("idle"); setMessage("学习报告已更新，资料截止日期保持原记录。");
      } catch { setPhase("unknown"); setMessage("更新结果暂未确认，原报告仍保留。请先检查原更新结果。"); }
    }, 350);
  };
  const checkUpdate = () => {
    try {
      const operation = pending || readPending(pendingKey, owner, scope);
      const found = readSnapshot(key, owner, scope, base);
      if (operation && found?.operationId === operation.operationId) {
        sessionStorage.removeItem(pendingKey); setRecord(found); setPending(null); setPhase("idle"); setMessage("已找到原更新记录，无需重复更新。");
      } else {
        sessionStorage.removeItem(pendingKey); setPending(null); setPhase("error"); setMessage("未找到本次更新记录，原报告仍保留，可以重试更新。");
      }
    } catch { setPhase("unknown"); setMessage("暂时无法核对原更新结果，请稍后再次检查。"); }
  };
  const hasData = report.submitted > 0;
  return <>
    <section className="panel parent-report-header"><h2>{child.name}的学习报告</h2><p>{child.name}{child.localId ? " · 高三(1)班" : ""}</p>{control}<div className="parent-report-dates"><p>统计范围：{report.start}—{report.end}</p><p>资料截止：{report.cutoff || "本期无记录"} · 北京时间</p><p>页面查看日期：{viewedAt.toLocaleDateString("zh-CN")}</p>{record && <p>报告更新于：{new Date(record.updatedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}（北京时间）</p>}</div></section>
    {hasData ? <>
      <section className="panel parent-report-summary"><h2>本期作答汇总</h2><div className="parent-report-metrics">{[["已提交练习", report.submitted, "题"], ["本期正确率", report.judged ? Math.round(report.correct / report.judged * 100) + "%" : "—", ""], ["练习次数", report.practiceCount, "次"], ["待复习题数", report.pendingReview ?? "—", report.pendingReview === null ? "" : "题"]].map(([name, value, unit]) => <div key={String(name)}><span>{name}</span><strong>{value}<small>{unit}</small></strong></div>)}</div><p className="parent-report-note">已确认判定{report.judged}题，其中正确{report.correct}题；待判定{report.submitted - report.judged}题不计入正确率。{report.pendingReview === null ? "暂无本期可核对的待复习题数。" : ""}</p></section>
      <section className="panel parent-report-topics"><h2>知识点作答表现</h2>{report.topics.length ? report.topics.map(t => <article key={t.name}><div className="parent-topic-label"><h3>{t.name}</h3><span>{t.correct}/{t.judged}题已判定正确</span></div><div className="parent-report-track" role="img" aria-label={`${t.name}：${t.correct}/${t.judged}题正确`}><i style={{ width: `${t.correct / t.judged * 100}%` }}/></div><p>{t.explanation}</p></article>) : <p>暂无可核对的知识点分布。</p>}<p className="parent-report-note">仅反映本期作答表现，不直接认定稳定掌握。</p></section>
      <section className="panel parent-report-characteristics"><h2>学习特点</h2><dl><div><dt>概念理解</dt><dd>可围绕本期知识点，听孩子说明概念之间的联系。</dd></div><div><dt>读题习惯</dt><dd>缺少完整过程记录，暂不作判断。</dd></div><div><dt>表达步骤</dt><dd>现有资料不足以判断解题表达是否完整。</dd></div></dl><p className="parent-report-note">暂无足够可比较的历史记录，不给出进步或退步结论。</p></section>
      <section className="panel parent-report-family"><h2>家庭配合建议</h2><ol><li>请孩子选一道仍有疑问的题，先说明已知条件和自己的思路。</li><li>一起约定简短的回顾时间，重点核对反应条件和推理依据。</li></ol></section>
    </> : <section className="panel parent-report-empty"><h2>暂无有效学习报告</h2><p>暂无可查看的学习报告。</p><p>当前孩子在所选记录期没有可核对资料，不展示分数、掌握度或比较结论。</p></section>}
    <section className="parent-report-actions" aria-label="报告操作"><button className="primary" onClick={startUpdate} disabled={phase === "busy" || phase === "unknown"}>{phase === "busy" ? "正在更新…" : phase === "error" ? "重试更新报告" : "更新学习报告"}</button><button onClick={() => window.dispatchEvent(new CustomEvent("chemai:parent-report-ai", { detail: context }))}>AI解读当前报告</button></section>
    {phase === "unknown" && <button className="parent-report-check" onClick={checkUpdate}>检查原更新结果</button>}
    {message && <p className="parent-report-feedback" role={phase === "error" || phase === "unknown" ? "alert" : "status"}>{message}</p>}
    <p className="parent-report-note">更新期间保留原内容，资料截止以已有记录为准。</p>
  </>;
}
