import { readUtf8Csv } from "./csv-file";
export type FileRows = { headers: string[]; rows: string[][] };
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], value = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') { if (quoted && text[i + 1] === '"') { value += '"'; i++; } else quoted = !quoted; }
    else if (c === "," && !quoted) { row.push(value); value = ""; }
    else if ((c === "\n" || c === "\r") && !quoted) { if (c === "\r" && text[i + 1] === "\n") i++; row.push(value); if (row.some(x => x.trim())) rows.push(row); row = []; value = ""; }
    else value += c;
  }
  if (quoted) throw new Error("CSV引号未闭合，请核对文件。");
  row.push(value); if (row.some(x => x.trim())) rows.push(row);
  return rows;
}
export async function readRosterFile(file: File): Promise<FileRows> {
  let rows: string[][];
  if (/\.csv$/i.test(file.name)) {
    if (file.size > 256 * 1024) throw new Error("CSV不得超过256KiB");
    rows = parseCsv(await readUtf8Csv(file));
  } else if (/\.xlsx$/i.test(file.name)) {
    if (file.size > 5 * 1024 * 1024) throw new Error("Excel不得超过5MiB");
    try {
      const { readSheet } = await import("read-excel-file/browser");
      const sheet = await readSheet(file);
      rows = sheet.map(row => row.map(cell => cell == null ? "" : cell instanceof Date || typeof cell === "boolean" ? "" : String(cell)));
    } catch { throw new Error("Excel文件无法读取，请选择有效且未加密的.xlsx文件。"); }
  } else throw new Error("请选择.csv或.xlsx文件");
  if (rows.length < 2) throw new Error("文件缺少表头或学生记录。");
  if (rows.length > 201) throw new Error("单次最多导入200条学生记录。");
  const headers = rows[0]!.map(x => x.trim().replace(/^\uFEFF/, ""));
  if (!headers.some(Boolean)) throw new Error("文件首行应为字段名称。");
  return { headers, rows: rows.slice(1) };
}
export function canonicalCsv(rows: string[][], numberColumn: number, nameColumn: number): string {
  if (numberColumn < 0 || nameColumn < 0 || numberColumn === nameColumn) throw new Error("请分别匹配学号和姓名字段，不能选择同一列。");
  const quote = (s: string) => '"' + s.trim().replaceAll('"', '""') + '"';
  const text = "student_number,name\n" + rows.map(row => [quote(row[numberColumn] || ""), quote(row[nameColumn] || "")].join(",")).join("\n");
  if (new TextEncoder().encode(text).length > 256 * 1024) throw new Error("转换后的名单超过256KiB，请减少记录后重试。");
  return text;
}
export function defaultColumns(headers: string[]) {
  return { number: headers.findIndex(x => /^(student_number|学号|学生学号)$/i.test(x)), name: headers.findIndex(x => /^(name|姓名|学生姓名)$/i.test(x)) };
}
