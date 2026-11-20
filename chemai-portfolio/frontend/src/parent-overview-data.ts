// Fixed presentation records belong only to the explicitly local child.
type LearningRecord = { date: string; submitted: number; judged: number; correct: number; text: string };
export const parentLearningRecords: readonly LearningRecord[] = [
  { date: "2026-11-02", submitted: 12, judged: 12, correct: 9, text: "完成氧化还原反应练习，回顾电子转移方向。" },
  { date: "2026-11-04", submitted: 8, judged: 8, correct: 6, text: "完成物质的量练习，整理单位换算。" },
  { date: "2026-11-06", submitted: 12, judged: 12, correct: 9, text: "回顾本周错题，核对反应条件。" },
  { date: "2026-11-09", submitted: 8, judged: 8, correct: 6, text: "完成氧化还原反应练习。" },
  { date: "2026-11-10", submitted: 8, judged: 8, correct: 6, text: "完成物质的量练习，回顾守恒关系。" },
  { date: "2026-11-11", submitted: 8, judged: 8, correct: 6, text: "完成化学平衡练习，整理反应条件。" },
];
const day = 86400000;
export function overviewStats(records: readonly LearningRecord[], now = new Date()) {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * day;
  const iso = (date: number) => new Date(date).toISOString().slice(0, 10);
  const eligible = records.filter(r => r.date <= iso(today));
  const week = eligible.filter(r => r.date >= iso(monday));
  const sum = (rows: readonly LearningRecord[], key: "submitted" | "judged" | "correct") => rows.reduce((n, r) => n + r[key], 0);
  const dates = new Set(eligible.filter(r => r.submitted > 0).map(r => r.date));
  let streak = 0;
  for (let cursor = today; dates.has(iso(cursor)); cursor -= day) streak++;
  const judged = sum(week, "judged"), correct = sum(week, "correct");
  return { start: iso(monday), end: iso(monday + 6 * day), submitted: sum(week, "submitted"), judged, correct,
    rate: judged ? `${Math.round(correct / judged * 100)}%` : "—", streak, total: sum(eligible, "submitted"),
    activity: [...eligible].sort((a, b) => b.date.localeCompare(a.date)), cutoff: eligible.map(r => r.date).sort().at(-1) || null };
}
