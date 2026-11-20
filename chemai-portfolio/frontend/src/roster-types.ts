export type Classroom = { id: string; name: string };
export type RosterStudent = {
  id: string;
  display_name: string;
  student_number: string;
  classes: Classroom[];
};
export type Candidate = {
  id: string;
  display_name: string;
  student_number: string;
  already_present: boolean;
};
export type ImportRow = {
  row_number: number;
  student_number: string;
  name: string;
  status: string;
  reason: string;
};
export type ImportResult = {
  id: string;
  request_key: string;
  class_id: string;
  filename: string;
  state: "preview" | "finished";
  expires_at: number;
  expired: boolean;
  rows: ImportRow[];
  summary: Record<string, number>;
};
export type Recovery = { request_key: string; class_id: string; id?: string };
export const statusNames: Record<string, string> = {
  ready: "可加入",
  already_present: "已存在",
  duplicate: "文件内重复",
  invalid: "无效",
  added: "已加入",
  skipped: "已跳过",
  rejected: "未加入",
};
