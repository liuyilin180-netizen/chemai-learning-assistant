import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChartBoundary } from "./ClassOverview";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it("一个图表失败不影响其他图，单独重试可恢复", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let unavailable = true;
  function Chart() { if (unavailable) throw new Error("chart unavailable"); return <p>知识点图已恢复</p>; }
  render(<><ChartBoundary title="知识点错误率"><Chart/></ChartBoundary><ChartBoundary title="认知障碍"><p>障碍图仍然可查看</p></ChartBoundary></>);
  expect(screen.getByRole("alert")).toHaveTextContent("此统计图加载失败");
  expect(screen.getByText("障碍图仍然可查看")).toBeInTheDocument();
  unavailable = false;
  fireEvent.click(screen.getByRole("button", { name: "重试知识点错误率" }));
  expect(screen.getByText("知识点图已恢复")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
