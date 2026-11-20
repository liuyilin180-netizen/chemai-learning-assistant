import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PaperConfirmation } from "./PaperConfirmation";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const preview = {
  file_version: 2,
  mapping_version: 3,
  preview_digest: "a".repeat(64),
  task_title: "体验任务",
  student_name: "虚构学生",
  items: [
    { index: 0, title: "物质的量", answer: "A", reference: "A", maximum: 5 },
  ],
};
it("纸质录入预览为只读，明确勾选后才确认，不自动调用AI", async () => {
  const confirm = vi.fn();
  const fetcher = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(preview))),
  );
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter>
      <PaperConfirmation
        fileId="paper-a"
        version={2}
        mappingVersion={3}
        disabled={false}
        confirm={confirm}
      />
    </MemoryRouter>,
  );
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "预览全卷匹配与评分依据" }),
  );
  await screen.findByText("纸面作答：A");
  const button = screen.getByRole("button", { name: "确认录入并进入判卷" });
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(button);
  expect(confirm).toHaveBeenCalledWith({
    expected_file_version: 2,
    mapping_version: 3,
    preview_digest: preview.preview_digest,
    confirm_complete: true,
  });
  expect(fetcher.mock.calls).toHaveLength(1);
});
it("文件或映射版本变化使旧预览和确认失效", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(preview)))),
  );
  const confirm = vi.fn();
  const view = render(
    <MemoryRouter>
      <PaperConfirmation
        fileId="paper-a"
        version={2}
        mappingVersion={3}
        disabled={false}
        confirm={confirm}
      />
    </MemoryRouter>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "预览全卷匹配与评分依据" }),
  );
  await screen.findByText("纸面作答：A");
  view.rerender(
    <MemoryRouter>
      <PaperConfirmation
        fileId="paper-a"
        version={2}
        mappingVersion={4}
        disabled={false}
        confirm={confirm}
      />
    </MemoryRouter>,
  );
  await waitFor(() =>
    expect(screen.queryByText("纸面作答：A")).not.toBeInTheDocument(),
  );
  expect(confirm).not.toHaveBeenCalled();
});
