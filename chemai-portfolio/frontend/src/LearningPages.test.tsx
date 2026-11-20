import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "./App";
import { AuthProvider } from "./auth";
import type { Review } from "./learning-types";

const question = {
  question_id: "q1",
  revision_id: "r1",
  title: "核对题一",
  version: 1,
  question_type: "single_choice",
  stem: "选择正确说法",
  choices: ["甲", "乙"],
  assets: [],
  tables: [],
  max_score: 6,
};
const meta = {
  id: "a1",
  task_id: "t1",
  round_no: 0,
  state: "draft",
  version: 1,
  submitted_at: null,
  grade_version: 0,
};
const sum = {
  correct: 1,
  partial: 0,
  wrong: 1,
  pending: 0,
  graded: 2,
  correct_rate: 0.5,
  score: 6,
  maximum: 12,
  score_state: "complete",
};
const wrongBase = {
  id: "w1",
  version: 1,
  question,
  active: true,
  archived: false,
  mastered: false,
  mastery_source: null,
  auto_enabled: true,
  created_at: 100,
  original_answer: "A",
  was_blank: false,
  answer_available: false,
  evidence: [{ attempt_id: "a1", round_no: 0, grade_version: 1, active: true }],
};
let attempt: typeof meta & {
  answers: string[];
  deadline: string | null;
  read_only: boolean;
  server_time: number;
};
let role: "student" | "teacher";
let wrong = { ...wrongBase };
let grading: any;
let handler: (p: string, o?: RequestInit) => Promise<Response>;
let posts: { p: string; body: any }[];
const reply = (x: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(x), { status }));
beforeEach(() => {
  sessionStorage.clear();
  role = "student";
  posts = [];
  wrong = { ...wrongBase };
  attempt = {
    ...meta,
    answers: ["", ""],
    deadline: null,
    read_only: false,
    server_time: Math.floor(Date.now() / 1000),
  };
  const teacherContent = {
    title: "核对题一",
    question_type: "single_choice",
    stem: "选择正确说法",
    choices: ["甲", "乙"],
    answer: "B",
    analysis: "参考依据",
    assets: [],
    tables: [],
    issues: [],
    reviewed_materials: true,
  };
  grading = {
    attempt: { ...meta, state: "submitted" },
    student: { id: "s1", name: "小林", number: "20260001" },
    snapshot: {
      title: "整批作答任务",
      kind: "practice",
      items: [
        { content: teacherContent, score: 6 },
        { content: teacherContent, score: 6 },
      ],
    },
    original_answers: ["A", "B"],
    draft: {
      saved_for_current_base: false,
      version: 0,
      base_grade_version: 0,
      items: [
        { status: "wrong", score: 0, confirmed: false },
        { status: "correct", score: 6, confirmed: false },
      ],
      reason: null,
      note: "",
    },
    official: null,
    history: [],
    reason_categories: [{ id: "decision", label: "判定修正" }],
  };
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
  handler = async (p, o) => {
    const body = o?.body ? JSON.parse(String(o.body)) : null;
    if (p === "/api/auth/me")
      return reply({
        id: role === "student" ? "s1" : "teacher-demo",
        role,
        display_name: "测试身份",
        onboarding_completed: true,
      });
    if (p === "/api/student/tasks/t1")
      return reply({
        id: "t1",
        title: "整批作答任务",
        kind: "practice",
        questions: [
          question,
          {
            ...question,
            question_id: "q2",
            revision_id: "r2",
            title: "核对题二",
          },
        ],
        deadline: null,
        attempts: [attempt],
        grants: [],
        server_time: attempt.server_time,
      });
    if (p === "/api/student/attempts/a1") return reply(attempt);
    if (p === "/api/student/attempts/a1/draft") {
      attempt = {
        ...attempt,
        version: attempt.version + 1,
        answers: body.answers,
      };
      return reply(attempt);
    }
    if (p === "/api/student/attempts/a1/submit") {
      if (attempt.answers.some((x) => !x.trim()) && !body.confirm_unanswered)
        return reply({
          requires_confirmation: true,
          unanswered: attempt.answers
            .map((x, i) => (!x.trim() ? i + 1 : null))
            .filter(Boolean),
        });
      attempt.state = "submitted";
      return reply(attempt);
    }
    if (p === "/api/student/attempts/a1/result")
      return reply({
        attempt,
        title: "整批作答任务",
        kind: "practice",
        status: "awaiting_teacher",
        official: null,
        items: [
          { index: 0, question, original_answer: "A", answer_available: false },
        ],
      });
    if (p === "/api/teacher/grading") return reply({ items: [] });
    if (p === "/api/teacher/grading/a1") return reply(grading);
    if (p === "/api/teacher/grading/a1/draft") {
      grading.draft = {
        saved_for_current_base: true,
        version: grading.draft.version + 1,
        base_grade_version: body.base_grade_version,
        items: body.items,
        reason: body.reason,
        note: body.note,
      };
      return reply({ draft_version: grading.draft.version });
    }
    if (p === "/api/teacher/grading/a1/publish") {
      grading.official = {
        version: (grading.official?.version ?? 0) + 1,
        summary: sum,
        items: grading.draft.items,
        published_at: 100,
      };
      grading.history = [...grading.history, grading.official];
      grading.draft.base_grade_version = grading.official.version;
      grading.draft.saved_for_current_base = false;
      grading.draft.reason = null;
      grading.draft.note = "";
      return reply({
        attempt_id: "a1",
        grade_version: grading.official.version,
      });
    }
    if (p.startsWith("/api/teacher/tasks/")) return reply({ items: [] });
    if (p.startsWith("/api/student/wrong?")) {
      const params = new URL(p, "http://x").searchParams;
      const yes = params.get("archived") === "true";
      return reply({
        items: wrong.archived === yes && !params.get("q") ? [wrong] : [],
        counts: {
          total: 1,
          archived: Number(wrong.archived),
          mastered: Number(wrong.mastered),
        },
      });
    }
    if (p === "/api/student/wrong")
      return reply({
        items: [wrong],
        counts: { total: 1, archived: 0, mastered: 0 },
      });
    if (p === "/api/student/wrong/w1") return reply(wrong);
    if (p === "/api/student/wrong/w1/variants") return reply({ items: [] });
    if (p === "/api/student/wrong/w1/state") {
      wrong = {
        ...wrong,
        version: wrong.version + 1,
        archived:
          body.action === "archive"
            ? true
            : body.action === "unarchive"
              ? false
              : wrong.archived,
        mastered:
          body.action === "master"
            ? true
            : body.action === "unmaster"
              ? false
              : wrong.mastered,
        auto_enabled:
          body.action === "master"
            ? false
            : body.action === "unmaster"
              ? true
              : wrong.auto_enabled,
      };
      return reply({ wrong_id: "w1", version: wrong.version });
    }
    if (p === "/api/student/reviews") return reply({ items: [] });
    return reply({ message: "未设置测试响应" }, 404);
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((p: string, o?: RequestInit) => {
      if (o?.method === "POST")
        posts.push({ p, body: JSON.parse(String(o.body)) });
      return handler(p, o);
    }),
  );
});

it("expands just one newest wrong question and retains the selected row in the URL", async () => {
  const original = handler;
  handler = (p,o) => p.startsWith("/api/student/wrong?") ? reply({ items: [{ ...wrongBase, id:"w2", created_at:50, question:{...question,title:"较早错题"} }, wrong], counts:{} }) : p === "/api/student/wrong/w2/variants" ? reply({items:[]}) : original(p,o);
  open("/student/wrong");
  await screen.findByRole("button", {name:"标记已掌握"});
  const rows = document.querySelectorAll(".wrong-card");
  expect(rows[0]).toHaveTextContent("核对题一");
  expect(document.querySelectorAll('.wrong-expand[aria-expanded="true"]')).toHaveLength(1);
  fireEvent.click(within(rows[1] as HTMLElement).getByRole("button",{name:/选择正确说法/}));
  expect(within(rows[0] as HTMLElement).queryByText(/本人原答案/)).not.toBeInTheDocument();
  expect(within(rows[1] as HTMLElement).getByText(/本人原答案/)).toBeInTheDocument();
  expect(within(rows[1] as HTMLElement).queryByRole("link",{name:"详情与记录"})).not.toBeInTheDocument();
});

it("keeps mixed prose and several nuclear formulas together when expanding a wrong question", async () => {
  wrong={...wrong,question:{...question,stem:"1934年用α粒子 $^{4}_{2}\\mathrm{He}$ 轰击金属 $^{W}_{Z}\\mathrm{X}$，得到核素 $^{30}_{Z+2}\\mathrm{Y}$。请判断。"}};
  open("/student/wrong");
  await waitFor(()=>expect(document.querySelector('.wrong-expand')).not.toBeNull());
  const toggle=document.querySelector('.wrong-expand')!;
  const text=toggle.querySelector('.wrong-expand-text')!;
  expect(text).toHaveTextContent("1934年用α粒子");
  expect(text).toHaveTextContent("请判断。");
  expect(text.querySelectorAll('.formula')).toHaveLength(3);
  expect(toggle.children).toHaveLength(2);
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded','false');
  expect(toggle.querySelector('.wrong-expand-text')).toBe(text);
});

it("derives an archived detail return from its authorized record after a direct reload", async () => {
  wrong = {...wrong, archived:true};
  open("/student/wrong/w1");
  await screen.findByRole("heading",{name:"错误依据与历史"});
  await waitFor(() => expect(screen.getByRole("link",{name:"返回错题本"})).toHaveAttribute("href","/student/wrong?tab=archived&open=w1"));
  fireEvent.click(screen.getByRole("link",{name:"返回错题本"}));
  expect(await screen.findByRole("button",{name:"标记已掌握"})).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"取消归档"})).not.toBeInTheDocument();
  expect(screen.getByRole("button",{name:"已归档"})).toHaveAttribute("aria-pressed","true");
  expect(posts).toHaveLength(0);
});

it("preserves unsaved classification input on blocked storage and supports an explicit retry", async () => {
  open("/student/wrong");
  await screen.findByRole("button",{name:"标记已掌握"});
  const original = Storage.prototype.setItem;
  const spy=vi.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,key,value){if(key.startsWith("chemai:wrong-tags:"))throw new DOMException("blocked","QuotaExceededError");original.call(this,key,value);});
  fireEvent.click(screen.getByText(/分类标签/));
  fireEvent.change(screen.getByLabelText("标注知识点"),{target:{value:"化学平衡"}});
  expect(await screen.findByRole("alert")).toHaveTextContent("分类标签尚未保存");
  expect(screen.getByLabelText("标注知识点")).toHaveValue("化学平衡");
  spy.mockRestore();fireEvent.click(screen.getByRole("button",{name:"重试保存标签"}));
  await waitFor(()=>expect(screen.queryByText(/分类标签尚未保存/)).not.toBeInTheDocument());
  expect(sessionStorage.getItem("chemai:wrong-tags:s1")).toContain("化学平衡");
  expect(posts).toHaveLength(0);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function open(path: string, state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: path, state }]}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  );
}

it("personal-center child pages return to mine without a competing home or AI return", async () => {
  open("/student/settings");
  await screen.findByRole("heading", { name: "个人中心" });
  expect(screen.queryByRole("link", { name: /^亲子绑定/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "退出登录" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "查看我的错题" })).not.toBeInTheDocument();
  for (const name of [/^复习中心/, /^学习报告/, /^学习计划/, /^个人设置/]) {
    fireEvent.click(screen.getByRole("link", { name }));
    const back = await screen.findByRole("link", { name: "返回我的" });
    expect(back).toHaveAttribute("href", "/student/settings");
    expect(screen.queryByRole("link", { name: /返回首页|返回AI助教|返回错题本/ })).not.toBeInTheDocument();
    fireEvent.click(back);
    await screen.findByRole("heading", { name: "个人中心" });
  }
  expect(posts).toHaveLength(0);
});

it("direct review uses the wrong-book parent and rejects cross-role return origins", async () => {
  open("/student/review", { returnTo: "/parent/settings" });
  await screen.findByRole("heading", { name: "复习中心" });
  expect(screen.getByRole("link", { name: "返回错题本" })).toHaveAttribute("href", "/student/wrong");
  expect(screen.queryByRole("link", { name: "返回AI助教" })).not.toBeInTheDocument();
  expect(posts).toHaveLength(0);
});

it("personal center reads owned classes and counts only due review records", async () => {
  const original = handler;
  handler = (p, o) => p === "/api/student/profile" ? reply({ student_number: "20260001", classes: [{ id: "c1", name: "高三化学1班" }] }) : p === "/api/student/learning-summary" ? reply({ attempts: 1, questions: 2, correct_rate: null, graded: 0, streak: 1 }) : p === "/api/student/reviews" ? reply({ items: [{ can_complete: true }, { can_complete: false }] }) : original(p, o);
  open("/student/settings");
  await screen.findByText("高三化学1班");
  await screen.findByText("1项到期复习");
  expect(screen.queryByRole("link", { name: "查看我的错题" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "个人设置" }));
  await screen.findByRole("heading", { name: "家长绑定码" });
  expect(screen.getByRole("button", { name: "退出登录" })).toBeInTheDocument();
});

it("task refresh is available only after an empty result; read errors keep retry and back", async () => {
  const original = handler;
  let reads = 0;
  handler = (p, o) => {
    if (p !== "/api/student/tasks") return original(p, o);
    reads++;
    if (reads === 1) return reply({ message: "暂时无法读取任务" }, 503);
    return reply({ items: reads === 2 ? [] : [{ id: "t1", title: "整批作答任务", kind: "practice", question_count: 2, deadline: null, deadline_reached: false }] });
  };
  open("/student/tasks");
  await screen.findByText("暂时无法读取任务");
  expect(screen.queryByRole("button", { name: "刷新任务" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "返回AI助教" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
  fireEvent.click(await screen.findByRole("button", { name: "刷新任务" }));
  await screen.findByRole("link", { name: "开始练习" });
  expect(screen.queryByRole("button", { name: "刷新任务" })).not.toBeInTheDocument();
  expect(reads).toBe(3);
  expect(posts).toHaveLength(0);
});

it("a result opened directly can return even when its data read fails", async () => {
  const original = handler;
  handler = (p, o) => p.endsWith("/a1/result") ? reply({ message: "读取结果失败" }, 503) : original(p, o);
  open("/student/attempts/a1/result");
  await screen.findByText("读取结果失败");
  fireEvent.click(screen.getByRole("link", { name: "返回任务列表" }));
  await screen.findByRole("heading", { name: "学习任务" });
  expect(posts).toHaveLength(0);
});

it("uses real answer navigation and autosaves after input", async () => {
  open("/student/tasks/t1");
  fireEvent.click(await screen.findByLabelText("选择A"));
  await waitFor(
    () => expect(posts.some((x) => x.p.endsWith("/draft"))).toBe(true),
    { timeout: 2500 },
  );
  await screen.findByText("已保存到服务端");
  expect(screen.queryByRole("button", { name: "刷新任务与草稿状态" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "第2题，未作答" }));
  expect(screen.getByRole("heading", { name: "第2题" })).toBeTruthy();
  expect(posts.find((x) => x.p.endsWith("/draft"))!.body.answers).toEqual([
    "A",
    "",
  ]);
});

it("choice text selects its row, and single/multiple types stay explicit", async () => {
  const original = handler;
  handler = async (p, o) => {
    const response = await original(p, o);
    if (p !== "/api/student/tasks/t1") return response;
    const task = await response.json(); task.questions[1].question_type = "multiple_choice"; return reply(task);
  };
  open("/student/tasks/t1"); await screen.findByText("单选题");
  expect(screen.getAllByText("甲")).toHaveLength(1);
  fireEvent.click(screen.getByText("甲")); expect(screen.getByLabelText("选择A")).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "下一题" })); await screen.findByText("多选题");
  fireEvent.click(screen.getByText("甲")); fireEvent.click(screen.getByText("乙"));
  expect(screen.getByLabelText("选择A")).toBeChecked(); expect(screen.getByLabelText("选择B")).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "上一题" })); expect(screen.getByLabelText("选择A")).toBeChecked();
  expect(screen.queryByText("参考答案：")).not.toBeInTheDocument();
});

it("unanswered jump preserves answers and does not confirm submission", async () => {
  attempt.answers = ["A", ""];
  open("/student/tasks/t1"); fireEvent.click(await screen.findByRole("button", { name: "提交本次作答" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "返回第2题" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "第2题" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "上一题" })); expect(screen.getByLabelText("选择A")).toBeChecked();
  expect(posts.filter(x => x.p.endsWith("/submit"))).toHaveLength(1);
  expect(posts.find(x => x.p.endsWith("/submit"))!.body.confirm_unanswered).toBe(false);
});

it("submitted results return directly to completed tasks while retaining redo access", async () => {
  attempt.state = "submitted";
  const original = handler;
  handler = (p, o) => p === "/api/student/tasks" ? reply({ items: [{ id: "t1", title: "整批作答任务", kind: "practice", question_count: 2, deadline: null, deadline_reached: false, learning_state: "completed", attempt_id: "a1", answered_count: 2, grade_version: 1 }] }) : original(p, o);
  open("/student/attempts/a1/result"); await screen.findByRole("heading", { name: "待教师整卷复核" });
  expect(screen.getByRole("link", { name: "返回任务列表" })).toHaveAttribute("href", "/student/tasks?tab=completed");
  expect(screen.getByRole("link", { name: "返回本任务与重做" })).toHaveAttribute("href", "/student/tasks/t1");
  fireEvent.click(screen.getByRole("link", { name: "返回任务列表" }));
  await screen.findByRole("button", { name: "已完成（1）" });
  expect(screen.getByRole("button", { name: "已完成（1）" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("link", { name: "查看任务与重做" }));
  await screen.findByRole("heading", { name: "整批作答任务" });
  expect(screen.getByRole("link", { name: "返回任务列表" })).toHaveAttribute("href", "/student/tasks?tab=completed");
  expect(screen.queryByRole("link", { name: "查看错题本" })).not.toBeInTheDocument();
});

it("incomplete submit requires a separate explicit confirmation", async () => {
  attempt.answers = ["A", ""];
  open("/student/tasks/t1");
  fireEvent.click(await screen.findByRole("button", { name: "提交本次作答" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText(/还有1题未作答：2/)).toBeTruthy();
  expect(posts.filter((x) => x.p.endsWith("/submit"))).toHaveLength(1);
  fireEvent.click(within(dialog).getByRole("button", { name: "仍要提交" }));
  await screen.findByRole("heading", { name: "待教师整卷复核" });
  expect(screen.queryByRole("button", { name: "刷新结果" })).not.toBeInTheDocument();
  expect(
    posts
      .filter((x) => x.p.endsWith("/submit"))
      .map((x) => x.body.confirm_unanswered),
  ).toEqual([false, true]);
});

it("stale save retains input and stops automatic retry loops", async () => {
  const original = handler;
  handler = (p, o) =>
    p.endsWith("/draft")
      ? reply({ message: "版本冲突，请核对" }, 409)
      : original(p, o);
  open("/student/tasks/t1");
  fireEvent.click(await screen.findByLabelText("选择A"));
  fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
  await screen.findByText("版本冲突，请核对");
  expect(screen.getByLabelText("选择A")).toBeChecked();
  expect(
    JSON.parse(sessionStorage.getItem("chemai:learning:draft:s1:a1")!).answers,
  ).toEqual(["A", ""]);
  expect(posts.filter((x) => x.p.endsWith("/draft"))).toHaveLength(1);
});

it("older save response cannot mark newer input as saved", async () => {
  const original = handler;
  let release: (r: Response) => void = () => {};
  let once = true;
  handler = (p, o) =>
    p.endsWith("/draft") && once
      ? ((once = false),
        new Promise((resolve) => {
          release = resolve;
        }))
      : original(p, o);
  open("/student/tasks/t1");
  fireEvent.click(await screen.findByLabelText("选择A"));
  await waitFor(
    () => expect(posts.filter((x) => x.p.endsWith("/draft"))).toHaveLength(1),
    { timeout: 2500 },
  );
  fireEvent.click(screen.getByLabelText("选择B"));
  await act(async () => {
    attempt = { ...attempt, version: 2, answers: ["A", ""] };
    release(new Response(JSON.stringify(attempt)));
  });
  expect(screen.getByLabelText("选择B")).toBeChecked();
  expect(
    screen.getByText("有本机未同步输入，尚未全部保存到服务端"),
  ).toBeTruthy();
  await waitFor(
    () => expect(posts.filter((x) => x.p.endsWith("/draft"))).toHaveLength(2),
    { timeout: 2500 },
  );
  expect(posts.filter((x) => x.p.endsWith("/draft"))[1]!.body).toMatchObject({
    expected_version: 2,
    answers: ["B", ""],
  });
});

it("deadline makes retained answers read-only", async () => {
  attempt = {
    ...attempt,
    answers: ["A", ""],
    read_only: true,
    deadline: new Date(Date.now() - 5000).toISOString(),
  };
  open("/student/tasks/t1");
  await screen.findByText("已到截止时间，草稿只读保留；教师延长后可继续。");
  expect(screen.getByLabelText("选择A")).toBeChecked();
  expect(screen.getByLabelText("选择A")).toBeDisabled();
  expect(screen.getByRole("button", { name: "提交本次作答" })).toBeDisabled();
});

it("unknown committed submit is recovered without another submit", async () => {
  attempt.answers = ["A", "B"];
  const original = handler;
  handler = (p, o) =>
    p.endsWith("/submit")
      ? ((attempt.state = "submitted"),
        Promise.reject(new TypeError("lost response")))
      : p.includes("/learning/operations?")
        ? reply({ kind: "submit", target_id: "a1", result: attempt })
        : original(p, o);
  open("/student/tasks/t1");
  fireEvent.click(await screen.findByRole("button", { name: "提交本次作答" }));
  await screen.findByRole("heading", { name: "提交本次作答：结果待确认" });
  fireEvent.click(screen.getByRole("button", { name: "核对原操作结果" }));
  await screen.findByRole("heading", { name: "待教师整卷复核" });
  expect(posts.filter((x) => x.p.endsWith("/submit"))).toHaveLength(1);
});

it("restores local unsynced draft without claiming cross-device synchronization", async () => {
  sessionStorage.setItem(
    "chemai:learning:draft:s1:a1",
    JSON.stringify({ version: 1, answers: ["B", ""] }),
  );
  open("/student/tasks/t1");
  expect(await screen.findByLabelText("选择B")).toBeChecked();
  expect(
    screen.getByText("有本机未同步输入，尚未全部保存到服务端"),
  ).toBeTruthy();
});

it("suppresses provisional grades and closed reference content", async () => {
  const original = handler;
  handler = (p, o) =>
    p.endsWith("/result")
      ? reply({
          attempt: { ...attempt, state: "submitted" },
          title: "待确认试卷",
          kind: "exam",
          status: "awaiting_teacher",
          official: null,
          items: [
            {
              question,
              original_answer: "A",
              answer_available: false,
              grade: { status: "correct", score: 6 },
              reference: { answer: "不可提前展示", analysis: "关闭的解析" },
            },
          ],
        })
      : original(p, o);
  open("/student/attempts/a1/result");
  await screen.findByRole("heading", { name: "待教师整卷复核" });
  expect(screen.queryByText(/不可提前展示|关闭的解析/)).toBeNull();
  expect(screen.queryByText("正确 6/6")).toBeNull();
  expect(screen.queryByText(/题数正确率/)).toBeNull();
});

it("teacher saving is separate from full publication", async () => {
  role = "teacher";
  open("/teacher/grading/a1");
  fireEvent.click(await screen.findByLabelText("第1题已核对"));
  fireEvent.click(screen.getByLabelText("第2题已核对"));
  fireEvent.click(screen.getByRole("button", { name: "保存评分草稿" }));
  await screen.findByText("评分草稿已保存，正式发布需另行确认。");
  expect(posts.filter((x) => x.p.endsWith("/publish"))).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "预览发布整卷成绩" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(
    within(dialog).getByRole("button", { name: "确认发布整卷成绩" }),
  );
  await screen.findByRole("heading", { name: "当前正式成绩 · v1" });
  expect(
    await screen.findByRole("button", { name: "预览发布更正" }),
  ).toBeEnabled();
  expect(
    screen.getByText("已载入当前正式评分，更正草稿尚未保存。"),
  ).toBeTruthy();
  expect(posts.filter((x) => x.p.endsWith("/publish"))).toHaveLength(1);
});

it("direct publication autosaves, returning keeps a draft and later edits are saved before confirmation", async () => {
  role = "teacher";
  open("/teacher/grading/a1");
  fireEvent.click(await screen.findByLabelText("第1题已核对"));
  fireEvent.click(screen.getByLabelText("第2题已核对"));
  fireEvent.click(screen.getByRole("button", { name: "预览发布整卷成绩" }));
  let dialog = await screen.findByRole("dialog");
  expect(posts.map((x) => x.p)).toEqual(["/api/teacher/grading/a1/draft"]);
  fireEvent.click(within(dialog).getByRole("button", { name: "返回检查" }));
  expect(grading.draft.version).toBe(1);
  expect(grading.official).toBeNull();
  fireEvent.change(screen.getByLabelText("第1题判定"), {
    target: { value: "correct" },
  });
  fireEvent.click(screen.getByLabelText("第1题已核对"));
  fireEvent.click(screen.getByRole("button", { name: "预览发布整卷成绩" }));
  dialog = await screen.findByRole("dialog");
  expect(posts.filter((x) => x.p.endsWith("/draft"))).toHaveLength(2);
  expect(grading.draft.items[0]).toMatchObject({
    status: "correct",
    score: 6,
    confirmed: true,
  });
  expect(posts.filter((x) => x.p.endsWith("/publish"))).toHaveLength(0);
  fireEvent.click(
    within(dialog).getByRole("button", { name: "确认发布整卷成绩" }),
  );
  await screen.findByRole("heading", { name: "当前正式成绩 · v1" });
  expect(posts.find((x) => x.p.endsWith("/publish"))!.body).toMatchObject({
    expected_version: 2,
    base_grade_version: 0,
  });
});

it("direct correction saves the reason and edited score before explicitly publishing", async () => {
  role = "teacher";
  grading.official = {
    version: 1,
    summary: sum,
    items: structuredClone(grading.draft.items),
  };
  grading.history = [grading.official];
  grading.draft = {
    ...grading.draft,
    version: 3,
    base_grade_version: 1,
    items: grading.draft.items.map((x: any) => ({ ...x, confirmed: true })),
  };
  open("/teacher/grading/a1");
  fireEvent.change(await screen.findByLabelText("第1题判定"), {
    target: { value: "correct" },
  });
  fireEvent.click(screen.getByLabelText("第1题已核对"));
  fireEvent.change(screen.getByLabelText("更正原因类别（必选）"), {
    target: { value: "decision" },
  });
  fireEvent.click(screen.getByRole("button", { name: "预览发布更正" }));
  const dialog = await screen.findByRole("dialog");
  expect(grading.official.version).toBe(1);
  expect(posts[0]!.body).toMatchObject({
    expected_version: 3,
    base_grade_version: 1,
    reason: "decision",
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "确认发布更正" }));
  await screen.findByRole("heading", { name: "当前正式成绩 · v2" });
  expect(posts[1]!.body).toMatchObject({
    expected_version: 4,
    base_grade_version: 1,
  });
});

it.each([409, 503])(
  "does not preview or publish when automatic saving fails with %s",
  async (status) => {
    role = "teacher";
    const original = handler;
    handler = (p, o) =>
      p.endsWith("/draft")
        ? reply({ message: "评分保存未确认", code: "SAVE_FAILED" }, status)
        : original(p, o);
    open("/teacher/grading/a1");
    fireEvent.click(await screen.findByLabelText("第1题已核对"));
    fireEvent.click(screen.getByLabelText("第2题已核对"));
    fireEvent.click(screen.getByRole("button", { name: "预览发布整卷成绩" }));
    await screen.findByText("评分保存未确认");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByLabelText("第1题已核对")).toBeChecked();
    expect(posts.filter((x) => x.p.endsWith("/publish"))).toHaveLength(0);
    expect(
      JSON.parse(
        sessionStorage.getItem("chemai:learning:grading:teacher-demo:a1")!,
      ).items[0].confirmed,
    ).toBe(true);
  },
);

it("recovers an unknown automatic save before allowing publication without another save", async () => {
  role = "teacher";
  const original = handler;
  handler = async (p, o) => {
    if (p.endsWith("/draft")) {
      await original(p, o);
      throw new TypeError("lost response");
    }
    if (p.includes("/learning/operations?"))
      return reply({
        kind: "grading_draft",
        target_id: "a1",
        result: { draft_version: grading.draft.version },
      });
    return original(p, o);
  };
  open("/teacher/grading/a1");
  fireEvent.click(await screen.findByLabelText("第1题已核对"));
  fireEvent.click(screen.getByLabelText("第2题已核对"));
  fireEvent.click(screen.getByRole("button", { name: "预览发布整卷成绩" }));
  await screen.findByRole("heading", { name: "保存评分草稿：结果待确认" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(posts.filter((x) => x.p.endsWith("/publish"))).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "核对原操作结果" }));
  await screen.findByText("评分草稿已保存，正式发布需另行确认。");
  fireEvent.click(screen.getByRole("button", { name: "预览发布整卷成绩" }));
  const dialog = await screen.findByRole("dialog");
  expect(posts.filter((x) => x.p.endsWith("/draft"))).toHaveLength(1);
  fireEvent.click(
    within(dialog).getByRole("button", { name: "确认发布整卷成绩" }),
  );
  await screen.findByRole("heading", { name: "当前正式成绩 · v1" });
  expect(posts.filter((x) => x.p.endsWith("/publish"))).toHaveLength(1);
});

it("incomplete grading preview cannot publish", async () => {
  role = "teacher";
  open("/teacher/grading/a1");
  fireEvent.click(await screen.findByRole("button", { name: "保存评分草稿" }));
  await screen.findByText("评分草稿已保存，正式发布需另行确认。");
  fireEvent.click(screen.getByRole("button", { name: "预览发布整卷成绩" }));
  const dialog = await screen.findByRole("dialog");
  expect(
    within(dialog).getByRole("button", { name: "确认发布整卷成绩" }),
  ).toBeDisabled();
});

it("keeps only mastery and variant actions without archiving the wrong question", async () => {
  wrong = {...wrong, answer_available:true};
  open("/student/wrong");
  fireEvent.click(await screen.findByRole("button", { name: "标记已掌握" }));
  await screen.findByRole("button", { name: "取消已掌握" });
  const actions = document.querySelector('.wrong-actions') as HTMLElement;
  expect(within(actions).getAllByRole('button')).toHaveLength(1);
  expect(within(actions).getAllByRole('link')).toHaveLength(1);
  expect(within(actions).getByRole('link',{name:'生成变式练习'})).toHaveAttribute('href','/student/variants/w1?tab=active');
  expect(screen.queryByRole('button',{name:'归档'})).not.toBeInTheDocument();
  expect(screen.queryByRole('link',{name:'详情与记录'})).not.toBeInTheDocument();
  expect(screen.getByText(/学生手动掌握已暂停后续自动安排/)).toBeTruthy();
  expect(wrong.archived).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'取消已掌握'}));
  await screen.findByRole('button',{name:'标记已掌握'});
  expect(posts.map(p=>p.body.action)).toEqual(['master','unmaster']);
});

it("review navigation uses real task count and completion needs confirmation", async () => {
  const original = handler;
  let reviews: Review[] = [1, 2].map((i) => ({
    id: "rv" + i,
    wrong_id: "w" + i,
    due_at: 1,
    state: "pending",
    overdue: true,
    can_complete: true,
    level: 0,
    source: "学生自评复习",
    completion: null,
    wrong: {
      ...wrongBase,
      id: "w" + i,
      question: { ...question, title: "复习题" + i },
    },
  }));
  handler = (p, o) =>
    p === "/api/student/reviews"
      ? reply({ items: reviews })
      : p.includes("/reviews/rv2/complete")
        ? ((reviews = reviews.map(x => x.id === "rv2" ? { ...x, state: "completed", can_complete: false, overdue: false, completion: { self_correct: true, completed_at: Math.floor(Date.now()/1000), next_review_id: null, old_level: 0, new_level: null, next_due_at: null } } : x)),
          reply({ review_id: "rv2", next_review_id: null }))
        : original(p, o);
  open("/student/review");
  await screen.findByRole("heading", { name: "复习题1" });
  expect(screen.queryByText("参考答案：")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "查看答案与解析" }));
  fireEvent.click(screen.getByRole("button", { name: "下一题" }));
  await screen.findByRole("heading", { name: "复习题2" });
  expect(screen.queryByLabelText("现在能独立完成")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "查看答案与解析" }));
  fireEvent.click(screen.getByLabelText("现在能独立完成"));
  fireEvent.click(screen.getByRole("button", { name: "记录本次复习" }));
  expect(posts.filter((x) => x.p.includes("/complete"))).toHaveLength(0);
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", {
      name: "确认记录复习",
    }),
  );
  await screen.findByRole("heading", { name: "本次复习结果" });
  expect(screen.getByText("当前未新增自动复习任务。")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "下一题" })).toBeDisabled();
});

it("expired identity clears local draft and pending request data", async () => {
  sessionStorage.setItem(
    "chemai:learning:draft:s1:a1",
    JSON.stringify({ version: 1, answers: ["B", ""] }),
  );
  open("/student/tasks/t1");
  await screen.findByLabelText("选择B");
  await act(async () => {
    window.dispatchEvent(new Event("chemai:expired"));
  });
  expect(
    Object.keys(sessionStorage).some((x) => x.startsWith("chemai:learning:")),
  ).toBe(false);
  expect(screen.queryByLabelText("选择B")).toBeNull();
});
