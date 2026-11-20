import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "./auth";
import { useParentFamily, type FamilyChild } from "./ParentFamily";
import { ParentFamilyGate } from "./ParentOverview";
import { useParentMessages } from "./ParentMessageState";
import { linkedMessagePeriod, messageTime, type ParentMessage } from "./parent-message-data";
import { parentReportData, selectReportPeriod } from "./parent-report-data";
import "./parent-messages.css";

export function ParentMessages({ onOpenReport }: { onOpenReport?: () => void }) {
  const { user } = useAuth(), family = useParentFamily();
  return <main className="examples-main inbox-page"><div className="example-heading"><h1>收件箱</h1></div>
    {!family || family.phase !== "ready" ? <ParentFamilyGate /> : !family.child ? <section className="panel parent-message-state"><h2>请先绑定孩子</h2><p>绑定后可查看对应孩子的消息。</p><Link className="button primary" to="/parent/binding">绑定孩子</Link></section> : <MessageInbox key={`${user!.id}:${family.child.id}`} owner={user!.id} child={family.child} onOpenReport={onOpenReport}/>}
  </main>;
}
function MessageInbox({ owner, child, onOpenReport }: { owner: string; child: FamilyChild; onOpenReport?: () => void }) {
  const state = useParentMessages(), navigate = useNavigate();
  const [selected, setSelected] = useState<string | null>(null), [unreadOnly, setUnreadOnly] = useState(false), [reportError, setReportError] = useState("");
  if (!state || state.loading) return <section className="panel parent-message-state" role="status">正在读取消息…</section>;
  if (state.error) return <section className="panel parent-message-state"><h2>暂时无法读取阅读记录</h2><p role="alert">{state.error}</p><button onClick={state.retry}>重新读取阅读记录</button></section>;
  const visible = state.items.filter(m => !unreadOnly || !state.read.includes(m.id) || selected === m.id);
  const openReport = (message: ParentMessage) => {
    try {
      const period = linkedMessagePeriod(owner, child, message);
      if (!period) { setReportError("原报告暂不可用，当前消息仍保留。请稍后再试。"); return; }
      selectReportPeriod(owner, child.id, period);
      if (onOpenReport) onOpenReport(); else navigate("/parent/report");
    } catch { setReportError("原报告暂时无法核对，当前消息仍保留。请稍后重试。"); }
  };
  return <section className="panel inbox-panel" aria-label="消息列表">
    <p role="status">未读消息：{state.unread}条</p>
    <div className="message-filters"><button aria-pressed={!unreadOnly} onClick={() => { setUnreadOnly(false); setSelected(null); setReportError(""); }}>全部（{state.items.length}）</button><button aria-pressed={unreadOnly} onClick={() => { setUnreadOnly(true); setSelected(null); setReportError(""); }}>未读（{state.unread}）</button></div>
    <div className="example-messages">{visible.map(message => {
      const ack = state.acks[message.id], isOpen = selected === message.id;
      const report = message.report ? parentReportData(undefined, message.report.period) : null;
      return <div className={`message-entry ${isOpen ? "is-open" : ""}`} key={message.id}>
        <button className="message-summary" aria-expanded={isOpen} aria-controls={`message-detail-${message.id}`} onClick={() => {
          setSelected(isOpen ? null : message.id); setReportError(""); if (!isOpen && !ack) state.mark(message.id);
        }}><div className="message-copy"><small className="message-tag">{message.type}</small><b>{message.title}</b><p>{child.name}</p><time dateTime={message.time || undefined}>消息时间：{messageTime(message.time)}{message.time ? "（北京时间）" : ""}</time>{report && <p>报告记录期：{report.start}—{report.end}</p>}</div><span className="message-read-state">{ack?.phase === "unknown" ? "待确认" : state.read.includes(message.id) ? "已读" : "未读"}</span></button>
        {isOpen && <article className="example-detail message-detail" id={`message-detail-${message.id}`} role="region" aria-label={`${message.title}详情`}>
          <p>{message.text}</p>
          {ack && <div className="message-recovery"><p role="alert">{ack.text}</p>{ack.phase === "unknown" ? <button onClick={() => state.check(message.id)}>检查原已读保存结果</button> : <button onClick={() => state.mark(message.id)}>重试保存已读</button>}</div>}
          {reportError && <p role="alert">{reportError}</p>}
          <div className="message-actions">{message.report && <button onClick={() => openReport(message)}>查看学习报告</button>}<button onClick={() => { setSelected(null); setReportError(""); }}>关闭消息详情</button></div>
        </article>}
      </div>;
    })}</div>
    {!visible.length && <section className="parent-message-empty"><h2>{unreadOnly ? "暂无未读消息" : "暂无消息"}</h2><p>{unreadOnly ? "当前孩子的消息都已阅读。" : "这里会显示当前孩子的学习消息。"}</p></section>}
  </section>;
}
