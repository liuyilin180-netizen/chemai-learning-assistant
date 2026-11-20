import { expect, it } from "vitest";
import { canonicalCsv, defaultColumns, parseCsv, readRosterFile } from "./roster-file";

it("CSV保留引号内逗号、换行、转义引号与前导零", () => {
  const rows = parseCsv('学号,姓名\r\n00001234,"林,同学"\r\n00005678,"张""同学\n甲"');
  expect(rows[1]).toEqual(["00001234", "林,同学"]);
  expect(rows[2]).toEqual(["00005678", '张"同学\n甲']);
  expect(parseCsv(canonicalCsv(rows.slice(1), 0, 1))).toEqual([["student_number", "name"], ...rows.slice(1)]);
});
it("任意列顺序可以映射，未匹配或重用列阻止预览", () => {
  expect(defaultColumns(["姓名", "备注", "学号"])).toEqual({ name: 0, number: 2 });
  expect(canonicalCsv([["林同学", "说明", "20260001"]], 2, 0)).toContain('"20260001","林同学"');
  expect(() => canonicalCsv([], -1, 1)).toThrow("匹配");
  expect(() => canonicalCsv([], 0, 0)).toThrow("同一列");
});
it("无记录、超行数、损坏CSV和不支持的格式不会成为有效名单", async () => {
  expect(() => parseCsv('name\n"abc')).toThrow("引号未闭合");
  await expect(readRosterFile(new File(["x"], "wrong.xls"))).rejects.toThrow(".csv或.xlsx");
  const text = "name,student_number\n" + Array.from({ length: 201 }, (_, i) => `林,${i}`).join("\n");
  const file = new File([text], "too-many.csv");
  Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(text).buffer });
  await expect(readRosterFile(file)).rejects.toThrow("200条");
});
