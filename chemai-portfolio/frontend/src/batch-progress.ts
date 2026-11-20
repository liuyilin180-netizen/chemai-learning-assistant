import type { MaterialSummary } from "./material-status";
export type BatchItem = { id: string; batchId?: string; fileId?: string; state: "selected" | "uploading" | "saved" | "failed" | "unknown" };
export type BatchMaterial = MaterialSummary & { corrected_pages?: number; page_count?: number };
export type BatchGrade = { id: string; source_kind?: string; grade_version: number };
export function batchProgress(rows: BatchItem[], files: BatchMaterial[], grades: BatchGrade[]) {
  const counts = { saved: 0, textReady: 0, corrected: 0, entered: 0, published: 0, failed: 0, unknown: 0, selected: 0, uploading: 0 };
  for (const row of rows) {
    const file = files.find(f => f.id === row.fileId);
    if (row.state === "selected") counts.selected++;
    if (row.state === "uploading") counts.uploading++;
    if (row.state === "failed" || file?.state === "failed") counts.failed++;
    if (row.state === "unknown" || file?.state === "unknown") counts.unknown++;
    if (!row.fileId || row.state !== "saved") continue;
    counts.saved++;
    const corrected = !!file?.page_count && (file.corrected_pages || 0) >= file.page_count;
    if (file && (["succeeded", "ready"].includes(file.state) || corrected)) counts.textReady++;
    if (corrected) counts.corrected++;
    if (file?.paper_attempt_id) counts.entered++;
    if (file?.paper_attempt_id && grades.some(g => g.id === file.paper_attempt_id && g.grade_version > 0)) counts.published++;
  }
  return { ...counts, completed: counts.saved + counts.textReady + counts.corrected + counts.entered + counts.published, total: rows.length * 5, files: rows.length };
}
