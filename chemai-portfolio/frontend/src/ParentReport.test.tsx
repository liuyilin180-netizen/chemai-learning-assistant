import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ParentFamilyProvider } from "./ParentFamily";
import { ParentFamilyBar } from "./ParentFamilyBar";
import { ParentAssistant } from "./ParentAssistant";
import { ParentReport } from "./ParentReport";
import { parentReportData, reportScope, reportStorageKey } from "./parent-report-data";

const actor = { id: "report-test", role: "parent", display_name: "林女士" };
vi.mock("./auth", () => ({ useAuth: () => ({ user: actor }) }));
const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [] }), { headers: { "Content-Type": "application/json" } }));
beforeEach(() => {
  sessionStorage.clear(); actor.id = "report-test"; fetchMock.mockClear(); vi.stubGlobal("fetch", fetchMock);
  sessionStorage.setItem(`chemai:demo:${actor.id}`, JSON.stringify({ child: "小禾", children: ["小禾", "小青"] }));
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.setAttribute("open", ""); } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.removeAttribute("open"); } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function show() { return render(<MemoryRouter initialEntries={["/parent/report"]}><ParentFamilyProvider key={actor.id}><ParentFamilyBar/><ParentReport legacyChild={null}/><ParentAssistant/></ParentFamilyProvider></MemoryRouter>); }
async function firstPeriod() { show(); await screen.findByLabelText("报告周期"); fireEvent.change(screen.getByLabelText("报告周期"), { target: { value: "2025-09-01" } }); }
function storedKey() { const data = parentReportData("小禾", "2025-09-01"); return reportStorageKey(actor.id, reportScope("local:小禾", data)); }

it("本周报告与概览记录一致，历史两期整数分母和知识点汇总自洽", () => {
  expect(parentReportData("小禾", "current", new Date(2026, 10, 11))).toMatchObject({ start: "2026-11-09", end: "2026-11-15", submitted: 24, judged: 24, correct: 18, practiceCount: 3, pendingReview: null });
  for (const period of ["2025-09-01", "2025-09-08"] as const) {
    const r = parentReportData("小禾", period);
    expect(r.topics.reduce((n, t) => n + t.judged, 0)).toBe(r.judged);
    expect(r.topics.reduce((n, t) => n + t.correct, 0)).toBe(r.correct);
  }
  expect(parentReportData("小青", "2025-09-01").submitted).toBe(0);
  expect(parentReportData(undefined, "2025-09-08").submitted).toBe(0);
});
it("报告明确日期/单位/判定，特点与家庭建议可直接阅读，不编造进步", async () => {
  await firstPeriod();
  expect(screen.getByText("统计范围：2025-09-01—2025-09-07")).toBeInTheDocument();
  expect(screen.getByText("资料截止：2025-09-07 · 北京时间")).toBeInTheDocument();
  expect(screen.getByText("72%")).toBeInTheDocument();
  expect(screen.getByText(/已确认判定25题，其中正确18题/)).toBeInTheDocument();
  for (const name of ["知识点作答表现", "学习特点", "家庭配合建议"]) expect(screen.getByRole("heading", { name })).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "氧化还原反应：7/10题正确" })).toBeInTheDocument();
  expect(screen.queryByText("物质的量计算有所进步。")).not.toBeInTheDocument();
});
it("已提交但无有效判定时正确率为未知，不作为零分", async () => {
  const base = parentReportData("小禾", "2025-09-01");
  sessionStorage.setItem(`chemai:parent-report:${actor.id}:selection`, JSON.stringify({ "local:小禾": "2025-09-01" }));
  sessionStorage.setItem(storedKey(), JSON.stringify({ owner: actor.id, scope: reportScope("local:小禾", base), operationId: "unjudged-record", updatedAt: new Date().toISOString(), report: { ...base, submitted: 5, judged: 0, correct: 0, practiceCount: 1, pendingReview: null, topics: [] } }));
  show(); await screen.findByRole("heading", { name: "本期作答汇总" });
  expect(screen.getByText(/已确认判定0题，其中正确0题；待判定5题不计入正确率/)).toBeInTheDocument();
  expect(screen.queryByText("0%")).not.toBeInTheDocument();
  expect(screen.getByText("暂无可核对的知识点分布。")).toBeInTheDocument();
});
it("无资料孩子保留周期及报告操作，不借用林同学的值", async () => {
  await firstPeriod(); fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "local:小青" } });
  await screen.findByRole("heading", { name: "张同学的学习报告" });
  expect(screen.getByLabelText("报告周期")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "暂无有效学习报告" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "更新学习报告" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "AI解读当前报告" })).toBeInTheDocument();
  expect(screen.queryByText("72%")).not.toBeInTheDocument();
});
it("更新保存原scope快照，保留资料截止，不改变其他周期或正式业务", async () => {
  await firstPeriod(); fireEvent.click(screen.getByRole("button", { name: "更新学习报告" }));
  expect(screen.getByRole("button", { name: "正在更新…" })).toBeDisabled();
  await screen.findByText("学习报告已更新，资料截止日期保持原记录。");
  const saved = JSON.parse(sessionStorage.getItem(storedKey())!);
  expect(saved.report.cutoff).toBe("2025-09-07"); expect(saved.report.correct).toBe(18);
  expect(sessionStorage.getItem(storedKey() + ":pending")).toBeNull();
  fireEvent.change(screen.getByLabelText("报告周期"), { target: { value: "2025-09-08" } });
  expect(screen.getByText("80%")).toBeInTheDocument();
  expect(screen.queryByText(/报告更新于/)).not.toBeInTheDocument();
  expect(fetchMock.mock.calls.length).toBe(1);
});
it("无法开始保存时保留原报告，恢复存储后可明确重试", async () => {
  await firstPeriod(); const original = Storage.prototype.setItem;
  const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, key: string, value: string) { if (key.endsWith(":pending")) throw new Error("quota"); original.call(this, key, value); });
  fireEvent.click(screen.getByRole("button", { name: "更新学习报告" }));
  expect(screen.getByRole("alert")).toHaveTextContent("更新未能开始");
  expect(screen.getByText("72%")).toBeInTheDocument(); expect(sessionStorage.getItem(storedKey())).toBeNull();
  spy.mockRestore(); fireEvent.click(screen.getByRole("button", { name: "重试更新报告" }));
  await screen.findByText("学习报告已更新，资料截止日期保持原记录。");
});
it("已写入但确认丢失时，刷新后只核对原操作，不重复更新", async () => {
  await firstPeriod(); const key = storedKey(), original = Storage.prototype.setItem; let commits = 0;
  const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, k: string, value: string) { original.call(this, k, value); if (k === key) { commits++; throw new Error("ack lost"); } });
  fireEvent.click(screen.getByRole("button", { name: "更新学习报告" }));
  await screen.findByRole("button", { name: "检查原更新结果" });
  expect(screen.getByRole("button", { name: "更新学习报告" })).toBeDisabled();
  spy.mockRestore(); cleanup(); show();
  fireEvent.click(await screen.findByRole("button", { name: "检查原更新结果" }));
  await screen.findByText("已找到原更新记录，无需重复更新。");
  expect(commits).toBe(1); expect(sessionStorage.getItem(key + ":pending")).toBeNull();
});
it("切期中断更新，旧操作刷新恢复后先核对缺失，不迟到覆盖新周期", async () => {
  await firstPeriod(); const key = storedKey(); fireEvent.click(screen.getByRole("button", { name: "更新学习报告" }));
  fireEvent.change(screen.getByLabelText("报告周期"), { target: { value: "2025-09-08" } });
  await act(async () => new Promise(resolve => setTimeout(resolve, 400)));
  expect(sessionStorage.getItem(key)).toBeNull(); expect(sessionStorage.getItem(key + ":pending")).not.toBeNull();
  expect(screen.getByText("80%")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("报告周期"), { target: { value: "2025-09-01" } });
  fireEvent.click(screen.getByRole("button", { name: "检查原更新结果" }));
  expect(screen.getByRole("alert")).toHaveTextContent("未找到本次更新记录");
  expect(screen.getByText("72%")).toBeInTheDocument();
});
it("报告解读先预填孩子及周期，点击发送才产生本机回复", async () => {
  await firstPeriod(); fireEvent.click(screen.getByRole("button", { name: "AI解读当前报告" }));
  const dialog = screen.getByRole("dialog", { name: "家长AI助手" });
  expect(within(dialog).getByLabelText("家长助手问题")).toHaveValue("请帮我解读林同学在2025-09-01—2025-09-07的学习报告，并给出适合的家庭配合建议。");
  expect(dialog.querySelectorAll(".parent-support-bubble")).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole("button", { name: "发送家长问题" }));
  expect(within(dialog).getByText(/已提交25题，已确认判定25题，其中正确18题/)).toBeInTheDocument();
  expect(fetchMock.mock.calls.length).toBe(1);
});
it("旧草稿切期后保留原归属，选择替换才使用新的报告问题", async () => {
  await firstPeriod(); fireEvent.click(screen.getByRole("button", { name: "问问AI助手" }));
  fireEvent.change(screen.getByLabelText("家长助手问题"), { target: { value: "第一周还没问完" } });
  fireEvent.click(screen.getByRole("button", { name: "关闭家长AI助手" }));
  fireEvent.change(screen.getByLabelText("报告周期"), { target: { value: "2025-09-08" } });
  fireEvent.click(screen.getByRole("button", { name: "AI解读当前报告" }));
  expect(screen.getByLabelText("家长助手问题")).toHaveValue("第一周还没问完");
  expect(screen.getByRole("button", { name: "发送家长问题" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "保留原草稿" }));
  expect(screen.getByText("草稿关联报告：2025-09-01—2025-09-07")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "关闭家长AI助手" }));
  fireEvent.click(screen.getByRole("button", { name: "AI解读当前报告" }));
  fireEvent.click(screen.getByRole("button", { name: "使用报告问题" }));
  expect((screen.getByLabelText("家长助手问题") as HTMLInputElement).value).toContain("2025-09-08—2025-09-14");
  expect(screen.queryByText("第一周还没问完")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "发送家长问题" }));
  expect(screen.getByText(/已提交30题，已确认判定30题，其中正确24题/)).toBeInTheDocument();
});
it("空报告AI承认资料不足，孩子切换后报告选择及草稿独立", async () => {
  await firstPeriod(); fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "local:小青" } });
  await screen.findByRole("heading", { name: "张同学的学习报告" });
  expect(screen.getByLabelText("报告周期")).toHaveValue("current");
  fireEvent.click(screen.getByRole("button", { name: "AI解读当前报告" }));
  fireEvent.click(screen.getByRole("button", { name: "发送家长问题" }));
  expect(screen.getByText(/暂无可核对的学习资料，无法据此判断分数/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "关闭家长AI助手" }));
  fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "local:小禾" } });
  await waitFor(() => expect(screen.getByLabelText("报告周期")).toHaveValue("2025-09-01"));
});
