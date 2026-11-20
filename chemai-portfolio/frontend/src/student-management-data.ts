import { readCorrections } from "./diagnosis-data";
import type { Period } from "./class-overview-data";
import type { Classroom, RosterStudent } from "./roster-types";
import { bindProfiles, overviewModel, periods, type OverviewRow, type Slots } from "./class-overview-data";

export type ManagedStudent = RosterStudent & { local?: boolean; createdAt?: string };
export type StudentRow = OverviewRow & { local?: boolean; activity: string | null; radar: number[] | null };
export type Invitation = { code: string; expires: number };
export type ManagementState = { students: ManagedStudent[]; invitations: Record<string, Invitation> };
export const emptyManagement = (): ManagementState => ({ students: [], invitations: {} });
export function readManagement(key: string): ManagementState {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || "null");
    if (!value || !Array.isArray(value.students)) return emptyManagement();
    return {
      students: value.students.filter((s: ManagedStudent) => s?.local === true && typeof s.id === "string" && s.id.startsWith("local-student:") && typeof s.display_name === "string" && typeof s.student_number === "string" && Array.isArray(s.classes) && s.classes.every(c => typeof c.id === "string" && typeof c.name === "string")),
      invitations: Object.fromEntries(Object.entries(value.invitations || {}).filter((entry): entry is [string, Invitation] => !!entry[1] && typeof (entry[1] as Invitation).code === "string" && Number.isFinite((entry[1] as Invitation).expires))),
    };
  } catch { return emptyManagement(); }
}
const fixedActivity: Record<string, string> = { "92": "2026-10-31 09:20", "54": "2026-10-30 18:20", "58.5": "2026-10-28 19:10", "73.5": "2026-10-29 16:30", "52.5": "2026-10-27 20:00", "66": "2026-10-20 18:10" };
const fixedRadar = [[82, 40, 28], [35, 78, 32], [30, 42, 76]];
export function managementRows(owner: string, classes: Classroom[], students: ManagedStudent[], selectedClass: string, period: Period = periods[0], exam = "monthly") {
  const scopes = new Map<string, OverviewRow[]>();
  const writes: { key: string; value: Slots }[] = [];
  for (const group of classes) {
    const members = students.filter(s => !s.local && s.classes.some(c => c.id === group.id));
    const key = `chemai:class-overview:${owner}:${group.id}:profiles`;
    let saved: Slots = {};
    try { const value = JSON.parse(sessionStorage.getItem(key) || "{}"); if (value && typeof value === "object") saved = value; } catch { /* Use valid available records only. */ }
    const slots = bindProfiles(saved, members);
    if (JSON.stringify(saved) !== JSON.stringify(slots)) writes.push({ key, value: slots });
    scopes.set(group.id, overviewModel(members, slots, period, readCorrections(owner, group.id, exam)).rows);
  }
  const rows: StudentRow[] = students.map(s => {
    const group = selectedClass || s.classes.find(c => classes.some(a => a.id === c.id))?.id || "";
    const record = scopes.get(group)?.find(r => r.id === s.id);
    return { ...s, ...(record || { score: null, rate: null, weak: null, review: null, advice: null, barrier: null, attention: "", records: [] }), activity: record?.score == null ? null : fixedActivity[String(record.score)] || null, radar: record?.barrier == null ? null : fixedRadar[record.barrier]! };
  });
  return { rows, writes };
}
export function barrierLabel(row: StudentRow) { return row.barrier === null ? "待诊断" : ["概念理解障碍", "审题信息提取障碍", "化学表述障碍"][row.barrier]!; }
export function filterStudents(rows: StudentRow[], query: string, group: string, barrier: string) {
  return rows.filter(r => (!group || r.classes.some(c => c.id === group)) && (!query.trim() || (r.display_name + r.student_number).includes(query.trim())) && (!barrier || (barrier === "pending" ? r.barrier === null : String(r.barrier) === barrier)));
}
