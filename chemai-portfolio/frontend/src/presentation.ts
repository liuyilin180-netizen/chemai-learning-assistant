// Keep persisted local IDs while presenting the names used in the prototype.
export const childName = (id: string | null) =>
  id === "小青" ? "张同学" : "林同学";
export const classNames = ["高三(1)班", "高三(2)班"];

// Presentation only: keep account records, CSV matching and stored ids intact.
export const personName = (name?: string | null) =>
  (name ?? "").replace(/(?:（测试）|\(测试\))$/u, "");
export const classroomName = (name: string) => name.replace(/体验班$/u, "1班");
