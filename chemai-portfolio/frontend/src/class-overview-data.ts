import type { RosterStudent } from "./roster-types";

// Fixed prototype presentation records; never formal scores or AI evaluations.
export const periods = [
  { id: "30", label: "近30天", start: "2026-10-02", end: "2026-10-31" },
  { id: "14", label: "近14天", start: "2026-10-18", end: "2026-10-31" },
  { id: "semester", label: "本学期", start: "2026-09-01", end: "2026-10-31" },
  { id: "single", label: "仅单次考试（10月月考）", start: "2026-10-24", end: "2026-10-24" },
] as const;
export type Period = { id: string; label: string; start: string; end: string };
export const exams = [
  { id: "baseline", title: "10月摸底", date: "2026-10-05" },
  { id: "monthly", title: "10月月考", date: "2026-10-24" },
];
export const knowledgeNames = ["工业催化与平衡移动", "弱酸电离与水解", "沉淀溶解平衡", "电极反应式", "有机合成分析"];
export const barrierNames = ["概念理解", "审题信息提取", "化学表述"];
const profiles = [
  { scores: [88, 92], rates: [87, 92], errors: [15, 12, 10, 8, 6], barrier: null, weak: "晶胞密度空间构型", review: "已全卷面批", advice: "保持综合题训练", attention: "", warning: null },
  { scores: [58, 54], rates: [55, 54], errors: [70, 58, 49, 43, 37], barrier: 0, weak: "工艺流程与催化条件", review: "待二次过关", advice: "核对条件与守恒依据", attention: "工艺流程题反复遗漏催化条件，建议重点讲评。", warning: { kind: "错题率偏高", basis: "工艺流程关联练习错误率偏高，需核对反应条件与守恒关系。" } },
  { scores: [62, 58.5], rates: [60, 58.5], errors: [57, 65, 45, 39, 32], barrier: 1, weak: "弱酸电离曲线审题", review: "待核对题设", advice: "圈画关键条件与图表拐点", attention: "图表信息提取不完整，容易漏看恒温恒容条件。", warning: null },
  { scores: [70, 73.5], rates: [69, 73.5], errors: [31, 28, 42, 30, 25], barrier: 2, weak: "溶度积计算与表达", review: "常规跟踪", advice: "补全单位与推导步骤", attention: "", warning: null },
  { scores: [63.5, 52.5], rates: [62, 52.5], errors: [66, 55, 58, 62, 45], barrier: 2, weak: "电解池电极反应式", review: "待教师跟进", advice: "分步骤核对电极与电子数", attention: "最近一次较摸底下降11分，需要回看留空与表达步骤。", warning: { kind: "成绩下滑", basis: "最近一次成绩52.5分，较摸底63.5分下降11分。" } },
  { scores: [67, 66], rates: [66, 65], errors: [42, 47, 35, 38, 29], barrier: 0, weak: "平衡与离子浓度关系", review: "练习待跟进", advice: "检查近期练习进展", attention: "近期针对性练习未完成，需要确认学习进展。", warning: { kind: "未活跃", basis: "针对性微练习超过5天未提交，需要教师确认实际情况。" } },
];
export type Slots = Record<string, number>;
export function bindProfiles(saved: Slots, students: RosterStudent[]): Slots {
  const next: Slots = {};
  for (const [id, slot] of Object.entries(saved || {}))
    if (Number.isInteger(slot) && slot >= 0 && slot < profiles.length && !Object.values(next).includes(slot)) next[id] = slot;
  for (const student of [...students].sort((a, b) => a.id.localeCompare(b.id))) {
    if (next[student.id] !== undefined) continue;
    const available = profiles.findIndex((_, i) => !Object.values(next).includes(i));
    if (available !== -1) next[student.id] = available;
  }
  return next;
}
export type OverviewRow = RosterStudent & {
  score: number | null; rate: number | null; weak: string | null; review: string | null;
  advice: string | null; barrier: number | null; attention: string;
  records: { id: string; title: string; date: string; score: number; rate: number }[];
};
export type Warning = { id: string; studentId: string; name: string; number: string; kind: string; basis: string; at: string };
const round = (n: number) => Math.round(n * 10) / 10;
export function overviewModel(students: RosterStudent[], slots: Slots, period: Period, corrections: Record<string, { barrier: number | null }> = {}) {
  const selected = exams.map((e, i) => ({ ...e, index: i })).filter(e => e.date >= period.start && e.date <= period.end);
  const warnings: Warning[] = [];
  const errorSamples: number[][] = [];
  const rows: OverviewRow[] = students.map(student => {
    const profile = profiles[slots[student.id]];
    const records = profile ? selected.map(e => ({ ...e, score: profile.scores[e.index]!, rate: profile.rates[e.index]! })) : [];
    const latest = records.at(-1);
    if (profile && latest) {
      for (const record of records) errorSamples.push(profile.errors.map(n => Math.min(100, n + (record.id === "baseline" ? 5 : 0))));
      if (profile.warning && latest.id === "monthly") warnings.push({ id: `${student.id}:${latest.id}:${profile.warning.kind}`, studentId: student.id, name: student.display_name, number: student.student_number, kind: profile.warning.kind, basis: profile.warning.basis, at: latest.date + " 16:40" });
    }
    const correction = latest ? corrections[student.id] : undefined;
    return { ...student, records, score: latest?.score ?? null, rate: latest?.rate ?? null, weak: latest ? profile.weak : null, review: correction ? "教师已复核" : latest ? profile.review : null, advice: latest ? profile.advice : null, barrier: correction ? correction.barrier : latest ? profile.barrier : null, attention: latest ? profile.attention : "" };
  });
  const scored = rows.filter(r => r.score !== null);
  const trend = selected.map(exam => {
    const values = rows.flatMap(r => r.records.filter(x => x.id === exam.id).map(x => x.score));
    return { ...exam, count: values.length, mean: values.length ? round(values.reduce((a, b) => a + b, 0) / values.length) : null };
  }).filter(e => e.count);
  const errors = errorSamples.length ? knowledgeNames.map((name, i) => ({ name, value: round(errorSamples.reduce((n, values) => n + values[i]!, 0) / errorSamples.length) })).sort((a, b) => b.value - a.value) : [];
  const barriers = barrierNames.map((name, i) => ({ name, count: rows.filter(r => r.barrier === i).length }));
  return { rows, scored: scored.length, total: rows.length, examCount: trend.length, mean: scored.length ? round(scored.reduce((n, r) => n + r.score!, 0) / scored.length) : null, trend, errors, barriers, classified: barriers.reduce((n, b) => n + b.count, 0), attention: rows.filter(r => r.attention).sort((a, b) => a.score! - b.score!), warnings };
}
export type OverviewModel = ReturnType<typeof overviewModel>;
export type WarningAction = { state: "processed" | "ignored"; note: string; at: string };
export type ReportSnapshot = { className: string; period: Period; model: OverviewModel; actions: Record<string, WarningAction> };
export function escapeHtml(value: string) { return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
export function reportHtml(snapshot: ReportSnapshot) {
  const { className, period, model } = snapshot;
  const text = (value: string) => escapeHtml(value);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${text(className)} 学情报告</title><style>body{font:16px/1.7 system-ui,sans-serif;color:#172c40;max-width:1000px;margin:40px auto;padding:0 20px}table{width:100%;border-collapse:collapse}th,td{padding:10px;text-align:left;border:1px solid #dce5ec}small{color:#52687b}</style></head><body><h1>${text(className)} 学情报告</h1><p>${text(period.label)}：${text(period.start)}—${text(period.end)}</p><h2>总体概况</h2><p>考试${model.examCount}次；需关注${model.attention.length}人；班级${model.total}人；最近均分${model.mean === null ? "暂无数据" : model.mean + "分"}。</p><p>成绩覆盖${model.scored}/${model.total}人；诊断覆盖${model.classified}/${model.scored}名有成绩学生。</p><h2>高频失分知识点</h2><p>关联题目错误率，非掌握率。</p><ul>${model.errors.map(x => `<li>${text(x.name)}：${x.value}%</li>`).join("") || "<li>暂无知识点统计</li>"}</ul><h2>主导认知障碍</h2><ul>${model.barriers.map(x => `<li>${text(x.name)}：${x.count}人</li>`).join("")}</ul><h2>考试趋势</h2>${model.trend.length < 2 ? "<p>单次考试或暂无考试，趋势数据不足。</p>" : ""}<ul>${model.trend.map(x => `<li>${text(x.title)}（${x.date}）：${x.mean}分，${x.count}人</li>`).join("")}</ul><h2>教学建议</h2><p>${model.attention.length ? "优先核对关注学生的原答和失分原因，围绕高频薄弱知识点安排讲评与后续练习。" : "当前范围没有重点关注条目；结合后续有效记录继续跟踪。"}</p><h2>学生明细</h2><table><thead><tr><th>姓名</th><th>学号</th><th>成绩</th><th>正确率</th><th>薄弱点</th><th>复核状态</th><th>建议</th></tr></thead><tbody>${model.rows.map(r => `<tr><td>${text(r.display_name)}</td><td>${text(r.student_number)}</td><td>${r.score ?? "暂无成绩"}</td><td>${r.rate === null ? "—" : r.rate + "%"}</td><td>${text(r.weak || "暂无诊断")}</td><td>${text(r.review || "待补充")}</td><td>${text(r.advice || "先补充有效记录")}</td></tr>`).join("")}</tbody></table><h2>学情预警</h2><ul>${model.warnings.map(w => `<li>${text(w.name)} · ${text(w.kind)}：${text(w.basis)}；${snapshot.actions[w.id] ? (snapshot.actions[w.id]!.state === "processed" ? "已处理" : "已忽略") + "；备注：" + text(snapshot.actions[w.id]!.note) : "待处理"}</li>`).join("") || "<li>当前范围无待处理预警</li>"}</ul></body></html>`;
}
