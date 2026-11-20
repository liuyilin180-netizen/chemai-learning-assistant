import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FileDropZone } from "./FileDropZone";
afterEach(cleanup);
it("拖入和选择文件共用本地回调，不执行上传", () => {
  const select = vi.fn();
  render(<FileDropZone disabled={false} onSelect={select} />);
  const file = new File(["image"], "answer.png", { type: "image/png" });
  fireEvent.drop(screen.getByRole("button", { name: "选择或拖拽答题卡" }), {
    dataTransfer: { files: [file] },
  });
  expect(select).toHaveBeenCalledWith(file);
  fireEvent.change(screen.getByLabelText("选择文件"), {
    target: { files: [file] },
  });
  expect(select).toHaveBeenCalledTimes(2);
});
it("多文件、超限、非法文件和忙碌时不替换原选择", () => {
  const select = vi.fn();
  const view = render(<FileDropZone disabled={false} onSelect={select} />);
  const zone = screen.getByRole("button", { name: "选择或拖拽答题卡" });
  const file = new File(["ok"], "answer.pdf");
  fireEvent.drop(zone, { dataTransfer: { files: [file, file] } });
  expect(screen.getByRole("alert")).toHaveTextContent("请每次选择一份答题卡");
  fireEvent.drop(zone, {
    dataTransfer: { files: [new File(["bad"], "bad.exe")] },
  });
  expect(screen.getByRole("alert")).toHaveTextContent("原选择已保留");
  const large = new File(["x"], "large.png");
  Object.defineProperty(large, "size", { value: 6 * 1024 * 1024 });
  fireEvent.drop(zone, { dataTransfer: { files: [large] } });
  expect(select).not.toHaveBeenCalled();
  view.rerender(<FileDropZone disabled onSelect={select} />);
  fireEvent.drop(zone, { dataTransfer: { files: [file] } });
  expect(select).not.toHaveBeenCalled();
});
