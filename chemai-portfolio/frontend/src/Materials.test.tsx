import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { AppRoutes } from "./App";
import { AuthProvider, useAuth } from "./auth";

const teacher = {
  id: "teacher-demo",
  role: "teacher",
  display_name: "测试教师",
};
const student = {
  id: "student-demo",
  role: "student",
  display_name: "测试学生",
  onboarding_completed: true,
};
const reply = (data: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
let user = teacher;
let file = material("file-one", "课程原页.png");
let mutate: (path: string, init?: RequestInit) => Promise<Response>;
let read: (path: string) => Promise<Response> | undefined;
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const path = String(url);
  if (path === "/api/auth/me") return reply(user);
  if (init?.method === "POST") return mutate(path, init);
  const custom = read(path);
  if (custom) return custom;
  if (path.endsWith("/ocr"))
    return reply({
      available: false,
      reason: "测试中禁用真实云调用",
      remaining_reservation_cny: "0",
      items: [],
    });
  if (path === "/api/teacher/materials") return reply({ items: [file] });
  if (path === "/api/teacher/materials/" + file.id) return reply(file);
  return reply({ message: "not found" }, 404);
});
function material(id: string, name: string) {
  return {
    id,
    name,
    purpose: "question_material",
    version: 1,
    page_count: 1,
    media_type: "image/png",
    state: "waiting_ocr",
    original_url: "/api/private-original",
    reusable_ocr: false,
    job: {
      id: "job-" + id,
      input_version: 1,
      state: "waiting_ocr",
      error_code: null,
      pages: [
        {
          id: "page-" + id,
          page_no: 1,
          state: "waiting_ocr",
          engine: "not_recognized",
          original_text: "",
          corrected_text: "旧校正",
          correction_version: 1,
          image_url: "/api/private-page",
          provenance: {},
          correction_history: [
            { version: 1, content: "旧校正", created_at: 1 },
          ],
        },
      ],
    },
    job_history: [{ id: "job-" + id, input_version: 1, state: "waiting_ocr" }],
    mappings: [],
  };
}
function Controls() {
  const navigate = useNavigate();
  const auth = useAuth();
  return (
    <>
      <button onClick={() => navigate("/teacher/materials/file-two")}>
        切换测试资料
      </button>
      <button onClick={auth.clear}>清理测试会话</button>
    </>
  );
}
function show(path = "/teacher/materials/file-one") {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Controls />
        <AppRoutes />
      </MemoryRouter>
    </AuthProvider>,
  );
}
beforeEach(() => {
  sessionStorage.clear();
  user = teacher;
  file = material("file-one", "课程原页.png");
  read = () => undefined;
  mutate = () => reply({ message: "Unexpected mutation" }, 500);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("restricts the material screen and API reads to teachers", async () => {
  user = student;
  show("/student/materials");
  expect(
    await screen.findByRole("heading", { name: "资料与识别仅供教师使用" }),
  ).toBeInTheDocument();
  expect(
    fetchMock.mock.calls.some(([path]) =>
      String(path).includes("/teacher/material"),
    ),
  ).toBe(false);
});

it("keeps an uncertain correction and queries its operation without repeating the write", async () => {
  let requestKey = "";
  mutate = async (_path, init) => {
    requestKey = JSON.parse(String(init?.body)).request_key;
    file.job.pages[0].corrected_text = "新的人工校正";
    file.job.pages[0].correction_version = 2;
    throw new TypeError("simulated lost response");
  };
  read = (path) =>
    path.includes("/operations/")
      ? reply({ file_id: file.id, page_id: file.job.pages[0].id, version: 2 })
      : undefined;
  show();
  const input = await screen.findByLabelText("对照原图校正");
  fireEvent.change(input, { target: { value: "新的人工校正" } });
  fireEvent.click(screen.getByRole("button", { name: "保存校正版本" }));
  expect(
    await screen.findByRole("button", { name: "查询该操作结果" }),
  ).toBeInTheDocument();
  expect(input).toHaveValue("新的人工校正");
  fireEvent.click(screen.getByRole("button", { name: "查询该操作结果" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "查询该操作结果" }),
    ).not.toBeInTheDocument(),
  );
  expect(
    fetchMock.mock.calls.filter(([, init]) => init?.method === "POST"),
  ).toHaveLength(1);
  expect(
    fetchMock.mock.calls.some(([path]) =>
      path.endsWith("/operations/" + requestKey),
    ),
  ).toBe(true);
  expect(screen.getByLabelText("对照原图校正")).toHaveValue("新的人工校正");
});

it("preserves the edit when a conflict is refreshed rather than overwriting it", async () => {
  mutate = () => {
    file.job.pages[0].correction_version = 2;
    file.job.pages[0].corrected_text = "另一设备的校正";
    return reply(
      { code: "VERSION_CONFLICT", message: "版本已变化，输入保留" },
      409,
    );
  };
  show();
  const input = await screen.findByLabelText("对照原图校正");
  fireEvent.change(input, { target: { value: "本机尚未保存的校正" } });
  fireEvent.click(screen.getByRole("button", { name: "保存校正版本" }));
  expect(await screen.findByText("版本已变化，输入保留")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "刷新资料（保留输入）" }));
  await waitFor(() =>
    expect(screen.getByLabelText("对照原图校正")).toHaveValue(
      "本机尚未保存的校正",
    ),
  );
  expect(
    fetchMock.mock.calls.filter(([, init]) => init?.method === "POST"),
  ).toHaveLength(1);
});

it("uses the identical operation identity after an explicit retry of a 503", async () => {
  const bodies: string[] = [];
  mutate = (_path, init) => {
    bodies.push(String(init?.body));
    return bodies.length === 1
      ? reply({ code: "MATERIAL_SAVE_UNKNOWN", message: "保存结果未确认" }, 503)
      : reply({ file_id: file.id, page_id: file.job.pages[0].id, version: 2 });
  };
  show();
  await screen.findByLabelText("对照原图校正");
  fireEvent.click(screen.getByRole("button", { name: "保存校正版本" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "使用同一操作重试" }),
  );
  await waitFor(() => expect(bodies).toHaveLength(2));
  expect(bodies[0]).toBe(bodies[1]);
});

it("blocks oversized files locally and serializes a selected file only after reading it", async () => {
  show("/teacher/materials");
  const chooser = await screen.findByLabelText("选择文件");
  expect(
    screen.getByRole("combobox", { name: "资料用途" }),
  ).toBeInTheDocument();
  fireEvent.change(chooser, {
    target: {
      files: [new File([new Uint8Array(5 * 1024 * 1024 + 1)], "huge.png")],
    },
  });
  expect(
    await screen.findByText(/请选择不超过5MiB的PNG、JPEG或PDF文件。/),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "保存资料" })).toBeDisabled();
  let body: Record<string, string> | undefined;
  mutate = (_path, init) => {
    body = JSON.parse(String(init?.body));
    return reply({ file_id: file.id, job_id: file.job.id });
  };
  fireEvent.change(chooser, {
    target: {
      files: [
        new File([new Uint8Array([1, 2, 3])], "course.png", {
          type: "image/png",
        }),
      ],
    },
  });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "保存资料" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "保存资料" }));
  await waitFor(() => expect(body?.filename).toBe("course.png"));
  expect(body?.data_base64).toBe("AQID");
  expect(body?.purpose).toBe("question_material");
});

it("does not show an older file after a later route has already loaded", async () => {
  let release!: (response: Response) => void;
  const delayed = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const second = material("file-two", "第二份资料.png");
  read = (path) =>
    path === "/api/teacher/materials/file-one"
      ? delayed
      : path === "/api/teacher/materials/file-two"
        ? reply(second)
        : undefined;
  show();
  await screen.findByRole("heading", { name: "资料与识别" });
  fireEvent.click(screen.getByRole("button", { name: "切换测试资料" }));
  expect(
    await screen.findByRole("heading", { name: "第二份资料.png" }),
  ).toBeInTheDocument();
  await act(async () => {
    release(
      new Response(JSON.stringify(file), {
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  expect(
    screen.queryByRole("heading", { name: "课程原页.png" }),
  ).not.toBeInTheDocument();
});

it("clears private material drafts when the session is cleared", async () => {
  show();
  const input = await screen.findByLabelText("对照原图校正");
  fireEvent.change(input, { target: { value: "Private correction" } });
  expect(
    sessionStorage.getItem("chemai:materials:teacher-demo:page-file-one"),
  ).toBe("Private correction");
  fireEvent.click(screen.getByRole("button", { name: "清理测试会话" }));
  await waitFor(() =>
    expect(
      sessionStorage.getItem("chemai:materials:teacher-demo:page-file-one"),
    ).toBeNull(),
  );
});

it("shows historical versions as read-only content without replacing the current edit", async () => {
  file.version = 2;
  file.job.input_version = 2;
  file.job_history = [
    { id: "older-job", input_version: 1, state: "succeeded" },
  ];
  read = (path) =>
    path === "/api/teacher/material-jobs/older-job"
      ? reply({
          ...file.job,
          input_version: 1,
          pages: [{ ...file.job.pages[0], original_text: "历史原始文字" }],
        })
      : undefined;
  show();
  const input = await screen.findByLabelText("对照原图校正");
  fireEvent.change(input, { target: { value: "当前未保存编辑" } });
  fireEvent.click(screen.getByText("处理历史（保留原版本）"));
  fireEvent.click(screen.getByRole("button", { name: "查看处理版本1" }));
  expect(
    await screen.findByRole("region", { name: "处理版本1只读记录" }),
  ).toBeInTheDocument();
  expect(input).toHaveValue("当前未保存编辑");
  expect(screen.getAllByRole("textbox", { name: "对照原图校正" })).toHaveLength(
    1,
  );
});
