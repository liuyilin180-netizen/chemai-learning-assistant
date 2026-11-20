import { useEffect, useRef, useState } from "react";
import { readWorkspaceDraft, writeWorkspaceDraft, clearWorkspaceDraft } from "./workspace-drafts";
import type { AIRun } from "./useAssistance";

type Outgoing = { source: string; text: string; runId: string };
export function useTeacherChatDraft(owner: string | undefined, run: AIRun | null, pending: { id?: string; key: string } | null) {
  const memory = useRef(new Map<string, string>());
  const [, refresh] = useState(0);
  const [error, setError] = useState("");
  let savedId = "";
  try { savedId = JSON.parse(sessionStorage.getItem(`chemai:assistance:${owner}:chat`) || "null")?.id || ""; } catch { /* An invalid pointer cannot start work. */ }
  const conversation = run?.id || pending?.id || savedId || "new";
  const outgoing = owner ? readWorkspaceDraft<Outgoing>(owner, "chat-outgoing") : null;
  const scope = outgoing && (outgoing.runId === conversation || (!outgoing.runId && !run)) ? outgoing.source : conversation;
  const read = (id: string) => {
    if (!owner) return "";
    const value = memory.current.get(owner + ":" + id) ?? readWorkspaceDraft<unknown>(owner, "chat-draft:" + id);
    return typeof value === "string" ? value : "";
  };
  const write = (id: string, value: string) => {
    if (!owner) return;
    memory.current.set(owner + ":" + id, value);
    try { writeWorkspaceDraft(owner, "chat-draft:" + id, value); setError(""); }
    catch { setError("文字暂未保存到本机，请保留当前页面。"); }
  };
  useEffect(() => {
    if (!owner || run?.state !== "succeeded") return;
    const sent = readWorkspaceDraft<Outgoing>(owner, "chat-outgoing");
    if (sent?.runId !== run.id) return;
    for (const id of new Set([sent.source, sent.runId])) if (read(id) === sent.text) write(id, "");
    try { clearWorkspaceDraft(owner, "chat-outgoing"); } catch { setError("草稿清理未完成，请核对当前文字。"); } refresh(v => v + 1);
  }, [owner, run?.id, run?.state]);
  return {
    value: read(scope), error,
    set(value: string) { write(scope, value); if (outgoing?.runId && scope === outgoing.source) write(outgoing.runId, value); refresh(v => v + 1); },
    begin(text: string) {
      if (!owner) return undefined;
      const sent: Outgoing = { source: scope, text, runId: "" };
      try { writeWorkspaceDraft(owner, "chat-outgoing", sent); } catch { setError("发送记录暂未保存在本机，请保留页面。"); }
      return (planned: AIRun) => { write(planned.id, text); try { writeWorkspaceDraft(owner, "chat-outgoing", { ...sent, runId: planned.id }); } catch { setError("发送记录暂未保存在本机，请保留页面。"); } };
    },
    newChat() { if (!owner) return; try { clearWorkspaceDraft(owner, "chat-outgoing"); } catch { setError("草稿清理未完成，请核对当前文字。"); } write("new", ""); refresh(v => v + 1); },
  };
}
