import type { Grade, Official } from "./learning-types";
const names: Record<string, string> = { correct: "正确", partial: "部分正确", wrong: "错误", pending: "待核对" };
export function OriginalGradeComparison({ official, index, current, maximum }: { official: Official; index: number; current: Grade; maximum: number | null }) {
  const original = official.items?.[index];
  const score = (value: number | null | undefined) => value == null ? "未提供确定分值" : value + "分";
  const deduction = (value: number | null | undefined) => value == null || maximum == null ? "未提供" : Math.round((maximum - value) * 100) / 100 + "分";
  return <section className="original-grade-comparison" aria-label={`第${index + 1}题原判与更正对照`}><h3>原判与本次更正</h3><table><thead><tr><th>核对项</th><th>正式原判 · v{official.version}</th><th>本次更正草稿</th></tr></thead><tbody><tr><th>判定</th><td>{original ? names[original.status] || "未提供" : "未提供逐题原判"}</td><td>{names[current.status] || "待核对"}</td></tr><tr><th>得分</th><td>{score(original?.score)}</td><td>{score(current.score)}</td></tr><tr><th>扣分</th><td>{deduction(original?.score)}</td><td>{deduction(current.score)}</td></tr></tbody></table><p>原判逐题扣分说明：未单独记录，请结合本题参考与采分依据核对。</p>{official.note && <details><summary>原判备注（整卷）</summary><p className="pre-wrap">{official.note}</p></details>}</section>;
}
