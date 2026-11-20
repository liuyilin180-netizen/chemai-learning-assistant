import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import { AIChat, AIGrading } from "./Assistance";

const response = (data: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
let actor: { id: string; role: string; display_name: string };
let row: ReturnType<typeof makeRun>;
let mutate: (url: string, init?: RequestInit) => Promise<Response>;
const applied = vi.fn();
function makeRun() {
  return {
    id: "ai-one",
    kind: "chat",
    state: "planned",
    scope_digest: "a".repeat(64),
    max_http_requests: 1,
    max_cost_cny: "0.05",
    model: "deepseek-flash",
    previous_unknown: false,
    stale: false,
    applied_version: null,
    can_apply: false,
    error_message: "",
    draft_version: 0,
    base_grade_version: 0,
    items: [
      {
        position: 0,
        status: "correct",
        score: null,
        confirmed: true,
        reason: "独立参考匹配与模型一致",
      },
    ],
    messages: [{ role: "user", content: "解释摩尔质量" }],
    reply: "",
  };
}
function Controls() {
  const auth = useAuth();
  return <button onClick={() => auth.clear()}>退出测试身份</button>;
}
function mount(grading = false, blocked = false) {
  return render(
    <MemoryRouter>
      <AuthProvider>
        {grading ? (
          <AIGrading
            attemptId="attempt-one"
            blocked={blocked}
            onApplied={applied}
          />
        ) : (
          <AIChat />
        )}
        <Controls />
      </AuthProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  sessionStorage.clear();
  applied.mockClear();
  actor = { id: "student-demo", role: "student", display_name: "测试学生" };
  row = makeRun();
  mutate = async (url, init) => {
    if (url.endsWith("/plans")) {
      const body = JSON.parse(String(init?.body));
      row.kind = body.kind;
      if (body.message)
        row.messages = [{ role: "user", content: body.message }];
    }
    if (url.endsWith("/confirm")) row.state = "authorized";
    if (url.endsWith("/process")) {
      row.state = "succeeded";
      row.reply = "真实适配流程的模拟回答";
      row.can_apply = true;
    }
    if (url.endsWith("/apply")) return response({ draft_version: 1 });
    return response({ ...row });
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith("/auth/me")) return response(actor);
      if (url.includes("/assistance/status"))
        return response({ available: true, reason: "", history: [] });
      return mutate(url, init);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function posts(suffix = "") {
  return vi
    .mocked(fetch)
    .mock.calls.filter(
      ([url, init]) => init?.method === "POST" && String(url).endsWith(suffix),
    );
}

async function ready() {
  await waitFor(() =>
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url]) => String(url).includes("/assistance/status")),
    ).toBe(true),
  );
}

it.each(["student", "teacher"])("普通AI框仅主动发送触发，空输入与打开不调用，结果不是预设填充（%s）", async (role) => {
  actor = { id: `${role}-demo`, role, display_name: "测试身份" };
  mount();
  await ready();
  expect(screen.queryByText(/发送即同意外发至DeepSeek/)).not.toBeInTheDocument();
  expect(posts()).toHaveLength(0);
  expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("输入AI消息"), {
    target: { value: "解释摩尔质量" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText("真实适配流程的模拟回答");
  expect(posts("/process")).toHaveLength(1);
  await waitFor(() =>
    expect(screen.getByLabelText("输入AI消息")).toHaveValue(""),
  );
  expect(screen.queryByText("检索依据")).not.toBeInTheDocument();
});

it("教师六个快捷指令只填写输入框，不自动发送或执行业务", async () => {
  actor = { id: "teacher-demo", role: "teacher", display_name: "教师" };
  mount();
  await ready();
  const topics = document.querySelector(".chat-topics") as HTMLElement;
  expect(within(topics).getAllByRole("button")).toHaveLength(6);
  for (const name of ["配平方程式", "出题练习", "模拟实验", "讲解概念", "查真题", "错题诊断"]) {
    fireEvent.click(within(topics).getByRole("button", { name: new RegExp(name) }));
    expect(screen.getByLabelText("输入AI消息")).not.toHaveValue("");
    expect(posts()).toHaveLength(0);
  }
});

it("学生未发送草稿在新对话之间独立，重挂载后仍能打开", async () => {
  const view = mount(); await ready();
  fireEvent.change(screen.getByLabelText("输入AI消息"), { target: { value: "未发送的问题甲" } });
  fireEvent.click(screen.getByRole("button", { name: "开始新对话" }));
  fireEvent.change(screen.getByLabelText("输入AI消息"), { target: { value: "未发送的问题乙" } });
  view.unmount(); mount(); await ready();
  await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeEnabled());
  expect(screen.getByLabelText("输入AI消息")).toHaveValue("未发送的问题乙");
  fireEvent.click(screen.getByRole("button", { name: "查看对话历史" }));
  fireEvent.click(screen.getByRole("button", { name: /未发送的问题甲 · 草稿/ }));
  expect(screen.getByLabelText("输入AI消息")).toHaveValue("未发送的问题甲");
  expect(screen.queryByRole("dialog", { name: "对话历史" })).not.toBeInTheDocument();
  expect(posts()).toHaveLength(0);
});

it("学生成功只清除已发送文字，恢复历史保留续问草稿", async () => {
  const view = mount(); await ready();
  fireEvent.change(screen.getByLabelText("输入AI消息"), { target: { value: "解释摩尔质量" } });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText("真实适配流程的模拟回答");
  await waitFor(() => expect(screen.getByLabelText("输入AI消息")).toHaveValue(""));
  fireEvent.change(screen.getByLabelText("输入AI消息"), { target: { value: "未发送的续问" } });
  view.unmount(); mount();
  await screen.findByText("真实适配流程的模拟回答");
  expect(screen.getByLabelText("输入AI消息")).toHaveValue("未发送的续问");
  expect(posts("/process")).toHaveLength(1);
});

it("计划明确拒绝保留输入并恢复发送，不执行模型请求", async () => {
  mutate = async () => response({ code: "AI_CHAT_INPUT_LIMIT", message: "对话超过输入限制" }, 422);
  mount(); await ready();
  fireEvent.change(screen.getByLabelText("输入AI消息"), { target: { value: "较长的问题" } });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText(/本次未创建请求/);
  expect(screen.getByLabelText("输入AI消息")).toHaveValue("较长的问题");
  fireEvent.change(screen.getByLabelText("输入AI消息"), { target: { value: "修改后的问题" } });
  expect(screen.getByRole("button", { name: "发送" })).toBeEnabled();
  expect(posts("/process")).toHaveLength(0);
  expect(sessionStorage.getItem("chemai:assistance:student-demo:chat")).toBeNull();
});

it("未知计划响应及暂时404不解除锁或自动重放", async () => {
  mutate = async url => {
    if (url.endsWith("/plans")) throw new TypeError("response lost");
    return response({ code: "AI_RUN_NOT_FOUND", message: "暂未查到" }, 404);
  };
  mount(); await ready();
  fireEvent.change(screen.getByLabelText("输入AI消息"), { target: { value: "保留未知请求的问题" } });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText(/操作结果不明确时请查询原记录/);
  fireEvent.click(screen.getByRole("button", { name: "查询本次AI记录" }));
  await screen.findByText(/暂未查到/);
  expect(screen.getByLabelText("输入AI消息")).toHaveValue("保留未知请求的问题");
  expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  expect(posts("/plans")).toHaveLength(1);
  expect(posts("/process")).toHaveLength(0);
});

it("教师符号替换选中内容且草稿重挂载保留，退出清理，不自动发送", async () => {
  actor = { id: "teacher-demo", role: "teacher", display_name: "教师" };
  const view = mount(); await ready();
  const input = screen.getByLabelText("输入AI消息") as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "Fe+OH" } }); input.setSelectionRange(2, 3);
  fireEvent.click(screen.getByRole("button", { name: "插入⇌" })); expect(input).toHaveValue("Fe⇌OH");
  view.unmount(); mount(); await ready(); expect(screen.getByLabelText("输入AI消息")).toHaveValue("Fe⇌OH");
  expect(posts()).toHaveLength(0); fireEvent.click(screen.getByRole("button", { name: "退出测试身份" }));
  expect(Object.keys(sessionStorage).some(k => k.includes("chat-draft:"))).toBe(false);
});

it("教师回复成功清理发送草稿，但恢复已完成记录不清除未发送续问", async () => {
  actor = { id: "teacher-demo", role: "teacher", display_name: "教师" };
  const view = mount(); await ready();
  fireEvent.change(screen.getByLabelText("输入AI消息"), { target: { value: "解释摩尔质量" } });
  fireEvent.click(screen.getByRole("button", { name: "发送" })); await screen.findByText("真实适配流程的模拟回答");
  await waitFor(() => expect(screen.getByLabelText("输入AI消息")).toHaveValue(""));
  fireEvent.change(screen.getByLabelText("输入AI消息"), { target: { value: "尚未发送的续问" } }); view.unmount();
  mount(); await screen.findByText("真实适配流程的模拟回答"); expect(screen.getByLabelText("输入AI消息")).toHaveValue("尚未发送的续问");
  expect(posts("/process")).toHaveLength(1);
});

it("教师预览后明确确认，自动核对项采用为草稿但不发布成绩", async () => {
  actor = { id: "teacher-demo", role: "teacher", display_name: "教师" };
  mount(true);
  const preview = screen.getByRole("button", { name: "预览AI判卷范围" });
  await waitFor(() => expect(preview).toBeEnabled());
  fireEvent.click(preview);
  const confirm = await screen.findByRole("button", {
    name: "确认并执行本次AI",
  });
  expect(confirm).toBeDisabled();
  expect(posts("/process")).toHaveLength(0);
  fireEvent.click(screen.getByLabelText("同意本次AI范围及费用上限"));
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);
  await screen.findByText("第1题 · 自动核对通过");
  fireEvent.click(screen.getByRole("button", { name: "采用到评分草稿" }));
  await waitFor(() => expect(applied).toHaveBeenCalledOnce());
  expect(posts("/publish")).toHaveLength(0);
});

it("发送响应丢失后查询原记录，不再次执行", async () => {
  const normal = mutate;
  mutate = async (url, init) => {
    const result = await normal(url, init);
    if (url.endsWith("/process")) throw new TypeError("response lost");
    return result;
  };
  mount();
  await ready();
  fireEvent.change(screen.getByLabelText("输入AI消息"), {
    target: { value: "解释摩尔质量" },
  });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "发送" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText(/操作结果不明确时请查询原记录/);
  fireEvent.click(screen.getByRole("button", { name: "查询本次AI记录" }));
  await screen.findByText("真实适配流程的模拟回答");
  expect(posts("/process")).toHaveLength(1);
});

it("刷新恢复已确认消息只查询，需点击才继续请求", async () => {
  row.state = "authorized";
  sessionStorage.setItem(
    "chemai:assistance:student-demo:chat",
    JSON.stringify({ key: "prior-key", id: row.id }),
  );
  mount();
  await ready();
  await screen.findByRole("button", { name: "执行已确认的请求" });
  expect(posts()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "执行已确认的请求" }));
  await screen.findByText("真实适配流程的模拟回答");
  expect(posts("/process")).toHaveLength(1);
});

it("结果未知的同范围新消息需要额外费用确认", async () => {
  row.previous_unknown = true;
  mount();
  await ready();
  fireEvent.change(screen.getByLabelText("输入AI消息"), {
    target: { value: "解释摩尔质量" },
  });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "发送" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  const confirm = await screen.findByRole("button", {
    name: "确认并执行本次AI",
  });
  expect(confirm).toBeDisabled();
  expect(posts("/process")).toHaveLength(0);
  fireEvent.click(screen.getByLabelText("确认此前结果未知，本次可能重复计费"));
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);
  await screen.findByText("真实适配流程的模拟回答");
  expect(
    JSON.parse(String(posts("/confirm")[0]?.[1]?.body))
      .acknowledge_unknown_previous,
  ).toBe(true);
});

it("未保存评分阻止AI覆盖；陈旧结果不能采用", async () => {
  actor = { id: "teacher-demo", role: "teacher", display_name: "教师" };
  mount(true, true);
  expect(screen.getByRole("button", { name: "预览AI判卷范围" })).toBeDisabled();
  cleanup();
  row.kind = "grading";
  row.state = "succeeded";
  row.stale = true;
  sessionStorage.setItem(
    "chemai:assistance:teacher-demo:grading:attempt-one",
    JSON.stringify({ key: "old-key", id: row.id }),
  );
  mount(true);
  await screen.findByText(
    "评分输入已变化，原AI记录仅供查看，不能覆盖当前草稿。",
  );
  expect(screen.getByRole("button", { name: "采用到评分草稿" })).toBeDisabled();
});

it("退出后清除本身份消息缓存及已显示回复", async () => {
  row.state = "succeeded";
  row.reply = "本身份私有回答";
  sessionStorage.setItem(
    "chemai:assistance:student-demo:chat",
    JSON.stringify({ key: "old-key", id: row.id }),
  );
  mount();
  await ready();
  await screen.findByText("本身份私有回答");
  sessionStorage.setItem("chemai:student-management:teacher", "private");
  sessionStorage.setItem("chemai:student-plan:teacher:student", "private");
  fireEvent.click(screen.getByRole("button", { name: "退出测试身份" }));
  await waitFor(() =>
    expect(screen.queryByText("本身份私有回答")).not.toBeInTheDocument(),
  );
  expect(
    Object.keys(sessionStorage).filter((x) =>
      x.startsWith("chemai:assistance:"),
    ),
  ).toHaveLength(0);
  expect(posts()).toHaveLength(0);
  expect(sessionStorage.getItem("chemai:student-management:teacher")).toBeNull();
  expect(sessionStorage.getItem("chemai:student-plan:teacher:student")).toBeNull();
});

it("原型主题卡只填入输入，历史抽屉和新对话不自动外发", async () => {
  mount();
  await ready();
  fireEvent.click(screen.getByRole("button", { name: /方程式配平/ }));
  expect(screen.getByLabelText("输入AI消息")).toHaveValue(
    "请引导我配平方程式，我会补充反应物与条件。",
  );
  expect(posts()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "查看对话历史" }));
  expect(screen.getByRole("dialog", { name: "对话历史" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "关闭对话历史" }));
  fireEvent.click(screen.getByRole("button", { name: "开始新对话" }));
  expect(screen.getByLabelText("输入AI消息")).toHaveValue("");
  expect(posts()).toHaveLength(0);
});
