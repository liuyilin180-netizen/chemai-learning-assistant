import { useEffect, useRef, useState } from "react";
import { ArrowUp, Lightbulb } from "lucide-react";
import { reportQuestion, type ReportContext } from "./parent-report-data";

type Message = { role: string; text: string; context?: ReportContext | null };
function validContext(value: unknown, owner?: string, childId?: string): value is ReportContext {
  const c = value as ReportContext | null;
  return !!c && c.owner === owner && c.childId === childId && typeof c.label === "string" && typeof c.childName === "string" && typeof c.scope === "string" && !!c.report && [c.report.submitted, c.report.judged, c.report.correct].every(n => Number.isInteger(n) && n >= 0) && c.report.correct <= c.report.judged && c.report.judged <= c.report.submitted;
}
function restoreChat(key?: string, owner?: string, childId?: string): { input: string; messages: Message[]; draftContext: ReportContext | null } {
  try {
    const data = key ? JSON.parse(sessionStorage.getItem(key) || "null") : null;
    return { input: typeof data?.input === "string" ? data.input.slice(0, 1000) : "", messages: Array.isArray(data?.messages) ? data.messages.filter((m: Message) => ["user", "assistant"].includes(m?.role) && typeof m.text === "string" && (!m.context || validContext(m.context, owner, childId))).slice(-100) : [], draftContext: validContext(data?.draftContext, owner, childId) ? data.draftContext : null };
  } catch { return { input: "", messages: [], draftContext: null }; }
}
export function ParentSupport({ storageKey, owner, childId, reportContext, prefill, onPrefillHandled }: { storageKey?: string; owner?: string; childId?: string; reportContext?: ReportContext | null; prefill?: { id: string; context: ReportContext } | null; onPrefillHandled?: () => void }) {
  const scroll = useRef<HTMLDivElement>(null);
  const [saved] = useState(() => restoreChat(storageKey, owner, childId));
  const [input, setInput] = useState(saved.input), [draftContext, setDraftContext] = useState<ReportContext | null>(saved.draftContext);
  const [messages, setMessages] = useState<Message[]>(saved.messages), [choice, setChoice] = useState<ReportContext | null>(null);
  const [saveError, setSaveError] = useState(false);
  const handled = useRef("");
  useEffect(() => {
    if (!prefill || handled.current === prefill.id || !validContext(prefill.context, owner, childId)) return;
    handled.current = prefill.id;
    const next = reportQuestion(prefill.context);
    if (input.trim() && (input !== next || draftContext?.scope !== prefill.context.scope)) setChoice(prefill.context);
    else { setInput(next); setDraftContext(prefill.context); }
    onPrefillHandled?.();
  }, [prefill?.id]);
  useEffect(() => {
    if (!storageKey) return;
    try { sessionStorage.setItem(storageKey, JSON.stringify({ input, draftContext, messages: messages.slice(-100) })); setSaveError(false); }
    catch { setSaveError(true); }
  }, [storageKey, input, draftContext, messages]);
  useEffect(() => { scroll.current?.scrollTo?.({ top: scroll.current.scrollHeight, behavior: "smooth" }); }, [messages.length]);
  const ask = () => {
    const text = input.trim(); if (!text || choice) return;
    let answer: string;
    if (/其他孩子|班级排名|原始试卷|内部评语/.test(text)) answer = "这里只讨论当前孩子授权范围内的汇总信息，不提供其他孩子的数据、排名、原始试卷或教师内部评语。";
    else if (draftContext && /报告|周报|解读/.test(text)) {
      const r = draftContext.report;
      answer = r.submitted > 0 ? `${draftContext.childName}在${draftContext.label}已提交${r.submitted}题，已确认判定${r.judged}题，其中正确${r.correct}题。它反映本期作答表现，不能据此认定稳定掌握或进步。可以请孩子选择一道仍有疑问的题，先说明条件和思路。` : `${draftContext.childName}在${draftContext.label}暂无可核对的学习资料，无法据此判断分数、掌握程度或进步。可以先和孩子聊聊最近学习的内容，待有资料后再回顾。`;
    } else answer = /错|交流|陪伴/.test(text) ? "先请孩子说出题意、已知条件和自己的第一步，再一起检查遗漏的条件。先肯定思考过程，避免只追问分数。" : /报告|周报|薄弱/.test(text) ? "薄弱点是需要回顾的线索，不是对孩子能力的定论。可以选一道题让孩子说明思路，再讨论下一步安排。" : "可以先和孩子一起确定本周最想解决的一个学习问题。你也可以聊聊如何讨论错题，或如何理解学习周报。";
    setMessages(m => [...m, { role: "user", text, context: draftContext }, { role: "assistant", text: answer, context: draftContext }]);
    setInput(""); setDraftContext(null);
  };
  return <section className="parent-support-chat">
    {saveError && <p role="alert">对话暂未保存，关闭前请保留需要的内容。</p>}
    <div className="parent-support-messages" ref={scroll}>
      <div className="parent-support-welcome"><Lightbulb size={23}/><h2>理解孩子，也陪伴每一次进步</h2><p>你可以聊聊孩子的学习习惯、错题交流和周报，一起找到更合适的陪伴方式。</p><div>{["孩子做错题时怎么交流？", "如何理解周报里的薄弱点？"].map(q => <button key={q} onClick={() => { setInput(q); setDraftContext(reportContext || null); }}>{q}</button>)}</div></div>
      {messages.map((m, i) => <div key={i} className={`parent-support-bubble ${m.role}`}><b>{m.role === "user" ? "我" : "家长AI助手"}</b>{m.context && <p className="parent-support-scope">学习报告：{m.context.label}</p>}<p>{m.text}</p></div>)}
    </div>
    {choice && <section className="parent-support-context" aria-label="报告问题与草稿选择"><p>已有未发送内容，是否使用{choice.label}的报告解读问题？</p><div><button onClick={() => setChoice(null)}>保留原草稿</button><button onClick={() => { setInput(reportQuestion(choice)); setDraftContext(choice); setChoice(null); }}>使用报告问题</button></div></section>}
    {input.trim() && <p className="parent-support-scope">{draftContext ? `草稿关联报告：${draftContext.label}` : "草稿未关联具体报告"}</p>}
    <form className="parent-support-compose" onSubmit={e => { e.preventDefault(); ask(); }}><input aria-label="家长助手问题" placeholder="想了解孩子的哪方面学习情况？" value={input} maxLength={1000} onChange={e => { if (!input.trim()) setDraftContext(reportContext || null); if (!e.target.value.trim()) setDraftContext(null); setInput(e.target.value); }}/><button aria-label="发送家长问题" disabled={!input.trim() || !!choice}><ArrowUp size={20}/></button></form>
  </section>;
}
