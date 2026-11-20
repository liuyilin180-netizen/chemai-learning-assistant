import { expect, it, vi } from "vitest";
import { CsvFileError, readUtf8Csv } from "./csv-file";

it("浏览器缺少File.arrayBuffer时仍可读取正确UTF-8样本", async () => {
  const file = new File(
    ["\ufeffstudent_number,name\r\n20260002,小周（测试）\r\n"],
    "sample.csv",
  );
  Object.defineProperty(file, "arrayBuffer", { value: undefined });
  expect(await readUtf8Csv(file)).toContain("小周（测试）");
});
it("arrayBuffer读取失败时回退FileReader，不误报编码", async () => {
  const file = new File(
    ["student_number,name\n20260002,小周（测试）"],
    "sample.csv",
  );
  Object.defineProperty(file, "arrayBuffer", {
    value: () => Promise.reject(new TypeError("bridge read failure")),
  });
  expect(await readUtf8Csv(file)).toContain("小周（测试）");
});
it("确实无效的UTF-8字节仍拒绝，不替换乱码后继续导入", async () => {
  const file = new File([new Uint8Array([0xff, 0xfe, 0x80])], "bad.csv");
  await expect(readUtf8Csv(file)).rejects.toMatchObject({ kind: "encoding" });
});
it("底层读取失败显示读取问题，不误报编码问题", async () => {
  const file = new File(["valid"], "sample.csv");
  Object.defineProperty(file, "arrayBuffer", { value: undefined });
  const spy = vi
    .spyOn(FileReader.prototype, "readAsArrayBuffer")
    .mockImplementation(() => {
      throw new TypeError("cannot read");
    });
  try {
    await expect(readUtf8Csv(file)).rejects.toMatchObject({
      kind: "unreadable",
    });
  } finally {
    spy.mockRestore();
  }
});
