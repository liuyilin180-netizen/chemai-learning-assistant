import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MaterialOCR } from "./MaterialOCR";

const pages = [
  {
    id: "page-one",
    page_no: 1,
    state: "waiting_ocr",
    original_text: "",
    engine: "not_recognized",
  },
];
const reply = (data: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
let row: ReturnType<typeof run>;
let mutate: (url: string, init?: RequestInit) => Promise<Response>;
let available = true;
const finished = vi.fn();
function run() {
  return {
    id: "run-one",
    file_id: "file-one",
    input_version: 1,
    approved: false,
    state: "planned",
    scope_digest: "a".repeat(64),
    max_cost_cny: "0.030000",
    max_requests: 2,
    error_code: null,
    scope: {
      filename: "我的题目.png",
      purpose: "question_material",
      mode: "accurate_basic",
      pages: [{ page_no: 1, previous_unknown: false }],
    },
    calls: [],
  };
}
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  if (init?.method === "POST") return mutate(String(url), init);
  if (String(url).endsWith("/ocr"))
    return reply({
      available,
      reason: "云识别未开放",
      remaining_reservation_cny: "0.738000",
      items: [],
    });
  if (String(url).includes("material-ocr-runs")) return reply(row);
  return reply({ message: "not found" }, 404);
});
const show = () =>
  render(
    <MaterialOCR
      fileId="file-one"
      version={1}
      pages={pages}
      disabled={false}
      onFinished={finished}
    />,
  );
beforeEach(() => {
  row = run();
  available = true;
  finished.mockClear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  mutate = (url) => {
    if (url.endsWith("/ocr-plans")) return reply({ ocr_run_id: row.id });
    if (url.endsWith("/confirm")) {
      row.approved = true;
      row.state = "queued";
      return reply({ ocr_run_id: row.id });
    }
    if (url.endsWith("/process")) {
      row.state = "succeeded";
      return reply(row);
    }
    return reply({}, 500);
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("requires preview and an explicit scope/fee checkbox before any OCR request", async () => {
  show();
  fireEvent.click(
    await screen.findByRole("button", { name: "预览识别范围与费用" }),
  );
  const confirm = await screen.findByRole("button", { name: "确认并开始识别" });
  expect(confirm).toBeDisabled();
  expect(screen.getByText(/最多2次请求/)).toHaveTextContent("0.03元");
  expect(
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        init?.method === "POST" && String(url).endsWith("/process"),
    ),
  ).toHaveLength(0);
  fireEvent.click(screen.getByLabelText("同意识别范围与费用上限"));
  fireEvent.click(confirm);
  expect(
    await screen.findByText("识别结束，请对照原图核对"),
  ).toBeInTheDocument();
  expect(finished).toHaveBeenCalledOnce();
  expect(
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        init?.method === "POST" && String(url).endsWith("/process"),
    ),
  ).toHaveLength(1);
});

it("selects newly extracted pages when local processing finishes within the same file version", async () => {
  const view = render(
    <MaterialOCR
      fileId="file-one"
      version={1}
      pages={[{ ...pages[0], state: "pending" }]}
      disabled={false}
      onFinished={finished}
    />,
  );
  await screen.findByRole("heading", { name: "云端文字识别" });
  view.rerender(
    <MaterialOCR
      fileId="file-one"
      version={1}
      pages={pages}
      disabled={false}
      onFinished={finished}
    />,
  );
  expect(
    await screen.findByRole("button", { name: "预览识别范围与费用" }),
  ).toBeEnabled();
});

it("does not process a confirmation whose response is lost; queries it first", async () => {
  const original = mutate;
  mutate = (url, init) => {
    if (url.endsWith("/confirm")) {
      row.approved = true;
      row.state = "queued";
      throw new TypeError("lost confirmation");
    }
    return original(url, init);
  };
  show();
  fireEvent.click(
    await screen.findByRole("button", { name: "预览识别范围与费用" }),
  );
  fireEvent.click(await screen.findByLabelText("同意识别范围与费用上限"));
  fireEvent.click(screen.getByRole("button", { name: "确认并开始识别" }));
  await screen.findByRole("alert");
  expect(
    fetchMock.mock.calls.some(([url]) => String(url).endsWith("/process")),
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "查询本次识别记录" }));
  expect(
    await screen.findByRole("button", { name: "执行已确认的识别任务" }),
  ).toBeInTheDocument();
  expect(
    fetchMock.mock.calls.some(([url]) => String(url).endsWith("/process")),
  ).toBe(false);
});

it("keeps an unknown result without automatic repost or retry", async () => {
  const original = mutate;
  mutate = (url, init) => {
    if (url.endsWith("/process")) {
      row.state = "unknown";
      throw new TypeError("lost OCR response");
    }
    return original(url, init);
  };
  show();
  fireEvent.click(
    await screen.findByRole("button", { name: "预览识别范围与费用" }),
  );
  fireEvent.click(await screen.findByLabelText("同意识别范围与费用上限"));
  fireEvent.click(screen.getByRole("button", { name: "确认并开始识别" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "查询本次识别记录" }));
  await screen.findByText("结果未知，未自动重发");
  expect(
    fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/process")),
  ).toHaveLength(1);
  expect(
    screen.queryByRole("button", { name: "执行已确认的识别任务" }),
  ).not.toBeInTheDocument();
});

it("disables a second unknown attempt until the duplicate-cost warning is accepted", async () => {
  row.scope.pages[0].previous_unknown = true;
  show();
  fireEvent.click(
    await screen.findByRole("button", { name: "预览识别范围与费用" }),
  );
  fireEvent.click(await screen.findByLabelText("同意识别范围与费用上限"));
  expect(screen.getByRole("button", { name: "确认并开始识别" })).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/上次结果未知/));
  expect(screen.getByRole("button", { name: "确认并开始识别" })).toBeEnabled();
});

it("shows disabled capability without creating a plan", async () => {
  available = false;
  show();
  await screen.findByText("云识别未开放。");
  expect(
    screen.queryByRole("button", { name: "预览识别范围与费用" }),
  ).not.toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(
    false,
  );
});

it("clears uncertainty for a known budget rejection so the user can change selection", async () => {
  mutate = () =>
    reply({ code: "OCR_BUDGET_EXHAUSTED", message: "项目额度不足" }, 409);
  show();
  fireEvent.click(
    await screen.findByRole("button", { name: "预览识别范围与费用" }),
  );
  await screen.findByText(/项目额度不足/);
  await waitFor(() =>
    expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
  );
});
