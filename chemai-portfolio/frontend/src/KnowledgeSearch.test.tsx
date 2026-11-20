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
import { KnowledgeSearch } from "./KnowledgeSearch";
import { AuthProvider, useAuth } from "./auth";

const reply = (data: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
let user = { id: "teacher-demo", role: "teacher", display_name: "测试教师" };
let row: ReturnType<typeof run>;
let mutate: (url: string, init?: RequestInit) => Promise<Response>;
const source = {
  label: "课程素材",
  path: "course.json",
  sha256: "a".repeat(64),
  entry_count: 21,
  unresolved_targets: ["电离常数"],
};
const result = {
  mode: "semantic",
  vector_origin: "reused_approved_course_query",
  new_cloud_request: false,
  total: 21,
  source,
  index: { version: "index-one", model: "text-embedding-v4", dimension: 1024 },
  items: [
    {
      key: "原电池",
      content: { category: "电化学", description: "将化学能转化为电能的装置" },
      citation: { source_sha256: source.sha256, entry_key: "原电池" },
      relations: [{ target: "电离常数", resolved: false }],
    },
  ],
};
const status = {
  index: {
    version: "index-one",
    model: "text-embedding-v4",
    dimension: 1024,
    entries: 21,
  },
  examples: [{ id: "R01", query: "已有查询示例" }],
  reason: "",
  new_queries_available: true,
  query_cost_cap_cny: "0.001",
};
function run() {
  return {
    id: "query-one",
    state: "planned",
    approved: false,
    scope_digest: "b".repeat(64),
    scope: {
      query: "新的课程问题",
      max_cost_cny: "0.001",
      max_http_requests: 1,
      previous_unknown: false,
    },
    external_started: false,
    http_state: null as string | null,
    elapsed_ms: null as number | null,
    error_code: null as string | null,
    result: null as typeof result | null,
  };
}
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  if (String(url) === "/api/auth/me") return reply(user);
  if (init?.method === "POST") return mutate(String(url), init);
  if (String(url).endsWith("/retrieval")) return reply(status);
  if (String(url).endsWith("/query-history")) return reply({ items: [] });
  if (
    String(url).includes("/query-runs/") ||
    String(url).includes("/operations/")
  )
    return reply(row);
  return reply({ message: "not found" }, 404);
});
function Controls() {
  const auth = useAuth();
  return <button onClick={auth.clear}>清理知识测试身份</button>;
}
function show() {
  return render(
    <AuthProvider>
      <MemoryRouter>
        <Controls />
        <KnowledgeSearch />
      </MemoryRouter>
    </AuthProvider>,
  );
}
async function newPlan() {
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).endsWith("/knowledge/retrieval"),
      ),
    ).toBe(true),
  );
  fireEvent.change(await screen.findByLabelText("想查的知识或问题"), {
    target: { value: "新的课程问题" },
  });
  fireEvent.change(screen.getByLabelText("搜索方式"), {
    target: { value: "semantic" },
  });
  fireEvent.click(screen.getByRole("button", { name: "搜索课程知识" }));
  await screen.findByLabelText("同意本次查询及费用上限");
}
beforeEach(() => {
  sessionStorage.clear();
  row = run();
  user = { id: "teacher-demo", role: "teacher", display_name: "测试教师" };
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  mutate = (url, init) => {
    if (url.endsWith("/search")) {
      const body = JSON.parse(String(init?.body));
      if (body.mode === "keyword")
        return reply({
          ...result,
          mode: "keyword",
          index: undefined,
          vector_origin: "none",
        });
      if (body.query === "已有查询示例") return reply(result);
      return reply(
        {
          code: "SEMANTIC_QUERY_ALLOWANCE_REQUIRED",
          message: "需要确认新查询",
        },
        409,
      );
    }
    if (url.endsWith("/query-plans")) return reply(row);
    if (url.endsWith("/confirm")) {
      row.approved = true;
      row.state = "authorized";
      return reply(row);
    }
    if (url.endsWith("/process")) {
      row.state = "succeeded";
      row.external_started = true;
      row.http_state = "responded";
      row.result = { ...result, vector_origin: "reused_private_query_result" };
      return reply(row);
    }
    return reply({}, 500);
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps ordinary text search distinct and never prepares a cloud query", async () => {
  show();
  await screen.findByRole("button", { name: "已有查询示例" });
  fireEvent.change(await screen.findByLabelText("想查的知识或问题"), {
    target: { value: "原电池" },
  });
  fireEvent.click(screen.getByRole("button", { name: "搜索课程知识" }));
  expect(
    await screen.findByRole("heading", { name: "普通搜索结果" }),
  ).toBeInTheDocument();
  expect(
    fetchMock.mock.calls.some(([url]) => String(url).includes("query-plans")),
  ).toBe(false);
});
it("reuses an existing real-vector example without a plan or new cloud request", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "已有查询示例" }));
  await screen.findByRole("heading", { name: "语义搜索结果" });
  expect(screen.getByText(/本次使用已保存的查询结果/)).toBeInTheDocument();
  expect(
    fetchMock.mock.calls.some(([url]) => String(url).endsWith("/process")),
  ).toBe(false);
});
it("requires the exact query and fee checkbox before executing once", async () => {
  show();
  await newPlan();
  const button = screen.getByRole("button", { name: "确认并开始语义查询" });
  expect(button).toBeDisabled();
  expect(screen.getByText(/费用上限0.001元/)).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("同意本次查询及费用上限"));
  fireEvent.click(button);
  expect(
    await screen.findByRole("heading", { name: "语义搜索结果" }),
  ).toBeInTheDocument();
  expect(
    fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/process")),
  ).toHaveLength(1);
});
it("queries a lost confirmation without automatically executing it", async () => {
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
  await newPlan();
  fireEvent.click(screen.getByLabelText("同意本次查询及费用上限"));
  fireEvent.click(screen.getByRole("button", { name: "确认并开始语义查询" }));
  await screen.findByText(/请查询本次记录/);
  fireEvent.click(screen.getByRole("button", { name: "查询本次执行记录" }));
  await screen.findByRole("button", { name: "执行已确认的查询" });
  expect(
    fetchMock.mock.calls.some(([url]) => String(url).endsWith("/process")),
  ).toBe(false);
});
it("recovers a lost completed request and does not post the query again", async () => {
  const original = mutate;
  mutate = async (url, init) => {
    const response = await original(url, init);
    if (url.endsWith("/process")) throw new TypeError("lost result");
    return response;
  };
  show();
  await newPlan();
  fireEvent.click(screen.getByLabelText("同意本次查询及费用上限"));
  fireEvent.click(screen.getByRole("button", { name: "确认并开始语义查询" }));
  await screen.findByText(/请查询本次记录/);
  fireEvent.click(screen.getByRole("button", { name: "查询本次执行记录" }));
  await screen.findByRole("heading", { name: "语义搜索结果" });
  expect(
    fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/process")),
  ).toHaveLength(1);
});
it("restores only a saved record on refresh and clears it on logout", async () => {
  row.state = "unknown";
  row.approved = true;
  row.external_started = true;
  row.http_state = "unknown";
  sessionStorage.setItem(
    "chemai:knowledge:teacher-demo:pending",
    JSON.stringify({ key: "saved-nonce", id: row.id, query: row.scope.query }),
  );
  show();
  await screen.findByText("结果未知，未自动重发");
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(
    false,
  );
  fireEvent.click(screen.getByRole("button", { name: "清理知识测试身份" }));
  await waitFor(() =>
    expect(
      sessionStorage.getItem("chemai:knowledge:teacher-demo:pending"),
    ).toBeNull(),
  );
  expect(screen.queryByText("结果未知，未自动重发")).not.toBeInTheDocument();
});
it("does not apply delayed search output after the identity is cleared", async () => {
  let resolve!: (r: Response) => void;
  mutate = () =>
    new Promise<Response>((r) => {
      resolve = r;
    });
  show();
  fireEvent.change(await screen.findByLabelText("想查的知识或问题"), {
    target: { value: "原电池" },
  });
  fireEvent.click(screen.getByRole("button", { name: "搜索课程知识" }));
  await waitFor(() => expect(resolve).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: "清理知识测试身份" }));
  await act(async () => {
    resolve(new Response(JSON.stringify(result), { status: 200 }));
  });
  expect(
    screen.queryByRole("heading", { name: "语义搜索结果" }),
  ).not.toBeInTheDocument();
});
it("prevents confirming an old plan after the typed query changes", async () => {
  show();
  await newPlan();
  fireEvent.change(screen.getByLabelText("想查的知识或问题"), {
    target: { value: "另一个课程问题" },
  });
  expect(
    screen.queryByRole("button", { name: "确认并开始语义查询" }),
  ).not.toBeInTheDocument();
});
it("requires extra acknowledgement when the previous result is unknown", async () => {
  row.scope.previous_unknown = true;
  show();
  await newPlan();
  fireEvent.click(screen.getByLabelText("同意本次查询及费用上限"));
  expect(
    screen.getByRole("button", { name: "确认并开始语义查询" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByLabelText("确认未知查询可能重复计费"));
  expect(
    screen.getByRole("button", { name: "确认并开始语义查询" }),
  ).toBeEnabled();
});
