import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
import { FormulaText, QuestionPreview } from "./ChemContent";
import { isoDate, inputDate, localDate } from "./TeachingContent";

const teacher = { id: "teacher-demo", role: "teacher", display_name: "陈老师" };
const content = {
  title: "课程素材 T1",
  question_type: "single_choice",
  stem: "已拆分题干 $\\mathrm{NaClO}$",
  choices: ["选项甲", "选项乙"],
  answer: "A",
  analysis: "原答案依据",
  issues: [],
  reviewed_materials: true,
  assets: [],
  tables: [],
};
const q = {
  id: "q1",
  version: 1,
  content,
  source: { label: "课程来源", adaptations: ["按原页核对"] },
  source_assets: [],
  issues: [],
  confirmed_current: false,
  revisions: [{ id: "r1", version: 1, content }],
};
const paper = {
  id: "p1",
  version: 1,
  content: {
    title: "测试考试",
    kind: "exam",
    items: [{ revision_id: "r1", score: null }],
  },
};
const policy = { deadline: null, answers_at: null };
const snapshot = {
  title: "测试考试",
  kind: "exam",
  items: [{ revision_id: "r1", version: 1, content, score: null }],
  recipients: [{ id: "s1", display_name: "小林", student_number: "20260001" }],
  policy,
  total_score: null,
  score_state: "none",
};
const task = { id: "t1", snapshot, policy_version: 1, policy };
const reply = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
let handler: (path: string, options?: RequestInit) => Promise<Response>;
let posts: { path: string; body: Record<string, unknown> }[];
beforeEach(() => {
  sessionStorage.clear();
  posts = [];
  handler = (path, options) => {
    if (path === "/api/auth/me") return reply(teacher);
    if (path === "/api/teacher/questions/q1") return reply(q);
    if (path.includes("/teacher/questions?"))
      return reply({ items: [q], total: 1 });
    if (path === "/api/teacher/papers/p1") return reply(paper);
    if (path === "/api/teacher/papers") return reply({ items: [paper] });
    if (path === "/api/teacher/classes")
      return reply({ items: [{ id: "c1", name: "1班" }] });
    if (path.includes("/teacher/roster?"))
      return reply({
        items: [{ id: "s1", display_name: "小林", student_number: "20260001" }],
        total: 1,
      });
    if (path.endsWith("publication-preview"))
      return reply({ id: "prev1", snapshot });
    if (path === "/api/teacher/publications" && options?.method === "POST")
      return reply(task);
    if (path === "/api/teacher/publications/t1") return reply(task);
    if (path === "/api/teacher/publications") return reply({ items: [task] });
    if (path.endsWith("/draft")) return reply({ ...q, version: 2 });
    if (path.endsWith("/confirm"))
      return reply({ ...q, confirmed_current: true });
    return reply({ message: "未配置测试响应" }, 404);
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, options?: RequestInit) => {
      if (options?.method === "POST")
        posts.push({ path, body: JSON.parse(String(options.body)) });
      return handler(path, options);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  );
}

it("shows editable source and prevents confirming unsaved changes", async () => {
  open("/teacher/questions/q1");
  const stem = await screen.findByLabelText("题干");
  fireEvent.change(stem, { target: { value: "自己的修改" } });
  expect(screen.getByText("有尚未保存的修改")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "确认此版本可用于组卷" }),
  ).toBeDisabled();
  expect(posts).toHaveLength(0);
});

it("retains question input on stale-version failure", async () => {
  const original = handler;
  handler = (p, o) =>
    p.endsWith("/draft")
      ? reply({ message: "版本冲突，请核对最新版本" }, 409)
      : original(p, o);
  open("/teacher/questions/q1");
  fireEvent.change(await screen.findByLabelText("题干"), {
    target: { value: "保留的输入" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存题目草稿" }));
  await screen.findByText("版本冲突，请核对最新版本");
  expect(screen.getByLabelText("题干")).toHaveValue("保留的输入");
});

it("unknown save pauses mutations and recovers original without another post", async () => {
  const original = handler;
  handler = (p, o) =>
    p.endsWith("/draft")
      ? Promise.reject(new TypeError("lost"))
      : p.includes("/operations?")
        ? reply({ kind: "question-save", target_id: "q1", result: q })
        : original(p, o);
  open("/teacher/questions/q1");
  fireEvent.change(await screen.findByLabelText("题干"), {
    target: { value: "未确认输入" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存题目草稿" }));
  await screen.findByText("保存题目草稿：结果待确认");
  expect(screen.getByRole("button", { name: "保存题目草稿" })).toBeDisabled();
  expect(
    sessionStorage.getItem("chemai:content-operation:teacher-demo"),
  ).not.toContain("未确认输入");
  fireEvent.click(screen.getByRole("button", { name: "核对原操作结果" }));
  await screen.findByText("已找回原操作结果，没有重复执行");
  expect(posts).toHaveLength(1);
});

it("server review rejection is not shown as confirmed", async () => {
  const original = handler;
  handler = (p, o) =>
    p.endsWith("/confirm")
      ? reply({ message: "尚缺必要题图" }, 422)
      : original(p, o);
  open("/teacher/questions/q1");
  fireEvent.click(
    await screen.findByRole("button", { name: "确认此版本可用于组卷" }),
  );
  await screen.findByText("尚缺必要题图");
  expect(screen.queryByText("操作已确认成功")).toBeNull();
});

it("publication requires an explicit preview and separate confirmation", async () => {
  open("/teacher/papers/p1");
  await screen.findByRole("option", { name: "1班" });
  fireEvent.change(await screen.findByLabelText("目标班级"), {
    target: { value: "c1" },
  });
  fireEvent.click(await screen.findByLabelText("小林 · 20260001"));
  expect(
    posts.filter((x) => x.path === "/api/teacher/publications"),
  ).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "预览发布" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "确认发布给这1位学生" }),
  );
  await screen.findByRole("heading", { name: "已发布内容快照" });
  expect(
    posts.filter((x) => x.path === "/api/teacher/publications"),
  ).toHaveLength(1);
});

it("dirty paper cannot preview and failed save retains title", async () => {
  const original = handler;
  handler = (p, o) =>
    p.endsWith("/draft")
      ? reply({ message: "组卷保存冲突" }, 409)
      : original(p, o);
  open("/teacher/papers/p1");
  fireEvent.change(await screen.findByLabelText("任务名称"), {
    target: { value: "保留组卷" },
  });
  expect(screen.getByRole("button", { name: "预览发布" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "保存组卷草稿" }));
  await screen.findByText("组卷保存冲突");
  expect(screen.getByLabelText("任务名称")).toHaveValue("保留组卷");
});

it("late publication preview cannot restore stale settings", async () => {
  let finish: (r: Response) => void = () => {};
  const original = handler;
  handler = (p, o) =>
    p.endsWith("publication-preview")
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : original(p, o);
  open("/teacher/papers/p1");
  await screen.findByRole("option", { name: "1班" });
  fireEvent.change(await screen.findByLabelText("目标班级"), {
    target: { value: "c1" },
  });
  fireEvent.click(await screen.findByLabelText("小林 · 20260001"));
  fireEvent.click(screen.getByRole("button", { name: "预览发布" }));
  await waitFor(() =>
    expect(posts.some((p) => p.path.endsWith("publication-preview"))).toBe(
      true,
    ),
  );
  fireEvent.change(
    screen.getByLabelText("全卷参考答案统一开放时间（可不填）"),
    { target: { value: "2027-01-02T12:00" } },
  );
  await act(async () => {
    finish(new Response(JSON.stringify({ id: "old-preview", snapshot })));
  });
  expect(
    screen.queryByRole("button", { name: "确认发布给这1位学生" }),
  ).toBeNull();
});

it("setting conflict keeps entered time", async () => {
  const original = handler;
  handler = (p, o) =>
    p.endsWith("/policy")
      ? reply({ message: "设置已更新" }, 409)
      : original(p, o);
  open("/teacher/publications/t1");
  const input =
    await screen.findByLabelText("全卷参考答案统一开放时间（可不填）");
  fireEvent.change(input, { target: { value: "2027-01-01T12:00" } });
  fireEvent.click(screen.getByRole("button", { name: "确认更新任务设置" }));
  await screen.findByText("设置已更新");
  expect(input).toHaveValue("2027-01-01T12:00");
});

it("student discovery displays actual cutoff and no fake answering button", async () => {
  const original = handler;
  handler = (p, o) =>
    p === "/api/auth/me"
      ? reply({
          id: "s1",
          role: "student",
          display_name: "小林",
          onboarding_completed: true,
        })
      : p === "/api/student/tasks"
        ? reply({
            items: [
              {
                id: "t1",
                title: "已分配练习",
                kind: "practice",
                question_count: 2,
                deadline: "2026-01-01T00:00:00Z",
                deadline_reached: true,
              },
            ],
          })
        : original(p, o);
  open("/student/tasks");
  await screen.findByText("已分配练习");
  expect(screen.getByText("本轮已到截止时间")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "开始作答" })).toBeNull();
});

it("unlimited redo displays its own deadline and completed tab survives reload-style mounting", async () => {
  const original = handler;
  handler = (p, o) => p === "/api/auth/me" ? reply({ id: "s1", role: "student", display_name: "小林", onboarding_completed: true }) : p === "/api/student/tasks" ? reply({ items: [
    { id: "t1", title: "独立重做", kind: "practice", question_count: 2, deadline: null, first_deadline: "2026-01-01T00:00:00Z", round_no: 1, deadline_reached: false, learning_state: "in_progress" },
    { id: "t2", title: "已交卷练习", kind: "practice", question_count: 2, deadline: "2026-01-01T00:00:00Z", round_no: 0, deadline_reached: true, learning_state: "completed", attempt_id: "a2", grade_version: 1 },
  ] }) : original(p, o);
  const view = open("/student/tasks"); await screen.findByText("独立重做");
  expect(screen.getByText("2题 · 重做1截止：未设置")).toBeInTheDocument();
  expect(screen.queryByText("本轮已到截止时间")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "已完成（1）" }));
  expect(screen.getByRole("link", { name: "查看结果" })).toHaveAttribute("href", "/student/attempts/a2/result");
  view.unmount(); open("/student/tasks?tab=completed"); await screen.findByText("已交卷练习");
  expect(screen.getByRole("button", { name: "已完成（1）" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByText("本轮已到截止时间")).not.toBeInTheDocument(); expect(posts).toHaveLength(0);
});

it("late task response cannot reappear after identity expires", async () => {
  let finish: (x: Response) => void = () => {};
  handler = (p) =>
    p === "/api/auth/me"
      ? reply({
          id: "s1",
          role: "student",
          display_name: "小林",
          onboarding_completed: true,
        })
      : new Promise((resolve) => {
          finish = resolve;
        });
  open("/student/tasks");
  await screen.findByText("查看教师布置的任务、作答进度与本轮结果。");
  await act(async () => {
    window.dispatchEvent(new Event("chemai:expired"));
  });
  await act(async () => {
    finish(
      new Response(
        JSON.stringify({ items: [{ id: "secret", title: "旧身份任务" }] }),
      ),
    );
  });
  expect(screen.queryByText("旧身份任务")).toBeNull();
});

it("formula rendering treats source HTML and URL commands as untrusted", () => {
  const r = render(
    <FormulaText
      text={
        "<img src=x onerror=alert(1)> $\\href{javascript:alert(1)}{bad}$ $\\mathrm{CH_3OH}$"
      }
    />,
  );
  expect(r.container.querySelector("img")).toBeNull();
  expect(r.container.querySelector("a")).toBeNull();
  expect(r.container.querySelector(".katex")).toBeTruthy();
});

it("table text and malformed formula remain readable", () => {
  const r = render(
    <QuestionPreview
      content={{
        ...content,
        stem: "$\\badcommand{$",
        tables: [[["<script>x</script>", "$x_2$"]]],
      }}
    />,
  );
  expect(r.container.querySelector("script")).toBeNull();
  expect(r.container.querySelector("td")?.textContent).toContain("<script>");
  expect(r.container.textContent).toContain("\\badcommand");
});

it("date editing always uses Beijing time independently of browser timezone", () => {
  expect(isoDate("2027-01-01T12:00")).toBe("2027-01-01T12:00:00+08:00");
  expect(inputDate("2027-01-01T04:00:00Z")).toBe("2027-01-01T12:00");
  expect(localDate(null)).toBe("未设置");
});
