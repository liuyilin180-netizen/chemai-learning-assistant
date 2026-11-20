export type MaterialSummary = { id: string; name: string; purpose: string; state: string; error_code?: string | null; paper_attempt_id?: string | null };
const labels: Record<string, string> = { uploaded: "原文件已保存，待提取", queued: "排队中，尚未提取", running: "正在提取", waiting_ocr: "待识别，可手动录入", partial: "部分页面完成，仍需核对", succeeded: "提取完成，待校正与匹配", ready: "提取完成，待校正与匹配", failed: "提取失败", unknown: "处理结果待确认", cancelled: "处理已取消", stale: "资料版本已变化" };
export const materialState = (state: string) => labels[state] || "状态待核对";
export function materialReason(file: MaterialSummary) {
  if (file.error_code) {
    const known: Record<string, string> = { PAGE_EXTRACTION_FAILED: "页面提取未完成，请对照原图核对", NOT_SENT: "尚未发送识别请求", OCR_PERMISSION_CHANGED: "识别权限已变化，任务已停止", MATERIAL_FILE_MISSING: "原文件暂时无法读取", MATERIAL_PROCESSING_FAILED: "资料提取未完成", SOURCE_UNREADABLE: "原始材料暂时无法处理，请核对原文件" };
    return known[file.error_code] || `处理记录返回异常（${file.error_code}），请进入详情核对。`;
  }
  if (file.state === "waiting_ocr") return "图片尚未识别，可手动录入或先核对云识别范围。";
  if (file.state === "queued") return "任务仍在排队，尚未得到提取结果。";
  if (file.state === "running") return "本地提取正在进行，请核对后续任务状态。";
  if (["failed", "unknown", "partial"].includes(file.state)) return "当前记录未提供具体原因，请进入详情核对已有页面与处理记录。";
  return "";
}
