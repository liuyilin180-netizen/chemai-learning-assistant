import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { FormulaText } from "./ChemContent";
import { PublicQuestion } from "./LearningPages";
import type { Wrong } from "./learning-types";
import type { Run } from "./GenerationPage";

export function OriginalWrong({ wrong }: { wrong: Wrong }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" onClick={() => setOpen(true)}>查看原错题</button>{open && <OriginalDialog wrong={wrong} close={() => setOpen(false)}/>}</>;
}
function OriginalDialog({ wrong, close }: { wrong: Wrong; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", ""); return () => { if (d.open && typeof d.close === "function") d.close(); }; }, []);
  return <dialog className="learning-dialog original-wrong-dialog" ref={ref} onCancel={e => { e.preventDefault(); close(); }} aria-label="原错题对照"><div className="content-row"><h2>原错题对照</h2><button type="button" onClick={close} aria-label="关闭原题对照">×</button></div><h3>{wrong.question.title}</h3><PublicQuestion question={wrong.question}/><p>本人原答案：<FormulaText text={wrong.was_blank ? "未作答" : wrong.original_answer}/></p><p className="muted">原题与本轮变式分别保留作答和结果。</p><button type="button" onClick={close}>关闭对照</button></dialog>;
}

export function StudentVariantSession({ run, wrong, owner, answers, busy, message, uncertain, setAnswer, submit, query, prepareAgain }: {
  run: Run; wrong: Wrong; owner: string; answers: Record<string,string>; busy: boolean;
  message: string; uncertain: boolean; setAnswer: (id: string, answer: string) => void;
  submit: () => void; query: () => void;
  prepareAgain: () => void;
}) {
  const candidates = run.candidates.filter(x => x.ready && x.content);
  const key = `chemai:generation:${owner}:position:${run.id}`;
  const [index, setIndex] = useState(() => { try { const n = Number(sessionStorage.getItem(key) || "0"); return Number.isInteger(n) && n >= 0 && n < candidates.length ? n : 0; } catch { return 0; } });
  const heading = useRef<HTMLHeadingElement>(null);
  const current = Math.min(index, candidates.length - 1), candidate = candidates[current]!;
  const jump = (i: number) => {
    setIndex(i);
    try { sessionStorage.setItem(key, String(i)); } catch { /* Answer draft has separate failure feedback. */ }
    requestAnimationFrame(() => { heading.current?.focus(); heading.current?.scrollIntoView({ block: "start", behavior: "smooth" }); });
  };
  const missing = candidates.filter(c => !answers[c.id]).length;
  const back = `/student/wrong?tab=${wrong.archived ? "archived" : "active"}&open=${encodeURIComponent(wrong.id)}`;
  return <main className="teaching-content generation-page student-variant-session">
    <div className="content-row"><h1>错题变式练习</h1><span className="pill">{run.practice ? "已完成" : "单选训练"}</span></div>
    <p className="muted">{run.request.topic} · {candidates.length}题</p>
    <OriginalWrong wrong={wrong}/>
    {message && <p role={uncertain ? "alert" : "status"} className="generation-notice">{message}</p>}
    {uncertain && <button type="button" disabled={busy} onClick={query}>查询本轮提交结果</button>}
    {!!run.unavailable_count && <p className="muted">有{run.unavailable_count}题暂不可用，未纳入本轮训练。</p>}
    {run.practice ? <>
      <section className="card"><h2>本轮变式结果</h2><p>答对{run.practice.results.filter(x => x.status === "correct").length}/{run.practice.results.length}题。本轮变式结果单独记录。</p></section>
      {candidates.map((c,i) => { const result = run.practice!.results.find(x => x.candidate_id === c.id); const correct = result?.status === "correct"; return <section className="card variant-result" key={c.id} aria-label={`第${i+1}题结果`}><div className="content-row"><h2>第{i+1}题 · {c.content!.title}</h2><span className={`pill ${correct ? "result-correct" : "result-wrong"}`}>{correct ? "正确" : result?.status === "wrong" ? "错误" : "待核对"}</span></div><PublicQuestion question={{ ...c.content!, question_id: c.id, revision_id: "", version: 1, max_score: null }}/><p>本人作答：<strong>{run.practice!.answers[i] || "未作答"}</strong></p>{c.reference && <div className="answer-basis"><p>参考答案：<FormulaText text={c.reference.answer}/></p><FormulaText text={c.reference.analysis}/></div>}</section>; })}
      <div className="variant-result-actions"><Link className="button" to={back}>回到原错题</Link><button type="button" onClick={prepareAgain}>准备下一轮训练</button></div>
    </> : <>
      <div className="variant-progress"><span>第{current+1}/{candidates.length}题</span><span>已作答 {candidates.length-missing}/{candidates.length}</span><progress max={candidates.length} value={candidates.length-missing} aria-label="变式作答进度"/></div>
      <nav className="question-navigation" aria-label="变式题目导航">{candidates.map((c,i) => <button type="button" key={c.id} aria-current={i===current ? "step" : undefined} aria-label={`第${i+1}题，${answers[c.id] ? "已作答" : "未作答"}`} onClick={() => jump(i)}>{i+1}{answers[c.id] ? " ✓" : ""}</button>)}</nav>
      <section className="card variant-question"><h2 ref={heading} tabIndex={-1}>第{current+1}题 · {candidate.content!.title}</h2><PublicQuestion question={{ ...candidate.content!, question_id: candidate.id, revision_id: "", version: 1, max_score: null }} showChoices={false}/>{candidate.content!.choices.map((choice,j) => <label className="generation-option" key={j}><input type="radio" name={candidate.id} aria-label={`第${current+1}题选项${"ABCD"[j]}`} checked={answers[candidate.id] === "ABCD"[j]} disabled={busy || uncertain} onChange={() => setAnswer(candidate.id,"ABCD"[j]!)}/><b>{"ABCD"[j]}.</b><span className="generation-option-text"><FormulaText text={choice}/></span></label>)}</section>
      <p className="muted">切换题目保留已填答案，提交后查看结果与解析。</p>
      {current===candidates.length-1 && missing>0 && <p role="status">还有{missing}题未作答，可点击题号返回补充。</p>}
      <div className="variant-answer-actions"><button type="button" disabled={current===0 || busy} onClick={() => jump(current-1)}>上一题</button>{current<candidates.length-1 ? <button type="button" className="primary" onClick={() => jump(current+1)}>下一题</button> : <button type="button" className="primary" disabled={busy || uncertain || missing>0} onClick={submit}>{busy ? "正在提交…" : "提交本轮变式"}</button>}</div>
    </>}
  </main>;
}
