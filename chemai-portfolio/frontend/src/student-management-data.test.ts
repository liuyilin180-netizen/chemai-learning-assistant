import { beforeEach, expect, it } from "vitest";
import { filterStudents, managementRows, readManagement, type ManagedStudent } from "./student-management-data";
const classes = [{ id: "a", name: "高三(1)班" }, { id: "b", name: "高三(2)班" }];
const students: ManagedStudent[] = [{ id: "s0", display_name: "林同学", student_number: "20260001", classes }, { id: "s1", display_name: "张同学", student_number: "20260002", classes }];
beforeEach(() => sessionStorage.clear());
it("班级画像沿用同一班级学情绑定，不按全名单顺序换分", () => {
  sessionStorage.setItem("chemai:class-overview:teacher:b:profiles", JSON.stringify({ s0: 1, s1: 0 }));
  const { rows } = managementRows("teacher", classes, students, "b");
  expect(rows[0]?.score).toBe(54); expect(rows[1]?.score).toBe(92);
  expect(filterStudents(rows, "20260001", "b", "0")).toHaveLength(1);
  expect(filterStudents(rows, "20260001", "b", "1")).toHaveLength(0);
});
it("本地新增档案不自动获得展示成绩或诊断，按实际资料显示缺失", () => {
  const local: ManagedStudent = { ...students[0]!, id: "local-student:one", student_number: "20269999", local: true };
  const { rows } = managementRows("teacher", classes, [local], "a");
  expect(rows[0]).toMatchObject({ score: null, rate: null, barrier: null, radar: null, activity: null, records: [] });
  expect(filterStudents(rows, "", "a", "pending")).toHaveLength(1);
});
it("不同教师本地记录隔离，损坏记录不渲染为学生或邀请码", () => {
  sessionStorage.setItem("owner-a", JSON.stringify({ students: [{ ...students[0], id: "local-student:one", local: true }, { id: "invalid" }], invitations: { a: { code: "1234567", expires: 9999999 }, b: { code: "bad" } } }));
  expect(readManagement("owner-a").students).toHaveLength(1);
  expect(Object.keys(readManagement("owner-a").invitations)).toEqual(["a"]);
  expect(readManagement("owner-b")).toEqual({ students: [], invitations: {} });
});
