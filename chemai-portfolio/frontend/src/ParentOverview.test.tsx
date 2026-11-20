import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ParentFamilyProvider } from "./ParentFamily";
import { ParentFamilyBar } from "./ParentFamilyBar";
import { ParentOverview } from "./ParentOverview";
import { ParentAssistant } from "./ParentAssistant";
import { overviewStats, parentLearningRecords } from "./parent-overview-data";

const actor = { id: "family-test", role: "parent", display_name: "林女士" };
vi.mock("./auth", () => ({ useAuth: () => ({ user: actor }) }));
let items: { id: string; display_name: string }[], failure: number, summaryDenied: boolean;
const fetchMock = vi.fn(async (url: string) => {
  const list = String(url).endsWith("/parent/children");
  const status = list ? failure : summaryDenied ? 404 : 200;
  const id = String(url).includes("/beta/") ? "beta" : "alpha";
  const data = status !== 200 ? { message: "无可访问记录" } : list ? { items } : { id, display_name: id === "alpha" ? "授权小林" : "授权小张" };
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
});
beforeEach(() => {
  sessionStorage.clear(); items = []; failure = 200; summaryDenied = false; fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.setAttribute("open", ""); } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.removeAttribute("open"); } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function show() { return render(<MemoryRouter><ParentFamilyProvider key={actor.id}><ParentFamilyBar/><ParentOverview/><ParentAssistant/></ParentFamilyProvider></MemoryRouter>); }
function bind() { sessionStorage.setItem(`chemai:demo:${actor.id}`, JSON.stringify({ child: "小禾", children: ["小禾", "小青"], period: 0 })); }

it("本周口径排除旧周与未来，正确率只计已判，连续天数按实际日期", () => {
  const stats = overviewStats(parentLearningRecords, new Date(2026, 10, 11));
  expect(stats).toMatchObject({ start: "2026-11-09", end: "2026-11-15", submitted: 24, judged: 24, correct: 18, rate: "75%", streak: 3, total: 56 });
  const earlier = overviewStats(parentLearningRecords, new Date(2026, 10, 10));
  expect(earlier).toMatchObject({ submitted: 16, total: 48, streak: 2, cutoff: "2026-11-10" });
  expect(overviewStats(parentLearningRecords, new Date(2026, 10, 16))).toMatchObject({ submitted: 0, rate: "—", streak: 0, total: 56 });
});
it("已提交但未判不能变为零分，空资料也不生成学习记录", () => {
  const stats = overviewStats([{ date: "2026-11-11", submitted: 3, judged: 0, correct: 0, text: "等待判定" }], new Date(2026, 10, 11));
  expect(stats).toMatchObject({ submitted: 3, judged: 0, rate: "—", streak: 1 });
  expect(overviewStats([], new Date(2026, 10, 11))).toMatchObject({ submitted: 0, rate: "—", streak: 0, total: 0, activity: [], cutoff: null });
});
it("未关联没有指标和孩子AI，读取失败不冒充未关联且可恢复", async () => {
  failure = 503; show();
  await screen.findByRole("alert");
  expect(screen.queryByText("还没有绑定孩子")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "问问AI助手" })).not.toBeInTheDocument();
  failure = 200; fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
  await screen.findByText("还没有绑定孩子");
  expect(screen.queryByLabelText("本周学习统计")).not.toBeInTheDocument();
});
it("正式名单已有孩子时不报未绑定，也不分配本机模板学情", async () => {
  items = [{ id: "alpha", display_name: "林同学" }]; show();
  await screen.findByRole("heading", { name: "授权小林的学习概况" });
  expect(screen.queryByText("还没有绑定孩子")).not.toBeInTheDocument();
  expect(screen.getByText("暂无学习资料")).toBeInTheDocument();
  expect(screen.getByText("暂无学习动态记录。")).toBeInTheDocument();
  expect(screen.queryByText("75%")).not.toBeInTheDocument();
  expect(screen.queryByText("孩子学习概况")).not.toBeInTheDocument();
});
it("共用选择驱动整页，正式孩子与本机孩子不靠同名合并，报告周期不影响概览", async () => {
  bind(); items = [{ id: "alpha", display_name: "林同学" }]; show();
  await screen.findByRole("heading", { name: "林同学的学习概况" });
  const before = screen.getByLabelText("本周学习统计").textContent;
  await act(async () => {
    const key = `chemai:demo:${actor.id}`, data = JSON.parse(sessionStorage.getItem(key)!);
    sessionStorage.setItem(key, JSON.stringify({ ...data, period: 1 })); window.dispatchEvent(new Event("chemai:demo-change"));
  });
  expect(screen.getByLabelText("本周学习统计").textContent).toBe(before);
  fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "account:alpha" } });
  await screen.findByRole("heading", { name: "授权小林的学习概况" });
  expect(screen.getByText("暂无学习资料")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "local:小青" } });
  await screen.findByRole("heading", { name: "张同学的学习概况" });
  expect(screen.getByLabelText("本周学习统计")).toHaveTextContent("—");
  expect(sessionStorage.getItem(`chemai:parent-family:${actor.id}`)).toBe("local:小青");
});
it("同页AI关闭保留草稿和消息，切孩子不串对话，再切回能恢复", async () => {
  bind(); show(); await screen.findByRole("heading", { name: "林同学的学习概况" });
  fireEvent.click(screen.getByRole("button", { name: "问问AI助手" }));
  let dialog = screen.getByRole("dialog", { name: "家长AI助手" });
  fireEvent.change(within(dialog).getByLabelText("家长助手问题"), { target: { value: "小林的专属问题" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "发送家长问题" }));
  fireEvent.change(within(dialog).getByLabelText("家长助手问题"), { target: { value: "尚未发送的追问" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "关闭家长AI助手" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "local:小青" } });
  fireEvent.click(screen.getByRole("button", { name: "问问AI助手" }));
  expect(screen.queryByText("小林的专属问题")).not.toBeInTheDocument();
  expect(screen.getByLabelText("家长助手问题")).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "关闭家长AI助手" }));
  fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "local:小禾" } });
  fireEvent.click(screen.getByRole("button", { name: "问问AI助手" }));
  expect(screen.getByText("小林的专属问题")).toBeInTheDocument();
  expect(screen.getByLabelText("家长助手问题")).toHaveValue("尚未发送的追问");
  expect(fetchMock.mock.calls.every(([url]) => String(url).endsWith("/parent/children"))).toBe(true);
});
it("授权失效会关AI并遮挡正文，可切换其他有效孩子", async () => {
  bind(); items = [{ id: "alpha", display_name: "授权小林" }];
  sessionStorage.setItem(`chemai:parent-family:${actor.id}`, "account:alpha"); show();
  await screen.findByRole("heading", { name: "授权小林的学习概况" });
  fireEvent.click(screen.getByRole("button", { name: "问问AI助手" }));
  summaryDenied = true;
  await act(async () => window.dispatchEvent(new Event("focus")));
  await screen.findByText("亲子关联已失效");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("本周学习统计")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "问问AI助手" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("选择其他已关联孩子"), { target: { value: "local:小青" } });
  await screen.findByRole("heading", { name: "张同学的学习概况" });
});
it("刷新后已撤销的正式选择不回落为未绑定或其他孩子", async () => {
  sessionStorage.setItem(`chemai:parent-family:${actor.id}`, "account:gone");
  items = [{ id: "beta", display_name: "授权小张" }]; show();
  await screen.findByText("亲子关联已失效");
  expect(screen.queryByText("还没有绑定孩子")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("选择其他已关联孩子"), { target: { value: "account:beta" } });
  await waitFor(() => expect(screen.getByRole("heading", { name: "授权小张的学习概况" })).toBeInTheDocument());
});

it("切回曾访问的正式孩子也先重新核对，不短暂显示缓存姓名或AI", async () => {
  bind(); items = [{ id: "alpha", display_name: "授权小林" }]; show();
  await screen.findByRole("heading", { name: "林同学的学习概况" });
  fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "account:alpha" } });
  await screen.findByRole("heading", { name: "授权小林的学习概况" });
  fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "local:小禾" } });
  let rejectAccess!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise(resolve => { rejectAccess = resolve; }));
  fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "account:alpha" } });
  expect(screen.getByRole("status")).toHaveTextContent("正在读取孩子信息");
  expect(screen.queryByRole("heading", { name: "授权小林的学习概况" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "问问AI助手" })).not.toBeInTheDocument();
  await act(async () => rejectAccess(new Response(JSON.stringify({ message: "授权已撤销" }), { status: 404 })));
  await screen.findByText("亲子关联已失效");
});
