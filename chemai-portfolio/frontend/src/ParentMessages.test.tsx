import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ParentFamilyProvider } from "./ParentFamily";
import { ParentFamilyBar } from "./ParentFamilyBar";
import { ParentMessagesProvider, useParentMessages } from "./ParentMessageState";
import { ParentMessages } from "./ParentMessages";
import { ExamplePages } from "./ExamplePages";
import { linkedMessagePeriod, messageStoreKey, messageTime, parentMessagesFor } from "./parent-message-data";
import { parentReportData, reportScope, reportStorageKey } from "./parent-report-data";

const actor = { id: "message-test", role: "parent", display_name: "林女士" };
vi.mock("./auth", () => ({ useAuth: () => ({ user: actor }) }));
let items: { id: string; display_name: string }[];
const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(String(url).endsWith("/children") ? { items } : { id: "account-child", display_name: "林同学" }), { headers: { "Content-Type": "application/json" } }));
beforeEach(() => { sessionStorage.clear(); actor.id = "message-test"; items = []; fetchMock.mockClear(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function bind(read = ["notice"]) { sessionStorage.setItem(`chemai:demo:${actor.id}`, JSON.stringify({ child: "小禾", children: ["小禾", "小青"], read, plan: "已有计划不得覆盖" })); }
function Badge() { return <output data-testid="shared-count">{useParentMessages()?.unread ?? "unknown"}</output>; }
function show(path = "/parent/messages") { return render(<MemoryRouter initialEntries={[path]}><ParentFamilyProvider key={actor.id}><ParentMessagesProvider><ParentFamilyBar/><Badge/><Routes><Route path="/parent/messages" element={<ParentMessages/>}/><Route path="/parent/report" element={<ExamplePages view="reports"/>}/></Routes></ParentMessagesProvider></ParentFamilyProvider></MemoryRouter>); }
const report = () => screen.getByRole("button", { name: /化学学习周报（9.1—9.7）/ });
const key = () => messageStoreKey(actor.id, "local:小禾");

it("未关联不展示消息或角标，绑定后按孩子清空旧详情且已读记录不串", async () => {
  show(); await screen.findByRole("heading", { name: "请先绑定孩子" }); expect(screen.getByTestId("shared-count")).toHaveTextContent("0"); cleanup();
  bind(); show(); fireEvent.click(await screen.findByRole("button", { name: /化学学习周报/ }));
  expect(screen.getByRole("region", { name: /化学学习周报.*详情/ })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "local:小青" } });
  await screen.findByRole("heading", { name: "暂无消息" });
  expect(screen.queryByRole("region", { name: /化学学习周报.*详情/ })).not.toBeInTheDocument();
  expect(screen.getByTestId("shared-count")).toHaveTextContent("0");
  fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "local:小禾" } });
  await screen.findByText("未读消息：1条"); expect(report()).toHaveAttribute("aria-expanded", "false");
});
it("正式孩子同名也不获得林同学模板或未读记录", async () => {
  items = [{ id: "account-child", display_name: "林同学" }]; show();
  await screen.findByRole("heading", { name: "暂无消息" });
  expect(screen.queryByRole("button", { name: /化学学习周报/ })).not.toBeInTheDocument();
  expect(screen.getByTestId("shared-count")).toHaveTextContent("0");
});
it("沿旧阅读历史初始化，新消息保存不修改亲子关联和计划", async () => {
  bind(["notice", "report"]); const before = sessionStorage.getItem(`chemai:demo:${actor.id}`);
  show(); await screen.findByText("未读消息：1条");
  fireEvent.click(screen.getByRole("button", { name: /本周学习计划提醒/ }));
  expect(screen.getByText("未读消息：0条")).toBeInTheDocument();
  expect(sessionStorage.getItem(`chemai:demo:${actor.id}`)).toBe(before);
  expect(JSON.parse(sessionStorage.getItem(key())!).read.sort()).toEqual(["notice", "plan", "report"]);
});
it("保存无法开始时仍为未读，卡片/列表/角标一致，恢复后明确重试", async () => {
  bind(); show(); await screen.findByText("未读消息：2条"); const setter = Storage.prototype.setItem;
  const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, k, v) { if (k.endsWith(":pending:report")) throw new Error("quota"); setter.call(this, k, v); });
  fireEvent.click(report()); expect(screen.getByRole("alert")).toHaveTextContent("未能保存");
  expect(screen.getByText("未读消息：2条")).toBeInTheDocument(); expect(screen.getByTestId("shared-count")).toHaveTextContent("2");
  expect(sessionStorage.getItem(key())).toBeNull(); spy.mockRestore();
  fireEvent.click(screen.getByRole("button", { name: "重试保存已读" }));
  expect(screen.getByText("未读消息：1条")).toBeInTheDocument(); expect(screen.getByTestId("shared-count")).toHaveTextContent("1");
});
it("已写入确认丢失时刷新也只查原操作，不重复保存或扣数", async () => {
  bind(); show(); await screen.findByText("未读消息：2条"); const setter = Storage.prototype.setItem; let commits = 0;
  const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, k, v) { setter.call(this, k, v); if (k === key()) { commits++; throw new Error("ack lost"); } });
  fireEvent.click(report()); expect(screen.getByRole("button", { name: "检查原已读保存结果" })).toBeInTheDocument();
  expect(screen.getByTestId("shared-count")).toHaveTextContent("2");
  const operation = JSON.parse(sessionStorage.getItem(key() + ":pending:report")!).id;
  spy.mockRestore(); cleanup(); show();
  fireEvent.click(await screen.findByRole("button", { name: /化学学习周报/ }));
  expect(screen.getByRole("button", { name: "检查原已读保存结果" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "检查原已读保存结果" }));
  expect(screen.getByText("未读消息：1条")).toBeInTheDocument();
  expect(JSON.parse(sessionStorage.getItem(key())!).operations[operation]).toBe("report"); expect(commits).toBe(1);
});
it("结果未知但实际未保存时，核对后才允许重试，原记录保留", async () => {
  bind(); show(); await screen.findByText("未读消息：2条"); const setter = Storage.prototype.setItem;
  const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, k, v) { if (k === key()) throw new Error("write rejected"); setter.call(this, k, v); });
  fireEvent.click(report()); expect(screen.getByRole("button", { name: "检查原已读保存结果" })).toBeInTheDocument();
  spy.mockRestore(); fireEvent.click(screen.getByRole("button", { name: "检查原已读保存结果" }));
  expect(screen.getByRole("alert")).toHaveTextContent("未找到已保存"); expect(screen.getByTestId("shared-count")).toHaveTextContent("2");
  fireEvent.click(screen.getByRole("button", { name: "重试保存已读" })); expect(screen.getByTestId("shared-count")).toHaveTextContent("1");
});
it("共用对象读取失败不写初始值，恢复后原关联/计划/已读仍在", async () => {
  bind(["notice", "report"]); const demo = `chemai:demo:${actor.id}`, before = sessionStorage.getItem(demo), getter = Storage.prototype.getItem;
  const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function(this: Storage, k) { if (k === demo) throw new Error("denied"); return getter.call(this, k); });
  show("/parent/report"); await screen.findByRole("button", { name: "重新读取信息" });
  expect(getter.call(sessionStorage, demo)).toBe(before); spy.mockRestore();
  fireEvent.click(screen.getByRole("button", { name: "重新读取信息" }));
  await screen.findByRole("heading", { name: "林同学的学习报告" }); expect(sessionStorage.getItem(demo)).toBe(before);
});
it("读取损坏消息记录不覆盖它或假报零未读，可重读恢复", async () => {
  bind(); sessionStorage.setItem(key(), "{broken"); show();
  await screen.findByRole("button", { name: "重新读取阅读记录" }); expect(screen.getByTestId("shared-count")).toHaveTextContent("unknown");
  expect(sessionStorage.getItem(key())).toBe("{broken"); sessionStorage.setItem(key(), JSON.stringify({ version: 1, owner: actor.id, childId: "local:小禾", read: ["report", "notice"], operations: {} }));
  fireEvent.click(screen.getByRole("button", { name: "重新读取阅读记录" })); await screen.findByText("未读消息：1条");
});
it("消息时间与报告记录期分别呈现，缺时间明确缺失", async () => {
  bind(); show(); await screen.findByText("未读消息：2条");
  expect(screen.getAllByText(/消息时间：2025/)).toHaveLength(3);
  expect(screen.getByText("报告记录期：2025-09-01—2025-09-07")).toBeInTheDocument();
  expect(messageTime(null)).toBe("时间暂缺");
});
it("原报告异常或缺失留在消息内，恢复后打开同孩子同周期", async () => {
  bind(); show(); fireEvent.click(await screen.findByRole("button", { name: /化学学习周报/ }));
  const base = parentReportData("小禾", "2025-09-01"), reportKey = reportStorageKey(actor.id, reportScope("local:小禾", base));
  sessionStorage.setItem(reportKey, JSON.stringify({ owner: "other", scope: "other", report: base }));
  fireEvent.click(screen.getByRole("button", { name: "查看学习报告" }));
  expect(screen.getByRole("alert")).toHaveTextContent("原报告暂不可用"); expect(screen.getByRole("region", { name: /化学学习周报.*详情/ })).toBeInTheDocument();
  sessionStorage.removeItem(reportKey); fireEvent.click(screen.getByRole("button", { name: "查看学习报告" }));
  await screen.findByRole("heading", { name: "林同学的学习报告" }); expect(screen.getByLabelText("报告周期")).toHaveValue("2025-09-01");
});
it("报告引用不匹配或孩子无资料时不会换成其他报告", () => {
  const message = parentMessagesFor("local:小禾")[0]!;
  expect(linkedMessagePeriod(actor.id, { id: "local:小青", name: "张同学", localId: "小青" }, message)).toBeNull();
  expect(linkedMessagePeriod(actor.id, { id: "local:小青", name: "张同学", localId: "小青" }, { ...message, childId: "local:小青", report: { childId: "local:小青", period: "2025-09-01" } })).toBeNull();
});
it("其他家长不继承阅读历史或孩子消息", async () => {
  bind(); show(); fireEvent.click(await screen.findByRole("button", { name: /化学学习周报/ })); cleanup(); actor.id = "another-parent";
  show(); await screen.findByRole("heading", { name: "请先绑定孩子" }); expect(screen.getByTestId("shared-count")).toHaveTextContent("0"); cleanup();
  bind(); show(); await screen.findByText("未读消息：2条"); expect(screen.getByTestId("shared-count")).toHaveTextContent("2");
});
