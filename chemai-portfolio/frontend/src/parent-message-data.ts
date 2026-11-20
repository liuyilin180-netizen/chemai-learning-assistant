import type { FamilyChild } from "./ParentFamily";
import { isSavedParentReport, parentReportData, reportScope, reportStorageKey, validReportPeriod, type ReportPeriod } from "./parent-report-data";

export type ParentMessage = {
  id: string; childId: string; title: string; text: string; type: string; time: string | null;
  report?: { childId: string; period: ReportPeriod };
};
// Fixed presentation entries, never assigned to an account child by matching names.
const messages: readonly ParentMessage[] = [
  { id: "report", childId: "local:小禾", title: "化学学习周报（9.1—9.7）", text: "本期学习情况已整理，可查看知识点表现与学习建议。", type: "学习报告", time: "2025-09-08T08:00:00+08:00", report: { childId: "local:小禾", period: "2025-09-01" } },
  { id: "plan", childId: "local:小禾", title: "本周学习计划提醒", text: "建议回顾电子转移与摩尔质量，按计划完成练习并整理错题。", type: "学习提醒", time: "2025-09-08T09:00:00+08:00" },
  { id: "notice", childId: "local:小禾", title: "家庭配合建议", text: "先听孩子说明解题思路，再一起核对题设条件，帮助形成稳定的学习节奏。", type: "系统通知", time: "2025-09-09T18:00:00+08:00" },
];
export const parentMessageIds = new Set(messages.map(m => m.id));
export const parentMessagesFor = (childId: string) => messages.filter(m => m.childId === childId);
export const messageStoreKey = (owner: string, childId: string) => `chemai:parent-messages:${owner}:${childId}`;
export function linkedMessagePeriod(owner: string, child: FamilyChild, message: ParentMessage): ReportPeriod | null {
  const ref = message.report;
  if (!ref || message.childId !== child.id || ref.childId !== child.id || !validReportPeriod(ref.period)) return null;
  const base = parentReportData(child.localId, ref.period);
  if (!base.submitted) return null;
  const scope = reportScope(child.id, base);
  const saved = JSON.parse(sessionStorage.getItem(reportStorageKey(owner, scope)) || "null");
  if (saved && (!isSavedParentReport(saved, owner, scope, base) || saved.report.submitted <= 0)) return null;
  return ref.period;
}
export function messageTime(time: string | null) {
  return time && Number.isFinite(Date.parse(time)) ? new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(time)) : "时间暂缺";
}
