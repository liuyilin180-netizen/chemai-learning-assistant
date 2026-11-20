import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "./App";
import { AuthProvider } from "./auth";

const student = {
  id: "student-demo",
  role: "student",
  display_name: "小林（测试）",
  onboarding_completed: false,
};
const parent = {
  id: "parent-demo",
  role: "parent",
  display_name: "林家长（测试）",
};
const teacher = {
  id: "teacher-demo",
  role: "teacher",
  display_name: "陈老师（测试）",
};
const reply = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
type Handler = (url: string, init?: RequestInit) => Promise<Response>;
let handler: Handler;
const fetchMock = vi.fn((url: string, init?: RequestInit) =>
  handler(String(url), init),
);
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  handler = (url) =>
    url === "/api/auth/me"
      ? reply({ message: "请登录" }, 401)
      : reply({ items: [] });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function start(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  );
}
function input(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
const clickLogin = () =>
  fireEvent.click(screen.getByRole("button", { name: "登 录" }));

describe("身份入口与反馈", () => {
  it("未登录直接访问受限页面回到对应登录", async () => {
    start("/student/home");
    expect(await screen.findByLabelText("学生学号")).toBeInTheDocument();
    expect(
      screen.queryByText("今天，从一个好问题开始"),
    ).not.toBeInTheDocument();
  });
  it("错误角色直接访问教师页被拒绝", async () => {
    handler = (url) =>
      url === "/api/auth/me"
        ? reply({ ...student, onboarding_completed: true })
        : reply({ items: [] });
    start("/teacher/home");
    expect(
      await screen.findByText("当前身份无权访问此页面"),
    ).toBeInTheDocument();
    expect(screen.queryByText("我的教学学生")).not.toBeInTheDocument();
  });
  it("无效输入关联字段错误并聚焦，不发送登录", () => {
    start("/student/login");
    input("学生学号", "abc");
    input("登录密码", "12");
    clickLogin();
    expect(screen.getByText("学号须为4—12位数字")).toBeInTheDocument();
    expect(screen.getByText("密码至少6位")).toBeInTheDocument();
    expect(screen.getByLabelText("学生学号")).toHaveFocus();
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/auth/login")).toBe(
      false,
    );
  });
  it("凭据失败保留账号，不导航成功", async () => {
    handler = (url) =>
      reply(
        { message: url === "/api/auth/login" ? "账号或密码不正确" : "未登录" },
        401,
      );
    start("/student/login");
    input("学生学号", "20260001");
    input("登录密码", "wrong123");
    clickLogin();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "账号或密码不正确",
    );
    expect(screen.getByLabelText("学生学号")).toHaveValue("20260001");
    expect(screen.queryByText("WELCOME GUIDE")).not.toBeInTheDocument();
  });
  it("网络结果未知有提示，提交期间防重复", async () => {
    let reject!: () => void;
    handler = (url) =>
      url === "/api/auth/login"
        ? new Promise((_, no) => {
            reject = () => no(new TypeError("network"));
          })
        : reply({}, 401);
    start("/student/login");
    input("学生学号", "20260001");
    input("登录密码", "abcdef");
    clickLogin();
    expect(screen.getByRole("button", { name: "正在核对…" })).toBeDisabled();
    expect(screen.getByLabelText("学生学号")).toBeDisabled();
    await act(async () => reject());
    expect(await screen.findByRole("alert")).toHaveTextContent("请求未确认");
    expect(screen.getByLabelText("学生学号")).toHaveValue("20260001");
  });
  it("登录成功只记住账号，不保存密码或令牌", async () => {
    handler = (url) =>
      url === "/api/auth/login"
        ? reply({ ...student, onboarding_completed: true })
        : url === "/api/auth/me"
          ? reply({}, 401)
          : reply({
              id: "student-demo",
              display_name: student.display_name,
              student_number: "20260001",
            });
    start("/student/login");
    input("学生学号", "20260001");
    input("登录密码", "abcdef");
    fireEvent.click(screen.getByLabelText("记住学号"));
    clickLogin();
    expect(
      await screen.findByText("今天，从一个好问题开始"),
    ).toBeInTheDocument();
    expect(localStorage.getItem("chemai:remember:student")).toBe("20260001");
    expect(JSON.stringify(localStorage)).not.toMatch(/abcdef|token|password/i);
  });
});
describe("首次引导", () => {
  it("三步可前后切换，服务端确认后进入首页", async () => {
    let completed = false;
    handler = (url) =>
      url === "/api/auth/me"
        ? reply({ ...student, onboarding_completed: completed })
        : url === "/api/student/onboarding/complete"
          ? ((completed = true),
            reply({ ...student, onboarding_completed: true }))
          : reply({ student_number: "20260001" });
    start("/student/onboarding");
    expect(
      await screen.findByText("不直接抛出答案，引导独立思考"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "下一步 (2/3)" }));
    expect(screen.getByText("每一道错题，都是进步的线索")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "返回上一步" }));
    fireEvent.click(screen.getByRole("button", { name: "下一步 (2/3)" }));
    fireEvent.click(screen.getByRole("button", { name: "下一步 (3/3)" }));
    fireEvent.click(screen.getByRole("button", { name: "开始学习" }));
    expect(
      await screen.findByText("今天，从一个好问题开始"),
    ).toBeInTheDocument();
  });
  it("已确认完成的学生不重复引导", async () => {
    handler = (url) =>
      url === "/api/auth/me"
        ? reply({ ...student, onboarding_completed: true })
        : reply({ student_number: "20260001" });
    start("/student/onboarding");
    expect(
      await screen.findByText("今天，从一个好问题开始"),
    ).toBeInTheDocument();
  });
  it("完成保存与核对都失败时保留当前步骤并可重试", async () => {
    let reads = 0;
    handler = (url) =>
      url === "/api/auth/me" && reads++ === 0
        ? reply(student)
        : Promise.reject(new TypeError("offline"));
    start("/student/onboarding");
    await screen.findByText("不直接抛出答案，引导独立思考");
    fireEvent.click(screen.getByRole("button", { name: "下一步 (2/3)" }));
    fireEvent.click(screen.getByRole("button", { name: "下一步 (3/3)" }));
    fireEvent.click(screen.getByRole("button", { name: "开始学习" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("请求未确认");
    expect(screen.getByText("让学习有方向，也有积累")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开始学习" })).toBeEnabled();
  });
});
describe("家长验证码与空态", () => {
  it("明确本地验证码、手机号变化使挑战失效", async () => {
    handler = (url) =>
      url === "/api/auth/parent/challenges"
        ? reply({
            challenge_id: "challenge",
            local_test_code: "321654",
            retry_after: 60,
            expires_at: 9999999999,
          })
        : reply({}, 401);
    start("/parent/login");
    input("家长手机号", "19900000001");
    fireEvent.click(screen.getByRole("button", { name: "获取验证码" }));
    expect(await screen.findByText("321654")).toBeInTheDocument();
    expect(screen.queryByText(/未发送短信，仅用于本机测试/)).not.toBeInTheDocument();
    input("家长手机号", "19900000002");
    expect(screen.queryByText("321654")).not.toBeInTheDocument();
    expect(screen.getByLabelText("短信验证码")).toHaveValue("");
  });
  it("准备验证码期间改变手机号，迟到响应不恢复旧挑战", async () => {
    let deliver!: (r: Response) => void;
    handler = (url) =>
      url === "/api/auth/parent/challenges"
        ? new Promise((yes) => {
            deliver = yes;
          })
        : reply({}, 401);
    start("/parent/login");
    input("家长手机号", "19900000001");
    fireEvent.click(screen.getByRole("button", { name: "获取验证码" }));
    input("家长手机号", "19900000002");
    await act(async () =>
      deliver(
        new Response(
          JSON.stringify({
            challenge_id: "late",
            local_test_code: "999999",
            retry_after: 60,
            expires_at: 9999999999,
          }),
        ),
      ),
    );
    expect(screen.queryByText("999999")).not.toBeInTheDocument();
    expect(screen.getByLabelText("家长手机号")).toHaveValue("19900000002");
  });
  it("未配置短信不能显示测试码或发送成功", async () => {
    handler = (url) =>
      url === "/api/auth/parent/challenges"
        ? reply({ message: "短信通道尚未接入" }, 503)
        : reply({}, 401);
    start("/parent/login");
    input("家长手机号", "19900000001");
    fireEvent.click(screen.getByRole("button", { name: "获取验证码" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("尚未接入");
    expect(screen.queryByText(/本地测试验证码：/)).not.toBeInTheDocument();
  });
  it("未绑定家长显示真实空态，不显示示例成绩", async () => {
    handler = (url) =>
      url === "/api/auth/me" ? reply(parent) : reply({ items: [] });
    start("/parent/home");
    expect(await screen.findByText("还没有绑定孩子")).toBeInTheDocument();
    expect(screen.queryByText("小林")).not.toBeInTheDocument();
  });
  it("资料读取失败不冒充未绑定空态", async () => {
    handler = (url) =>
      url === "/api/auth/me"
        ? reply(parent)
        : reply({ message: "暂时无法读取" }, 503);
    start("/parent/home");
    expect(await screen.findByRole("alert")).toHaveTextContent("暂时无法读取");
    expect(screen.queryByText("还没有绑定孩子")).not.toBeInTheDocument();
  });
  it("绑定摘要重新读取被拒绝后清除原孩子正文", async () => {
    let allowed = true;
    handler = (url) =>
      url === "/api/auth/me"
        ? reply(parent)
        : url === "/api/parent/children"
          ? reply({ items: [{ id: "child", display_name: "授权孩子" }] })
          : allowed
            ? reply({ id: "child", display_name: "授权摘要" })
            : reply({ message: "无可访问记录" }, 404);
    start("/parent/home");
    expect(await screen.findByRole("heading", { name: "授权摘要的学习概况" })).toBeInTheDocument();
    allowed = false;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(await screen.findByRole("alert")).toHaveTextContent("无可访问记录");
    expect(screen.queryByRole("heading", { name: "授权摘要的学习概况" })).not.toBeInTheDocument();
  });
});
describe("退出和授权失效", () => {
  it("设置页退出确认后回登录", async () => {
    handler = (url) =>
      url === "/api/auth/me" ? reply(teacher) : reply(null, 204);
    start("/teacher/settings");
    fireEvent.click(await screen.findByRole("button", { name: "退出登录" }));
    expect(await screen.findByLabelText("教师账号")).toBeInTheDocument();
    expect(screen.queryByText("陈老师")).not.toBeInTheDocument();
  });
  it("退出结果未知时隐藏资料并提供重试", async () => {
    handler = (url) =>
      url === "/api/auth/me"
        ? reply(teacher)
        : Promise.reject(new TypeError("offline"));
    start("/teacher/settings");
    fireEvent.click(await screen.findByRole("button", { name: "退出登录" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "退出结果尚未确认",
    );
    expect(screen.queryByText("陈老师")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "退出登录" })).toBeEnabled();
  });
  it("收到401事件后不继续展示原正文", async () => {
    handler = (url) =>
      url === "/api/auth/me"
        ? reply({ ...student, onboarding_completed: true })
        : reply({ student_number: "20260001" });
    start("/student/home");
    await screen.findByText("今天，从一个好问题开始");
    await act(async () => window.dispatchEvent(new Event("chemai:expired")));
    expect(await screen.findByLabelText("学生学号")).toBeInTheDocument();
    expect(
      screen.queryByText("今天，从一个好问题开始"),
    ).not.toBeInTheDocument();
  });
});
