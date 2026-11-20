export type Correction = { barrier: number | null; note: string; version: number; at: string };
export type Corrections = Record<string, Correction>;
export const diagnosisKey = (owner: string, group: string, exam: string) => `chemai:diagnosis:${owner}:${group}:${exam}`;
export function readCorrections(owner: string, group: string, exam: string): Corrections {
  try {
    const value = JSON.parse(sessionStorage.getItem(diagnosisKey(owner, group, exam)) || "{}");
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, Correction] => {
      const c = entry[1] as Correction;
      return !!c && (c.barrier === null || [0, 1, 2].includes(c.barrier)) && typeof c.note === "string" && typeof c.at === "string" && Number.isInteger(c.version);
    }));
  } catch { return {}; }
}
export function invalidateStudentDrafts(owner: string, student: string) {
  for (const key of Object.keys(sessionStorage)) {
    if (key !== `chemai:student-plan:${owner}:${student}` && !key.startsWith(`chemai:targeted-exercise:${owner}:${student}:`)) continue;
    try {
      const value = JSON.parse(sessionStorage.getItem(key) || "null");
      if (key.startsWith("chemai:student-plan:") && value?.draft) value.draft = { ...value.draft, needsReview: true };
      else if (value) value.needsReview = true;
      if (value) sessionStorage.setItem(key, JSON.stringify(value));
    } catch { /* Invalid local records cannot become confirmed work. */ }
  }
}
