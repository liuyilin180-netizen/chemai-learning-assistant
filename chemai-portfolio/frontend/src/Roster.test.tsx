import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "./App";
import { AuthProvider } from "./auth";
const teacher = {
  id: "teacher-demo",
  role: "teacher",
  display_name: "陈老师（测试）",
};
const student = {
  id: "student-demo",
  display_name: "小林（测试）",
  student_number: "20260001",
  classes: [{ id: "class-demo", name: "体验班" }],
};
const classes = { items: [{ id: "class-demo", name: "体验班" }] };
const record = {
  id: "import1",
  request_key: "request-123",
  class_id: "class-demo",
  filename: "test.csv",
  state: "preview",
  expires_at: 9999999999,
  expired: false,
  summary: { ready: 1, invalid: 1 },
  rows: [
    {
      row_number: 2,
      student_number: "20260002",
      name: "小周（测试）",
      status: "ready",
      reason: "可加入，尚未保存",
    },
    {
      row_number: 3,
      student_number: "99999999",
      name: "未匹配",
      status: "invalid",
      reason: "无法匹配可加入的学生",
    },
  ],
};
const finished = {
  ...record,
  state: "finished",
  summary: { added: 1, rejected: 1 },
  rows: record.rows.map((r, i) => ({
    ...r,
    status: i ? "rejected" : "added",
    reason: i ? "未加入" : "已加入教学名单",
  })),
};
const reply = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
type Handler = (u: string, options?: RequestInit) => Promise<Response>;
let handler: Handler;
let calls: { url: string; options?: RequestInit }[];
beforeEach(() => {
  sessionStorage.clear();
  calls = [];
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function () {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function () {
      this.removeAttribute("open");
    },
  });
  handler = (url) => {
    if (url === "/api/auth/me") return reply(teacher);
    if (url === "/api/teacher/classes") return reply(classes);
    if (url.includes("/candidates"))
      return reply({
        items: [
          {
            id: "candidate",
            student_number: "20260002",
            display_name: "小周（测试）",
            already_present: false,
          },
        ],
      });
    if (url.includes("/roster/imports/preview")) return reply(record);
    if (url.endsWith("/confirm")) return reply(finished);
    if (url.includes("/roster/imports")) return reply(record);
    if (url.includes("/roster?"))
      return reply({ items: [student], total: 1, page: 1, page_size: 20 });
    return reply(student);
  };
  vi.stubGlobal("fetch", (u: string, o?: RequestInit) => {
    calls.push({ url: String(u), options: o });
    return handler(String(u), o);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function start() {
  return render(
    <MemoryRouter initialEntries={["/teacher/students"]}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  );
}
function file(
  text = "student_number,name\n20260002,小周（测试）",
  name = "test.csv",
) {
  const f = new File([text], name, { type: "text/csv" });
  Object.defineProperty(f, "arrayBuffer", {
    value: () => Promise.resolve(new TextEncoder().encode(text).buffer),
  });
  return f;
}
async function chooseCsv() {
  const button = await screen.findByRole("button", { name: "批量导入" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  fireEvent.change(screen.getByLabelText("选择名单文件"), {
    target: { files: [file()] },
  });
  await act(async () => {});
  return screen.getByRole("dialog");
}

it("筛选名单和真实基础详情，无成绩样例", async () => {
  start();
  expect(await screen.findByText("20260001")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "画像" }));
  const modal = await screen.findByRole("dialog");
  expect(within(modal).getByText("小林")).toBeInTheDocument();
  expect(within(modal).queryByText(/本批仅展示真实基础资料/)).not.toBeInTheDocument();
});
it("搜索空态和清除筛选可恢复", async () => {
  const original = handler;
  handler = (u, o) =>
    u.includes("/roster?") && u.includes("q=missing")
      ? reply({ items: [], total: 0 })
      : original(u, o);
  start();
  await screen.findByText("20260001");
  fireEvent.change(screen.getByLabelText("搜索学生"), {
    target: { value: "missing" },
  });
  expect(await screen.findByText("没有符合条件的学生")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
  expect(await screen.findByText("20260001")).toBeInTheDocument();
});
it("快速切换搜索只显示当前条件，不混入旧结果", async () => {
  start(); await screen.findByText("20260001");
  fireEvent.change(screen.getByLabelText("搜索学生"), { target: { value: "小林" } });
  expect(screen.getByText("20260001")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("搜索学生"), { target: { value: "missing" } });
  expect(screen.getByText("没有符合条件的学生")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("搜索学生"), { target: { value: "20260001" } });
  expect(screen.getByText("20260001")).toBeInTheDocument();
  expect(screen.queryByText("没有符合条件的学生")).not.toBeInTheDocument();
});

it("名单请求失败不当空结果", async () => {
  const original = handler;
  handler = (u, o) =>
    u.includes("/roster?")
      ? reply({ message: "读取失败" }, 503)
      : original(u, o);
  start();
  expect(await screen.findByRole("alert")).toHaveTextContent("读取失败");
  expect(screen.queryByText("没有符合条件的学生")).not.toBeInTheDocument();
});
it("选择CSV不会提交；预览逐行错误后明确确认", async () => {
  start();
  const modal = await chooseCsv();
  expect(calls.some((c) => c.url.endsWith("/preview"))).toBe(false);
  fireEvent.click(within(modal).getByRole("button", { name: "预览名单" }));
  expect(await screen.findByText("可加入，尚未保存")).toBeInTheDocument();
  expect(screen.getByText("无法匹配可加入的学生")).toBeInTheDocument();
  expect(calls.some((c) => c.url.endsWith("/confirm"))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "确认加入 1 名学生" }));
  expect(await screen.findByRole("status")).toHaveTextContent("结果已保存");
  const req = calls.find((c) => c.url.endsWith("/preview"))!;
  expect(JSON.parse(String(req.options?.body)).csv_text).toContain(
    "小周（测试）",
  );
  fireEvent.click(screen.getByRole("button", { name: "关闭弹窗" }));
  expect(
    screen.queryByText("保留了一次名单操作，可先核对原结果。"),
  ).not.toBeInTheDocument();
});
it("单条加入也先预览，不直接写入", async () => {
  start();
  const add = await screen.findByRole("button", { name: "添加学生" });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  const button = await screen.findByRole("button", { name: "加入已有学生" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  const select = screen.getByLabelText("已有学生");
  await screen.findByRole("option", { name: "小周 · 20260002" });
  fireEvent.change(select, { target: { value: "candidate" } });
  fireEvent.click(screen.getByRole("button", { name: "预览名单" }));
  await screen.findByText("可加入，尚未保存");
  const req = calls.find((c) => c.url.endsWith("/preview"))!;
  expect(JSON.parse(String(req.options?.body)).filename).toBe(
    "single-student.csv",
  );
  expect(calls.some((c) => c.url.endsWith("/confirm"))).toBe(false);
});
it("确认结果未知先查同次原结果，不再重复确认", async () => {
  const original = handler;
  handler = (u, o) =>
    u.endsWith("/confirm")
      ? Promise.reject(new TypeError("lost response"))
      : u.endsWith("/imports/import1")
        ? reply(finished)
        : original(u, o);
  start();
  await chooseCsv();
  fireEvent.click(screen.getByRole("button", { name: "预览名单" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "确认加入 1 名学生" }),
  );
  expect(await screen.findByText("先核对原操作结果")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "查询原操作结果" }));
  expect(await screen.findByRole("status")).toHaveTextContent("结果已保存");
  expect(calls.filter((c) => c.url.endsWith("/confirm"))).toHaveLength(1);
});
it("预览响应未知后通过request_key找回记录", async () => {
  const original = handler;
  handler = (u, o) =>
    u.endsWith("/preview")
      ? Promise.reject(new TypeError("lost"))
      : u.includes("/imports?request_key=")
        ? reply(record)
        : original(u, o);
  start();
  await chooseCsv();
  fireEvent.click(screen.getByRole("button", { name: "预览名单" }));
  await screen.findByText("先核对原操作结果");
  fireEvent.click(screen.getByRole("button", { name: "查询原操作结果" }));
  expect(await screen.findByText("可加入，尚未保存")).toBeInTheDocument();
  expect(calls.some((c) => c.url.includes("/imports?request_key="))).toBe(true);
});
it("刷新恢复标识不包含姓名或CSV正文", async () => {
  sessionStorage.setItem(
    "chemai:roster:teacher-demo",
    JSON.stringify({
      request_key: "request-123",
      class_id: "class-demo",
      id: "import1",
    }),
  );
  start();
  fireEvent.click(await screen.findByRole("button", { name: "查看原操作" }));
  fireEvent.click(screen.getByRole("button", { name: "查询原操作结果" }));
  await screen.findByText("可加入，尚未保存");
  expect(sessionStorage.getItem("chemai:roster:teacher-demo")).not.toMatch(
    /小周|csv_text|name/,
  );
});
it("确认权限丢失后清除预览正文", async () => {
  const original = handler;
  handler = (u, o) =>
    u.endsWith("/confirm")
      ? reply({ message: "教学权限已撤销" }, 403)
      : original(u, o);
  start();
  await chooseCsv();
  fireEvent.click(screen.getByRole("button", { name: "预览名单" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "确认加入 1 名学生" }),
  );
  await screen.findByText("先核对原操作结果");
  expect(screen.queryByText("小周")).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("权限已撤销");
});
it("过期预览不可确认，可重新预览", async () => {
  const original = handler;
  handler = (u, o) =>
    u.endsWith("/preview")
      ? reply({ ...record, expired: true })
      : original(u, o);
  start();
  await chooseCsv();
  fireEvent.click(screen.getByRole("button", { name: "预览名单" }));
  await screen.findByText("预览已过期，尚未加入，请重新预览。");
  expect(
    screen.queryByRole("button", { name: "确认加入 1 名学生" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "重新选择" }));
  expect(screen.getByLabelText("选择名单文件")).toBeInTheDocument();
});
it("拒绝损坏Excel文件并保留选择入口", async () => {
  start();
  const button = await screen.findByRole("button", { name: "批量导入" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  fireEvent.change(screen.getByLabelText("选择名单文件"), {
    target: { files: [file("x", "wrong.xlsx")] },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("Excel文件无法读取");
  expect(screen.getByRole("button", { name: "预览名单" })).toBeDisabled();
});

it("确认成功后的名单重新读取不销毁结果弹窗", async () => {
  const original = handler;
  let reads = 0;
  handler = (u, o) =>
    u === "/api/teacher/classes" && reads++ > 0
      ? new Promise(() => {})
      : original(u, o);
  start();
  await chooseCsv();
  fireEvent.click(screen.getByRole("button", { name: "预览名单" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "确认加入 1 名学生" }),
  );
  expect(await screen.findByRole("status")).toHaveTextContent("结果已保存");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});
it("当前教师失去所有班级授权后清除打开的学生与预览", async () => {
  const original = handler;
  let allowed = true;
  handler = (u, o) =>
    !allowed && u === "/api/teacher/classes"
      ? reply({ items: [] })
      : !allowed && u.includes("/roster?")
        ? reply({ items: [], total: 0 })
        : original(u, o);
  start();
  await chooseCsv();
  fireEvent.click(screen.getByRole("button", { name: "预览名单" }));
  await screen.findByText("可加入，尚未保存");
  allowed = false;
  await act(async () => window.dispatchEvent(new Event("focus")));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(screen.queryByText("小周")).not.toBeInTheDocument();
});
it("同一页面切换为另一教师身份时不继承原预览", async () => {
  const original = handler;
  let other = false;
  handler = (u, o) =>
    u === "/api/auth/me" && other
      ? reply({ ...teacher, id: "teacher-other", display_name: "其他老师" })
      : original(u, o);
  start();
  await chooseCsv();
  fireEvent.click(screen.getByRole("button", { name: "预览名单" }));
  await screen.findByText("可加入，尚未保存");
  other = true;
  await act(async () => window.dispatchEvent(new Event("focus")));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(
    screen.queryByText("保留了一次名单操作，可先核对原结果。"),
  ).not.toBeInTheDocument();
});
