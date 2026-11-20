import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { batchProgress } from "./batch-progress";
import { materialReason, materialState } from "./material-status";
import { OriginalImage } from "./OriginalImage";
import { OriginalGradeComparison } from "./OriginalGradeComparison";
import type { Official } from "./learning-types";
afterEach(cleanup);
it("文件保存不等于识别/校正/发布，未知请求及其他答卷成绩不能充入进度", () => {
  const rows = [{ id: "r", fileId: "f", state: "saved" as const }, { id: "u", state: "unknown" as const }];
  const files = [{ id: "f", name: "卷.png", purpose: "answer_sheet", state: "waiting_ocr", page_count: 2, corrected_pages: 0 }];
  let progress = batchProgress(rows, files, [{ id: "other", grade_version: 1 }]);
  expect(progress).toMatchObject({ completed: 1, total: 10, saved: 1, textReady: 0, corrected: 0, entered: 0, published: 0, unknown: 1 });
  progress = batchProgress(rows, [{ ...files[0]!, corrected_pages: 1 }], []);
  expect(progress.corrected).toBe(0);
  progress = batchProgress(rows, [{ ...files[0]!, corrected_pages: 2, paper_attempt_id: "attempt" }], [{ id: "attempt", grade_version: 1 }]);
  expect(progress).toMatchObject({ completed: 5, total: 10, corrected: 1, entered: 1, published: 1 });
});
it("排队与待识别不冒充提取完成，失败原因缺失时不编造", () => {
  expect(materialState("queued")).toContain("尚未提取");
  expect(materialState("waiting_ocr")).toContain("待识别");
  expect(materialReason({ id: "f", name: "f", purpose: "answer_sheet", state: "failed" })).toContain("未提供具体原因");
  expect(materialReason({ id: "f", name: "f", purpose: "answer_sheet", state: "failed", error_code: "PAGE_EXTRACTION_FAILED" })).toContain("页面提取未完成");
});
it("原图失败可独立重试，不改变校正文字或重新创建识别任务", () => {
  render(<><textarea aria-label="校正文字" defaultValue="已改正的化学式"/><OriginalImage src="/api/page.png" original="/api/original.pdf" alt="答题卡原图"/></>);
  fireEvent.error(screen.getByAltText("答题卡原图"));
  expect(screen.getByRole("alert")).toHaveTextContent("原图加载失败");
  expect(screen.getByRole("link", { name: "打开原文件" })).toHaveAttribute("href", "/api/original.pdf");
  fireEvent.click(screen.getByRole("button", { name: "重新加载原图" }));
  expect(screen.getByAltText("答题卡原图").getAttribute("src")).toContain("image_retry=1");
  expect(screen.getByLabelText("校正文字")).toHaveValue("已改正的化学式");
  fireEvent.load(screen.getByAltText("答题卡原图")); expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
it("更正草稿变化时正式逐题原分保持不变，缺失原判不变成零分", () => {
  const official = { version: 2, items: [{ status: "partial", score: 2, confirmed: true }], note: "原判整卷说明" } as Official;
  const view = render(<OriginalGradeComparison official={official} index={0} current={{ status: "partial", score: 1, confirmed: false }} maximum={5}/>);
  const row = within(screen.getByRole("table")).getByRole("row", { name: "得分 2分 1分" }); expect(row).toBeInTheDocument();
  view.rerender(<OriginalGradeComparison official={official} index={0} current={{ status: "correct", score: 5, confirmed: false }} maximum={5}/>);
  expect(screen.getByRole("row", { name: "得分 2分 5分" })).toBeInTheDocument();
  view.rerender(<OriginalGradeComparison official={{ ...official, items: [] }} index={0} current={{ status: "pending", score: null, confirmed: false }} maximum={5}/>);
  expect(screen.getByText("未提供逐题原判")).toBeInTheDocument(); expect(screen.queryByRole("cell", { name: "0分" })).not.toBeInTheDocument();
});
