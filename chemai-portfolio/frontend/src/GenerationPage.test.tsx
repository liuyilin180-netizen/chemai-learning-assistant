import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import { GenerationPage } from "./GenerationPage";

const reply = (data: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
let user = { id: "teacher-demo", role: "teacher", display_name: "测试教师" };
let row: ReturnType<typeof makeRun>;
let sourceOpen = true;
let mutate: (url: string, init?: RequestInit) => Promise<Response>;
const content = {
  title: "守恒计算变式",
  question_type: "single_choice",
  stem: "仅考查守恒，求A与Z。",
  choices: ["27，13", "28，13", "27，14", "28，14"],
  answer: "A",
  analysis: "PRIVATE_GENERATED_REFERENCE",
  issues: [],
  reviewed_materials: true,
  assets: [],
  tables: [],
};
function makeRun() {
  return {
    id: "generation-one",
    state: "planned",
    request: {
      purpose: "questions",
      topic: "核反应守恒",
      knowledge_key: "原子结构",
      difficulty: "medium",
      question_type: "single_choice",
      count: 1,
    },
    scope_digest: "a".repeat(64),
    approved: false,
    max_cost_cny: "0.05",
    max_http_requests: 1,
    previous_unknown: false,
    candidates: [] as {
      id: string;
      position: number;
      ready: boolean;
      content?: typeof content;
      reference?: { answer: string; analysis: string };
      reason?: string;
      checks?: { dimension: string; status: string; reason: string }[];
    }[],
    unavailable_count: 0,
    external_started: false,
    http_state: null as string | null,
    error_code: null,
    invalid_items: [],
    practice: null as {
      answers: string[];
      results: { candidate_id: string; status: string }[];
    } | null,
  };
}
function publicRow() {
  return {
    ...row,
    request: user.role === "student" ? { ...row.request, purpose: "variants", wrong_id: "wrong-one" } : row.request,
    candidates: row.candidates.map((c) =>
      user.role === "student"
        ? {
            ...c,
            content: c.content
              ? { ...c.content, answer: undefined, analysis: undefined }
              : undefined,
          }
        : c,
    ),
  };
}
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const path = String(url);
  if (path === "/api/auth/me") return reply(user);
  if (init?.method === "POST") return mutate(path, init);
  if (path === "/api/generation/status")
    return reply({
      available: true,
      reason: "",
      knowledge_keys: ["原子结构"],
      history: [],
    });
  if (path.startsWith("/api/teacher/questions?")) return reply({ items: [] });
  if (path.startsWith("/api/student/wrong/"))
    return reply({
      answer_available: sourceOpen,
      id: "wrong-one", active: true, archived: false, original_answer: "D", was_blank: false,
      question: { title: "核反应原错题", stem: "核反应质量数守恒", question_type: "single_choice", choices: ["原题甲", "原题乙"], tables: [], assets: [] },
    });
  if (
    path.includes("/api/generation/runs/") ||
    path.includes("/api/generation/operations/")
  )
    return reply(publicRow());
  return reply({ message: "not found" }, 404);
});
function Controls() {
  const auth = useAuth();
  return <button onClick={auth.clear}>清理生成测试身份</button>;
}
function show() {
  return render(
    <AuthProvider>
      <MemoryRouter
        initialEntries={[
          user.role === "student"
            ? "/student/variants/wrong-one"
            : "/teacher/generate",
        ]}
      >
        <Controls />
        <Routes>
          <Route path="/:role/generate" element={<GenerationPage />} />
          <Route path="/:role/variants/:wrongId" element={<GenerationPage />} />
          <Route
            path="/teacher/questions/:id"
            element={<h1>已进入题库草稿</h1>}
          />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}
async function prepare() {
  if (user.role === "teacher")
    fireEvent.change(await screen.findByLabelText("出题主题"), {
      target: { value: "核反应守恒" },
    });
  else
    await waitFor(() =>
      expect(screen.getByLabelText("本轮学习目标")).toHaveValue("核反应原错题"),
    );
  fireEvent.change(screen.getByLabelText("题目数量"), {
    target: { value: "1" },
  });
  fireEvent.click(
    await screen.findByRole("button", { name: "预览本次生成范围" }),
  );
  await screen.findByRole("button", { name: "确认并开始生成" });
}
async function approve() {
  fireEvent.click(screen.getByRole("button", { name: "确认并开始生成" }));
}
beforeEach(() => {
  sessionStorage.clear();
  sourceOpen = true;
  user = { id: "teacher-demo", role: "teacher", display_name: "测试教师" };
  row = makeRun();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  mutate = (url, init) => {
    if (url.endsWith("/plans")) return reply(publicRow());
    if (url.endsWith("/confirm")) {
      row.approved = true;
      row.state = "authorized";
      return reply(publicRow());
    }
    if (url.endsWith("/process")) {
      row.state = "succeeded";
      row.external_started = true;
      row.http_state = "responded";
      row.candidates = [
        {
          id: "candidate-one",
          position: 0,
          ready: true,
          content,
          checks: [
            {
              dimension: "balance",
              status: "verified",
              reason: "确定性计算核对",
            },
          ],
        },
      ];
      return reply(publicRow());
    }
    if (url.endsWith("/use")) return reply({ question_id: "question-new" });
    if (url.endsWith("/practice")) {
      row.practice = {
        answers: JSON.parse(String(init?.body)).answers,
        results: [{ candidate_id: "candidate-one", status: "correct" }],
      };
      row.candidates[0].reference = {
        answer: "A",
        analysis: "PRIVATE_GENERATED_REFERENCE",
      };
      return reply(publicRow());
    }
    return reply({}, 500);
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("previews exact conditions and waits for explicit consent before one model request", async () => {
  show();
  await prepare();
  const difficulty = screen.getByLabelText("目标难度");
  expect(Array.from(difficulty.querySelectorAll("option"), (option) => [option.value, option.textContent]))
    .toEqual([["easy", "容易"], ["medium", "中等"], ["hard", "困难"]]);
  expect(screen.getByRole("heading", { name: "本次生成记录" }).closest("section"))
    .toHaveTextContent("中等");
  const confirm = screen.getByRole("button", { name: "确认并开始生成" });
  expect(confirm).toBeEnabled();
  expect(screen.queryByLabelText("同意本次生成范围及费用上限")).not.toBeInTheDocument();
  expect(screen.getByText(/费用上限0.05/)).toBeInTheDocument();
  expect(
    fetchMock.mock.calls.some(([url]) => String(url).endsWith("/process")),
  ).toBe(false);
  await approve();
  await screen.findByText("自动校验通过");
  expect(
    fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/process")),
  ).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "采用为题库草稿" }));
  await screen.findByRole("heading", { name: "已进入题库草稿" });
});
it("does not automatically execute a confirmation whose response is lost", async () => {
  const original = mutate;
  mutate = (url, init) => {
    if (url.endsWith("/confirm")) {
      row.approved = true;
      row.state = "authorized";
      throw new TypeError("lost confirmation");
    }
    return original(url, init);
  };
  show();
  await prepare();
  await approve();
  await screen.findByText(/请先查询本次记录/);
  fireEvent.click(screen.getByRole("button", { name: "查询本次生成记录" }));
  await screen.findByRole("button", { name: "执行已确认的生成" });
  expect(
    fetchMock.mock.calls.some(([url]) => String(url).endsWith("/process")),
  ).toBe(false);
});
it("queries a completed lost response instead of repeating the generation", async () => {
  const original = mutate;
  mutate = async (url, init) => {
    const response = await original(url, init);
    if (url.endsWith("/process"))
      throw new TypeError("lost generation response");
    return response;
  };
  show();
  await prepare();
  await approve();
  await screen.findByText(/请先查询本次记录/);
  fireEvent.click(screen.getByRole("button", { name: "查询本次生成记录" }));
  await screen.findByText("自动校验通过");
  expect(
    fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/process")),
  ).toHaveLength(1);
});
it("withholds student references until the independent practice is submitted", async () => {
  user = { id: "student-demo", role: "student", display_name: "测试学生" };
  show();
  await prepare();
  await approve();
  await screen.findByLabelText("第1题选项A");
  expect(
    screen.queryByText("PRIVATE_GENERATED_REFERENCE"),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("第1题选项A"));
  fireEvent.click(screen.getByRole("button", { name: "提交本轮变式" }));
  expect(
    await screen.findByText("PRIVATE_GENERATED_REFERENCE"),
  ).toBeInTheDocument();
  await screen.findByText(/答对1\/1题/);
});
it("keeps closed-exam entry disabled and never submits a generation plan", async () => {
  sourceOpen = false;
  user = { id: "student-demo", role: "student", display_name: "测试学生" };
  show();
  await screen.findByRole("alert");
  expect(
    screen.getByRole("button", { name: "预览本次生成范围" }),
  ).toBeDisabled();
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(
    false,
  );
});
it("requires acknowledgement of a possible duplicate charge only when applicable", async () => {
  row.previous_unknown = true;
  show();
  await prepare();
  expect(screen.getByRole("button", { name: "确认并开始生成" })).toBeDisabled();
  fireEvent.click(screen.getByLabelText("确认未知生成可能重复计费"));
  expect(screen.getByRole("button", { name: "确认并开始生成" })).toBeEnabled();
});
it("restores an unknown operation without a POST and clears it on logout", async () => {
  row.approved = true;
  row.state = "unknown";
  row.external_started = true;
  sessionStorage.setItem(
    "chemai:generation:teacher-demo:pending",
    JSON.stringify({
      key: "saved-operation",
      id: row.id,
      request: { ...row.request, revision_id: null, wrong_id: null },
    }),
  );
  show();
  await screen.findByText("结果未知，未自动重发");
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(
    false,
  );
  fireEvent.click(screen.getByRole("button", { name: "清理生成测试身份" }));
  await waitFor(() =>
    expect(
      sessionStorage.getItem("chemai:generation:teacher-demo:pending"),
    ).toBeNull(),
  );
});
it("ignores a late plan response after the identity changes", async () => {
  let resolve!: (r: Response) => void;
  mutate = () =>
    new Promise<Response>((r) => {
      resolve = r;
    });
  show();
  fireEvent.change(await screen.findByLabelText("出题主题"), {
    target: { value: "核反应" },
  });
  await waitFor(() => expect(screen.getByRole("button", { name: "预览本次生成范围" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "预览本次生成范围" }));
  await waitFor(() => expect(resolve).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: "清理生成测试身份" }));
  await act(async () => {
    resolve(new Response(JSON.stringify(row), { status: 200 }));
  });
  expect(
    screen.queryByLabelText("同意本次生成范围及费用上限"),
  ).not.toBeInTheDocument();
});

it("restores a local variant answer draft without submitting or calling the model", async () => {
  user = { id: "student-demo", role: "student", display_name: "测试学生" };
  row.approved = true;
  row.state = "succeeded";
  row.external_started = true;
  row.candidates = [{ id: "candidate-one", position: 0, ready: true, content }];
  sessionStorage.setItem(
    "chemai:generation:student-demo:pending",
    JSON.stringify({
      key: "saved",
      id: row.id,
      request: {
        ...row.request,
        purpose: "variants",
        revision_id: null,
        wrong_id: "wrong-one",
      },
    }),
  );
  sessionStorage.setItem(
    "chemai:generation:student-demo:answers:generation-one",
    JSON.stringify({ "candidate-one": "B" }),
  );
  show();
  expect(await screen.findByLabelText("第1题选项B")).toBeChecked();
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(
    false,
  );
});

it("distinguishes a source read failure from a closed exam and retries only the read", async () => {
  user = { id:"student-demo",role:"student",display_name:"测试学生" };
  fetchMock.mockImplementationOnce(() => reply(user)).mockImplementationOnce(() => reply({available:true,knowledge_keys:[],history:[]})).mockImplementationOnce(() => reply({message:"原题暂时读取失败"},503));
  show();
  await screen.findByText("原题暂时读取失败");
  expect(screen.queryByText(/相关考试答案尚未开放/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"重新读取原题"}));
  await waitFor(()=>expect(screen.getByRole("button",{name:"预览本次生成范围"})).toBeEnabled());
  expect(fetchMock.mock.calls.some(([,init])=>init?.method==="POST")).toBe(false);
});

it("navigates one ready candidate at a time, compares the original, and shows saved per-item judgments", async () => {
  user={id:"student-demo",role:"student",display_name:"测试学生"};
  row.state="succeeded";row.candidates=[{id:"one",position:0,ready:true,content},{id:"blocked",position:1,ready:false,reason:"暂不可用"},{id:"two",position:2,ready:true,content:{...content,title:"第二道变式"}}];
  sessionStorage.setItem("chemai:generation:student-demo:wrong:wrong-one:pending",JSON.stringify({key:"saved",id:row.id,request:{...row.request,wrong_id:"wrong-one"}}));
  const original=mutate;
  mutate=async (url,init)=>{
    if(!url.endsWith("/practice"))return original(url,init);
    expect(JSON.parse(String(init?.body)).answers).toEqual(["A","B"]);
    row.practice={answers:["A","B"],results:[{candidate_id:"two",status:"wrong"},{candidate_id:"one",status:"correct"}]};
    row.candidates=row.candidates.map(c=>({...c,reference:c.ready?{answer:"A",analysis:"本题守恒解析"}:undefined}));
    return reply(publicRow());
  };
  show();await screen.findByLabelText("第1题选项A");
  expect(screen.queryByLabelText("第2题选项A")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("题目数量")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"查看原错题"}));
  expect(await screen.findByRole("dialog",{name:"原错题对照"})).toHaveTextContent("核反应质量数守恒");
  fireEvent.click(screen.getByRole("button",{name:"关闭对照"}));
  fireEvent.click(screen.getByLabelText("第1题选项A"));fireEvent.click(screen.getByRole("button",{name:"下一题"}));
  fireEvent.click(screen.getByLabelText("第2题选项B"));fireEvent.click(screen.getByRole("button",{name:"上一题"}));
  expect(screen.getByLabelText("第1题选项A")).toBeChecked();
  fireEvent.click(screen.getByRole("button",{name:"下一题"}));fireEvent.click(screen.getByRole("button",{name:"提交本轮变式"}));
  await screen.findByText(/答对1\/2题/);
  expect(screen.getByRole("region",{name:"第1题结果"})).toHaveTextContent("正确");
  expect(screen.getByRole("region",{name:"第2题结果"})).toHaveTextContent("错误");
  expect(screen.getByRole("region",{name:"第2题结果"})).toHaveTextContent("本人作答：B");
  expect(fetchMock.mock.calls.filter(([url])=>String(url).endsWith("/practice"))).toHaveLength(1);
  expect(fetchMock.mock.calls.some(([url])=>/\/process$|\/confirm$/.test(String(url)))).toBe(false);
  const writes = fetchMock.mock.calls.filter(([,init])=>init?.method==="POST").length;
  fireEvent.click(screen.getByRole("button",{name:"准备下一轮训练"}));
  expect(await screen.findByLabelText("题目数量")).toBeInTheDocument();
  expect(fetchMock.mock.calls.filter(([,init])=>init?.method==="POST")).toHaveLength(writes);
});
