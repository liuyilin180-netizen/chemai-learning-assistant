import { overviewStats, parentLearningRecords } from "./parent-overview-data";

export type ReportPeriod = "current" | "2025-09-01" | "2025-09-08";
export type ReportTopic = { name: string; explanation: string; judged: number; correct: number };
export type ParentReportData = {
  start: string; end: string; cutoff: string | null; submitted: number; judged: number; correct: number;
  practiceCount: number; pendingReview: number | null; topics: ReportTopic[];
};
export type ReportContext = { owner: string; childId: string; childName: string; scope: string; period: ReportPeriod; label: string; report: ParentReportData };
export type SavedParentReport = { owner: string; scope: string; operationId: string; updatedAt: string; report: ParentReportData };
export function isSavedParentReport(value: unknown, owner: string, scope: string, base: ParentReportData): value is SavedParentReport {
  const s = value as SavedParentReport | null, r = s?.report;
  return !!s && s.owner === owner && s.scope === scope && typeof s.operationId === "string" && Number.isFinite(Date.parse(s.updatedAt)) && !!r && r.start === base.start && r.end === base.end && (r.cutoff === null || (typeof r.cutoff === "string" && r.cutoff >= r.start && r.cutoff <= r.end)) && Array.isArray(r.topics) && r.topics.every(t => !!t && typeof t.name === "string" && typeof t.explanation === "string" && Number.isInteger(t.judged) && t.judged > 0 && Number.isInteger(t.correct) && t.correct >= 0 && t.correct <= t.judged) && [r.submitted, r.judged, r.correct, r.practiceCount].every(n => Number.isInteger(n) && n >= 0) && (r.pendingReview === null || (Number.isInteger(r.pendingReview) && r.pendingReview >= 0)) && r.correct <= r.judged && r.judged <= r.submitted;
}
export const validReportPeriod = (value: unknown): value is ReportPeriod => ["current", "2025-09-01", "2025-09-08"].includes(String(value));
const explanations = ["关注电子转移与化合价变化。", "用物质的量联系微粒数、质量和体积。", "结合反应条件理解平衡如何变化。"];
const topics = (counts: [number, number][]): ReportTopic[] => counts.map(([judged, correct], i) => ({ name: ["氧化还原反应", "物质的量", "化学平衡"][i]!, explanation: explanations[i]!, judged, correct }));

export function parentReportData(localId: string | undefined, period: ReportPeriod, now = new Date()): ParentReportData {
  const week = overviewStats([], now);
  const start = period === "current" ? week.start : period;
  const end = period === "current" ? week.end : period === "2025-09-01" ? "2025-09-07" : "2025-09-14";
  const empty: ParentReportData = { start, end, cutoff: null, submitted: 0, judged: 0, correct: 0, practiceCount: 0, pendingReview: null, topics: [] };
  if (localId !== "小禾") return empty;
  // Existing September presentation percentages, with internally consistent integer counts.
  if (period !== "current") return { ...empty, cutoff: end, submitted: period === "2025-09-01" ? 25 : 30, judged: period === "2025-09-01" ? 25 : 30, correct: period === "2025-09-01" ? 18 : 24,
    practiceCount: period === "2025-09-01" ? 4 : 5, pendingReview: period === "2025-09-01" ? 3 : 2,
    topics: period === "2025-09-01" ? topics([[10, 7], [8, 6], [7, 5]]) : topics([[10, 8], [10, 8], [10, 8]]) };
  const stats = overviewStats(parentLearningRecords, now);
  const rows = parentLearningRecords.filter(r => r.date >= stats.start && r.date <= stats.end && stats.activity.some(a => a.date === r.date));
  const counts: [number, number][] = [[0, 0], [0, 0], [0, 0]];
  for (const row of rows) {
    const index = ["2026-11-02", "2026-11-09"].includes(row.date) ? 0 : ["2026-11-04", "2026-11-10"].includes(row.date) ? 1 : 2;
    counts[index]![0] += row.judged; counts[index]![1] += row.correct;
  }
  return { ...empty, cutoff: rows.map(r => r.date).sort().at(-1) || null, submitted: stats.submitted, judged: stats.judged, correct: stats.correct, practiceCount: rows.length, topics: topics(counts).filter(t => t.judged > 0) };
}
export const reportScope = (childId: string, report: ParentReportData) => `${childId}|${report.start}|${report.end}`;
export const reportStorageKey = (owner: string, scope: string) => `chemai:parent-report:${owner}:${scope}`;
export const reportQuestion = (context: ReportContext) => `请帮我解读${context.childName}在${context.label}的学习报告，并给出适合的家庭配合建议。`;
export function readReportPeriod(owner: string, childId: string): ReportPeriod {
  const value = JSON.parse(sessionStorage.getItem(`chemai:parent-report:${owner}:selection`) || "{}")?.[childId];
  return validReportPeriod(value) ? value : "current";
}
export function selectReportPeriod(owner: string, childId: string, period: ReportPeriod) {
  let saved: Record<string, unknown> = {};
  try { const value = JSON.parse(sessionStorage.getItem(`chemai:parent-report:${owner}:selection`) || "{}"); if (value && typeof value === "object" && !Array.isArray(value)) saved = value; } catch { /* A malformed selection can be replaced by a deliberate choice. */ }
  sessionStorage.setItem(`chemai:parent-report:${owner}:selection`, JSON.stringify({ ...saved, [childId]: period }));
  window.dispatchEvent(new Event("chemai:parent-report-change"));
}
