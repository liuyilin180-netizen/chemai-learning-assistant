import { expect, it } from "vitest";
import { bindProfiles, overviewModel, periods, reportHtml } from "./class-overview-data";
import type { RosterStudent } from "./roster-types";

const students: RosterStudent[] = Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, display_name: `同学${i}`, student_number: `202600${i}`, classes: [{ id: "a", name: "高三(1)班" }] }));
it("超过已有资料的人不补分，指标、障碍和趋势按同一范围统计", () => {
  const all = overviewModel(students, bindProfiles({}, students), periods[0]);
  expect(all.total).toBe(7);
  expect(all.scored).toBe(6);
  expect(all.mean).toBe(66.1);
  expect(all.examCount).toBe(2);
  expect(all.rows[6]?.score).toBeNull();
  expect(all.classified).toBe(5);
  expect(all.barriers.map(b => b.count)).toEqual([2, 1, 2]);
  expect(all.attention).toHaveLength(4);
  expect(all.warnings).toHaveLength(3);
  expect(all.trend.every(t => t.count === 6)).toBe(true);
  expect(all.errors.map(e => e.value)).toEqual([...all.errors.map(e => e.value)].sort((a, b) => b - a));
});
it("近14天只有月考，空范围不把成绩变0，也不产生趋势和预警", () => {
  const slots = bindProfiles({}, students);
  const single = overviewModel(students, slots, periods[1]);
  expect(single.examCount).toBe(1);
  expect(single.rows.every(r => r.records.length <= 1)).toBe(true);
  expect(single.trend[0]?.id).toBe("monthly");
  const empty = overviewModel(students, slots, { id: "empty", label: "空范围", start: "2026-08-01", end: "2026-08-31" });
  expect(empty.mean).toBeNull();
  expect(empty.scored).toBe(0);
  expect(empty.examCount).toBe(0);
  expect(empty.warnings).toEqual([]);
  expect(empty.errors).toEqual([]);
  expect(empty.rows.every(r => r.score === null && !r.attention)).toBe(true);
});
it("资料按对象稳定绑定，重新排序或移除后不转给新学生", () => {
  const slots = bindProfiles({}, students.slice(0, 6));
  expect(bindProfiles(slots, [...students].reverse())).toEqual(slots);
  expect(bindProfiles(slots, [students[6]!])[students[6]!.id]).toBeUndefined();
  expect(new Set(Object.values(bindProfiles({ bad: -1, duplicate: 0, other: 0 }, students))).size).toBe(6);
});
it("HTML导出保留所选范围、缺成绩与预警处置，并转义输入", () => {
  const input = [...students];
  input[1] = { ...input[1]!, display_name: '<img src=x onerror="alert(1)">' };
  const model = overviewModel(input, bindProfiles({}, input), periods[1]);
  const warning = model.warnings[0]!;
  const html = reportHtml({ className: "高三<1>班", period: periods[1], model, actions: { [warning.id]: { state: "processed", note: "<script>alert(2)</script>", at: "2026-11-10" } } });
  expect(html).toContain("2026-10-18—2026-10-31");
  expect(html).toContain("成绩覆盖6/7人");
  expect(html).toContain("暂无成绩");
  expect(html).toContain("已处理");
  expect(html).toContain("&lt;script&gt;");
  expect(html).toContain("&lt;img");
  expect(html).not.toContain("<script>");
  expect(html).not.toContain("<img");
});
