import { Link } from "react-router-dom";
import { useRosterData } from "./roster-api";
import { personName } from "./presentation";
export function PaperGradingRecords({ version = 0 }: { version?: number }) {
  const r = useRosterData<{ items: { id: string; source_kind?: string; title: string; student_name: string; student_number: string; grade_version: number; processing_stage?: string; processing_reason?: string }[] }>("/teacher/grading", version);
  const stages: Record<string, string> = { grading: "待批改", review: "需人工复核", publish: "待发布", published: "已发布" };
  const rows = r.data?.items.filter(a => a.source_kind === "paper") || [];
  return <section className="panel"><h2>纸质答卷批改记录</h2>{r.loading ? <p role="status">正在读取纸质答卷…</p> : r.error ? <p role="alert">{r.error}</p> : <>{rows.map(a => <Link className="paper-answer" key={a.id} state={{ gradingReturnTo: "/teacher/grading/upload" }} to={"/teacher/grading/" + a.id}><b>{personName(a.student_name)} · {a.title}</b><p>{a.student_number} · {a.grade_version ? `已发布v${a.grade_version}` : stages[a.processing_stage || "grading"] || "待核对"}</p><p>{a.processing_reason || "查看原答、评分与校正来源"}</p></Link>)}{!rows.length && <p>暂无已录入的纸质答卷。</p>}</>}</section>;
}
