import { useState } from "react";
import { Link } from "react-router-dom";
import { useRosterData } from "./roster-api";
import { QuestionPreview, type QuestionContent } from "./ChemContent";
export function HistoricalQuestions() {
  const [version, setVersion] = useState(0), [query, setQuery] = useState(""), [year, setYear] = useState("");
  const r = useRosterData<{ items: { id: string; content: QuestionContent; source: { label: string }; revisions: { id: string }[]; confirmed_current: boolean }[] }>("/teacher/questions?page_size=50", version);
  const rows = r.data?.items.filter(q => /真题|高考|全国|课程素材|试卷/.test(q.source.label)) || [];
  const years = [...new Set(rows.flatMap(q => q.source.label.match(/20\d{2}/g) || []))].sort().reverse();
  const shown = rows.filter(q => (!year || q.source.label.includes(year)) && (q.content.title + q.content.stem + q.source.label).includes(query.trim()));
  return <main className="teaching-content"><h1>历史真题库</h1><p className="muted">查看已有试卷与课程来源，核对原题、参考和适配记录后使用。</p><section className="panel"><div className="content-toolbar"><label>来源年份<select aria-label="真题来源年份" value={year} onChange={e => setYear(e.target.value)}><option value="">全部已有年份</option>{years.map(y => <option key={y}>{y}</option>)}</select></label><label>搜索原题或来源<input aria-label="搜索历史题目" value={query} onChange={e => setQuery(e.target.value)} placeholder="题目、来源或关键词"/></label></div>{r.loading ? <p role="status">正在读取已有题目…</p> : r.error ? <><p role="alert">{r.error}</p><button onClick={() => setVersion(v => v + 1)}>重新读取题目</button></> : <>{shown.map(q => <article className="panel" key={q.id}><h2>{q.content.title}</h2><p>{q.source.label} · {q.confirmed_current ? "当前版本已确认" : "仍需核对"}</p><details><summary>查看原题与参考</summary><QuestionPreview content={q.content} answers/></details><div className="content-actions"><Link className="button" to={`/teacher/questions/${q.id}`}>核对来源与适配记录</Link>{q.revisions.length > 0 && <Link className="button" to={`/teacher/generate?revision_id=${encodeURIComponent(q.revisions.at(-1)!.id)}`}>选作变式蓝本</Link>}</div></article>)}{!shown.length && <p>暂无符合条件的已有来源题目。</p>}</>}</section></main>;
}
