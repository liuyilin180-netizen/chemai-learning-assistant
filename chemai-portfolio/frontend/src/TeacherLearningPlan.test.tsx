import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, afterEach, expect, it } from "vitest";
import { TeacherLearningPlan } from "./TeacherLearningPlan";
beforeEach(() => sessionStorage.clear());
afterEach(cleanup);
const show = (student = "a", historyOnly = false) => render(<TeacherLearningPlan owner="teacher" student={student} name="林同学" historyOnly={historyOnly}/>);
it("生成、调整、预览、确认与历史保持同一对象且不自动建立任务", () => {
  show(); fireEvent.click(screen.getByRole("button", { name: "生成学习计划草稿" }));
  fireEvent.change(screen.getByLabelText("本周目标"), { target: { value: "先核对反应条件" } });
  fireEvent.click(screen.getByRole("button", { name: "预览学习计划" }));
  fireEvent.click(screen.getByRole("button", { name: "确认发送给学生" }));
  expect(screen.getByRole("status")).toHaveTextContent("已确认");
  cleanup(); show("a", true);
  expect(screen.getByText(/已确认/)).toBeInTheDocument();
  expect(screen.getByText("先核对反应条件")).toBeInTheDocument();
  cleanup(); show("b");
  expect(screen.getByText("暂无学习计划草稿。")).toBeInTheDocument();
});
it("打回保存意见、修改后可以再确认，放弃仍保留草稿", () => {
  show(); fireEvent.click(screen.getByRole("button", { name: "生成学习计划草稿" }));
  fireEvent.click(screen.getByRole("button", { name: "打回修改" }));
  fireEvent.change(screen.getByLabelText("计划修改意见"), { target: { value: "减少一天练习" } });
  fireEvent.click(screen.getByRole("button", { name: "保存修改意见" }));
  expect(screen.getByRole("status")).toHaveTextContent("修改意见已保存");
  fireEvent.change(screen.getByLabelText("本周目标"), { target: { value: "先复习守恒" } });
  fireEvent.click(screen.getByRole("button", { name: "放弃本次发送" }));
  cleanup(); show();
  expect(screen.getByLabelText("本周目标")).toHaveValue("先复习守恒");
  expect(screen.getByText("草稿保留")).toBeInTheDocument();
});
it("旧个人计划草稿被带入且原记录不删除", () => {
  const legacy = JSON.stringify({ period: "旧周期", goal: "原目标", minutes: 25, days: ["原每日安排"] });
  sessionStorage.setItem("chemai:plan:teacher:student:a", legacy);
  show(); expect(screen.getByLabelText("本周目标")).toHaveValue("原目标");
  expect(sessionStorage.getItem("chemai:plan:teacher:student:a")).toBe(legacy);
});
