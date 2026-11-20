import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import { ExamplePages } from "./ExamplePages";
import { ParentFamilyProvider } from "./ParentFamily";
import { ParentMessagesProvider } from "./ParentMessageState";
import { ParentFamilyBar } from "./ParentFamilyBar";

let actor = { id: "student-demo", role: "student", display_name: "测试学生" };
function bindCurrentParent() {
  sessionStorage.setItem(`chemai:demo:${actor.id}`, JSON.stringify({ child: "小禾", children: ["小禾"], read: ["notice"] }));
}
function ExampleTestShell({ view }: { view: string }) {
  const { user } = useAuth();
  if (!user) return null;
  const content = <Routes><Route path="/:role/examples" element={<ExamplePages />} /><Route path="/:role/home" element={<h1>已返回工作区</h1>} /></Routes>;
  return user.role === "parent" && view === "inbox" ? <ParentFamilyProvider key={user.id}><ParentMessagesProvider><ParentFamilyBar/>{content}</ParentMessagesProvider></ParentFamilyProvider> : content;
}
function show(view = "inbox") {
  return render(<MemoryRouter initialEntries={[`/${actor.role}/examples?view=${view}`]}><AuthProvider><ExampleTestShell view={view}/></AuthProvider></MemoryRouter>);
}
beforeEach(() => {
  sessionStorage.clear();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.setAttribute("open", ""); } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.removeAttribute("open"); } });
  actor = { id: "student-demo", role: "student", display_name: "测试学生" };
  vi.stubGlobal(
    "fetch",
    vi.fn((url) =>
      Promise.resolve(
        new Response(JSON.stringify(String(url).endsWith("/parent/children") ? { items: [] } : String(url).includes("/teacher/classes") ? { items: [{ id: "a", name: "高三(1)班" }, { id: "b", name: "高三(2)班" }] } : String(url).includes("/teacher/roster") ? { items: [{ id: "student-demo", display_name: "林同学", student_number: "2026001", classes: [{ id: "a", name: "高三(1)班" }] }] } : actor), {
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("消息阅读只减一次，刷新恢复且不提供重置入口", async () => {
  actor = { id: "parent-demo", role: "parent", display_name: "家长" };
  bindCurrentParent();
  show();
  await screen.findByText("未读消息：2条");
  fireEvent.click(
    screen.getByRole("button", { name: /化学学习周报（9.1—9.7）/ }),
  );
  expect(screen.getByText("未读消息：1条")).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: /化学学习周报（9.1—9.7）/ }),
  );
  expect(screen.getByText("未读消息：1条")).toBeInTheDocument();
  cleanup();
  show();
  await screen.findByText("未读消息：1条");
  expect(screen.queryByRole("button", { name: "重置演示" })).not.toBeInTheDocument();
  expect(
    vi
      .mocked(fetch)
      .mock.calls.every(([url]) => (String(url).endsWith("/auth/me") || String(url).endsWith("/parent/children"))),
  ).toBe(true);
});

it("详情在所点卡片内展开，未读筛选中阅读后仍可查看并收起", async () => {
  actor = { id: "parent-demo", role: "parent", display_name: "家长" };
  bindCurrentParent();
  show();
  await screen.findByText("未读消息：2条");
  fireEvent.click(screen.getByRole("button", { name: "未读（2）" }));
  const report = screen.getByRole("button", { name: /化学学习周报/ });
  fireEvent.click(report);
  const details = screen.getByRole("region", { name: /化学学习周报.*详情/ });
  expect(report.closest(".message-entry")).toContainElement(details);
  expect(report).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("未读消息：1条")).toBeInTheDocument();
  const next = screen.getByRole("button", { name: /本周学习计划提醒/ });
  expect(details.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(next);
  expect(screen.queryByRole("region", { name: /化学学习周报.*详情/ })).not.toBeInTheDocument();
  expect(next.closest(".message-entry")).toContainElement(screen.getByRole("region", { name: /本周学习计划提醒详情/ }));
  expect(screen.getByText("未读消息：0条")).toBeInTheDocument();
  expect(screen.queryByText("暂无未读消息")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "关闭消息详情" }));
  expect(screen.getByText("暂无未读消息")).toBeInTheDocument();
  expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
});

it("计划预览确认只改变示例，不建立真实任务", async () => {
  show("plans");
  fireEvent.click(await screen.findByRole("button", { name: "个人学习计划" }));
  const input = await screen.findByLabelText("调整学习计划");
  fireEvent.change(input, { target: { value: "示例：先复习电子转移" } });
  fireEvent.click(screen.getByRole("button", { name: "预览学习计划" }));
  const dialog = screen.getByRole("dialog", { name: "确认学习计划" });
  fireEvent.click(within(dialog).getByRole("button", { name: "确认学习计划" }));
  expect(
    screen.getByText("学习计划已保存。"),
  ).toBeInTheDocument();
  expect(
    vi
      .mocked(fetch)
      .mock.calls.every(([url]) => (String(url).endsWith("/auth/me") || String(url).endsWith("/parent/children"))),
  ).toBe(true);
});

it("学生报告使用当前身份，家长未绑定及解绑后不显示孩子报告", async () => {
  show("reports");
  await screen.findByText("测试学生 · 个人学习报告");
  expect(screen.queryByText(/林同学/)).not.toBeInTheDocument();
  cleanup();
  actor = { id: "parent-demo", role: "parent", display_name: "家长" };
  show("reports");
  await screen.findByText("还没有可查看的学习报告");
  expect(screen.queryByText("72%")).not.toBeInTheDocument();
});

it("消息只显示当前孩子，报告打开同孩子周期，其他孩子不获得该消息", async () => {
  actor = { id: "parent-demo", role: "parent", display_name: "家长" };
  sessionStorage.setItem("chemai:demo:parent-demo", JSON.stringify({ child: "小青", children: ["小禾", "小青"], period: 1 }));
  show(); await screen.findByRole("heading", { name: "暂无消息" });
  expect(screen.queryByRole("button", { name: /化学学习周报/ })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("当前孩子"), { target: { value: "local:小禾" } });
  fireEvent.click(await screen.findByRole("button", { name: /化学学习周报/ }));
  fireEvent.click(screen.getByRole("button", { name: "查看学习报告" }));
  await screen.findByText("林同学 · 高三(1)班");
  expect(screen.getByLabelText("报告周期")).toHaveValue("2025-09-01");
  cleanup();
  sessionStorage.setItem("chemai:demo:parent-demo", JSON.stringify({ child: "小青", children: ["小青"] }));
  sessionStorage.removeItem("chemai:parent-family:parent-demo");
  show(); await screen.findByRole("heading", { name: "暂无消息" });
  expect(screen.queryByRole("button", { name: /化学学习周报/ })).not.toBeInTheDocument();
});

it("学生报告周期切换保留分类、截止和教师评语缺项，不发业务请求", async () => {
  show("reports"); await screen.findByRole("heading", { name: "学习概况" });
  expect(screen.getByText("统计截止：9月7日 23:59（北京时间）")).toBeInTheDocument();
  for (const name of ["概念理解", "审题信息提取", "化学表达", "待核对"]) expect(screen.getByText(name)).toBeInTheDocument();
  expect(screen.getByText("暂无与本周期关联的教师评语。")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("报告周期"), { target: { value: "1" } });
  expect(screen.getByText("统计截止：9月14日 23:59（北京时间）")).toBeInTheDocument();
  expect(vi.mocked(fetch).mock.calls.every(([url]) => (String(url).endsWith("/auth/me") || String(url).endsWith("/parent/children")))).toBe(true);
});

it("学生只展示体验码，家长演示绑定和解绑，不改变正式关系", async () => {
  show("binding");
  fireEvent.click(await screen.findByRole("button", { name: "生成绑定码" }));
  expect(screen.getByLabelText("当前绑定码")).toHaveTextContent("728190");
  expect(
    screen.queryByRole("button", { name: "解除绑定" }),
  ).not.toBeInTheDocument();
  cleanup();
  actor = { id: "parent-demo", role: "parent", display_name: "家长" };
  show("binding");
  fireEvent.change(await screen.findByLabelText("输入绑定码"), {
    target: { value: "wrong" },
  });
  fireEvent.click(screen.getByRole("button", { name: "核对孩子信息" }));
  expect(screen.getByText("绑定码不正确，请核对后重试。")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("输入绑定码"), {
    target: { value: "728190" },
  });
  fireEvent.click(screen.getByRole("button", { name: "核对孩子信息" }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "确认绑定",
    }),
  );
  expect(screen.getByText("当前孩子：林同学")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "解除绑定" }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "确认解除绑定",
    }),
  );
  expect(
    screen.getByText("绑定已解除。"),
  ).toBeInTheDocument();
  expect(
    vi
      .mocked(fetch)
      .mock.calls.every(([url]) => (String(url).endsWith("/auth/me") || String(url).endsWith("/parent/children"))),
  ).toBe(true);
});

it("设置不发模型或改密码请求", async () => {
  show("settings");
  await screen.findByLabelText("当前密码");
  fireEvent.change(screen.getByLabelText("当前密码"), {
    target: { value: "Old1234!" },
  });
  fireEvent.change(screen.getByLabelText("确认新密码"), {
    target: { value: "Demo1234!" },
  });
  fireEvent.change(screen.getByLabelText("新密码"), {
    target: { value: "Demo1234!" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存密码设置" }));
  expect(
    screen.getByText("密码格式校验通过。"),
  ).toBeInTheDocument();
  expect(
    vi
      .mocked(fetch)
      .mock.calls.every(([url]) => (String(url).endsWith("/auth/me") || String(url).endsWith("/parent/children"))),
  ).toBe(true);
});

it("角色目录及本机状态按身份分开", async () => {
  actor = { id: "teacher-demo", role: "teacher", display_name: "教师" };
  show("dashboard");
  await screen.findByRole("heading", { name: "高频失分知识点（Top 5）" });
  expect(
    screen.queryByRole("button", { name: "亲子绑定" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /收件箱/ })).not.toBeInTheDocument();
  cleanup();
  actor = { id: "parent-demo", role: "parent", display_name: "家长" };
  bindCurrentParent();
  show();
  fireEvent.click(
    await screen.findByRole("button", { name: /化学学习周报（9.1—9.7）/ }),
  );
  cleanup();
  actor = {
    id: "another-parent",
    role: "parent",
    display_name: "另一位家长",
  };
  show();
  await screen.findByRole("heading", { name: "请先绑定孩子" });
  expect(screen.queryByRole("button", { name: /化学学习周报/ })).not.toBeInTheDocument();
  cleanup(); bindCurrentParent(); show();
  await screen.findByText("未读消息：2条");
  expect(
    screen.queryByRole("button", { name: "班级学情" }),
  ).not.toBeInTheDocument();
});

it.each(["teacher", "student"])("%s没有收件箱目录，旧入口返回本端工作区", async (role) => {
  actor = { id: `${role}-demo`, role, display_name: "测试身份" };
  show("reports");
  await screen.findByRole("heading", { name: /^学习报告$/ });
  expect(screen.queryByRole("button", { name: /收件箱/ })).not.toBeInTheDocument();
  cleanup();
  show("inbox");
  await screen.findByRole("heading", { name: "已返回工作区" });
  expect(screen.queryByText(/未读消息：/)).not.toBeInTheDocument();
});

it("班级与孩子使用原型自然名称，学生详情可打开且不写入业务", async () => {
  actor = { id: "teacher-demo", role: "teacher", display_name: "教师" };
  show("dashboard");
  await screen.findByRole("heading", { name: "高频失分知识点（Top 5）" });
  expect(await screen.findByRole("option", { name: "高三(1)班" })).toBeInTheDocument();
  expect(screen.queryByText("示例班级甲")).not.toBeInTheDocument();
  fireEvent.click((await screen.findAllByRole("button", { name: "查看详情" }))[0]!);
  expect(
    screen.getByRole("dialog", { name: "学生学情详情" }),
  ).toHaveTextContent("林同学");
  fireEvent.click(screen.getByRole("button", { name: "关闭学生学情详情" }));
  expect(
    vi
      .mocked(fetch)
      .mock.calls.every(([, init]) => !init?.method || init.method === "GET"),
  ).toBe(true);
});

it("切换班级不会复用上一班的学生和详情", async () => {
  actor = { id: "teacher-demo", role: "teacher", display_name: "教师" };
  vi.mocked(fetch).mockImplementation(async url => {
    const path = String(url);
    const group = path.includes("class_id=b") ? "b" : "a";
    const data = path.includes("/auth/me") ? actor : path.includes("/classes") ? { items: [{ id: "a", name: "高三(1)班" }, { id: "b", name: "高三(2)班" }] } : { total: 1, items: [{ id: `student-${group}`, display_name: group === "a" ? "林同学" : "张同学", student_number: group, classes: [{ id: group, name: group }] }] };
    return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
  });
  show("dashboard");
  await screen.findByText("林同学");
  fireEvent.click(screen.getByRole("button", { name: "查看详情" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("林同学");
  fireEvent.click(screen.getByRole("button", { name: "关闭学生学情详情" }));
  fireEvent.change(screen.getByLabelText("班级"), { target: { value: "b" } });
  await screen.findByText("张同学");
  expect(screen.queryByText("林同学")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "查看详情" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("张同学");
});
