import { useEffect, useRef, useState } from "react";
import type { AIRun } from "./useAssistance";
import { readWorkspaceDraft, writeWorkspaceDraft } from "./workspace-drafts";
import { getWorkspaceFile, saveWorkspaceFile, removeWorkspaceFile } from "./workspace-files";

type Chat = {
  id: string; title: string; text: string; root?: string; runId?: string;
  pendingKey?: string; sent?: string; sentRunId?: string; imageName?: string;
};
type Workspace = { active: string; chats: Chat[] };
type Conversation = { id: string; conversation_id: string; message: string; state: string };
const fresh = (): Chat => ({ id: crypto.randomUUID(), title: "新对话", text: "" });

export function useStudentChat(owner: string | undefined, run: AIRun | null, conversations?: Conversation[]) {
  const memory = useRef(new Map<string, Workspace>());
  const imageVersions = useRef(new Map<string, number>());
  const [, refresh] = useState(0);
  const [error, setError] = useState("");
  const [image, setImage] = useState<{ name: string; url: string } | null>(null);
  const current = useRef({ owner, scope: "" });
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  function workspace(): Workspace {
    if (!owner) return { active: "", chats: [] };
    let value = memory.current.get(owner);
    if (!value) {
      const saved = readWorkspaceDraft<Workspace>(owner, "student-chat");
      const valid = saved?.chats?.filter(c => typeof c.id === "string" && typeof c.text === "string" && typeof c.title === "string");
      const chats = valid?.length ? valid : [fresh()];
      value = { active: chats.some(c => c.id === saved?.active) ? saved!.active : chats[0].id, chats };
      memory.current.set(owner, value);
    }
    return value;
  }
  const value = workspace();
  const chat = value.chats.find(c => c.id === value.active);
  const scope = chat?.id || "";
  current.current = { owner, scope };
  useEffect(() => () => { if (owner) memory.current.delete(owner); }, [owner]);
  function persist() {
    if (!owner) return;
    try { writeWorkspaceDraft(owner, "student-chat", value); setError(""); }
    catch { setError("草稿暂未保存到本机，请保留当前页面。"); }
    refresh(n => n + 1);
  }
  function select(root: string, title: string, runId?: string) {
    let target = value.chats.find(c => c.root === root || c.id === root);
    if (!target) { target = { ...fresh(), root, title, runId }; value.chats.unshift(target); }
    if (runId) target.runId = runId;
    value.active = target.id;
    persist();
  }
  useEffect(() => {
    if (!owner || !run || run.kind !== "chat") return;
    const root = run.conversation_id || run.id;
    let target = value.chats.find(c => c.runId === run.id || c.root === root || (run.request_key && c.pendingKey === run.request_key));
    if (!target) {
      target = { ...fresh(), root, title: run.conversation_title || run.message || run.messages?.find(m => m.role === "user")?.content || "化学问答" };
      value.chats.unshift(target);
    }
    target.root = root;
    target.runId = run.id;
    value.active = target.id;
    // Viewing a successful historical run must never clear an unsent follow-up.
    if (run.state === "succeeded" && target.sent !== undefined && (target.sentRunId === run.id || (run.request_key && target.pendingKey === run.request_key))) {
      if (target.text === target.sent) target.text = "";
      delete target.sent;
      delete target.sentRunId;
      delete target.pendingKey;
    }
    persist();
  }, [owner, run?.id, run?.state]);
  useEffect(() => {
    let cancelled = false;
    setImage(null);
    if (owner && scope && chat?.imageName) {
      void getWorkspaceFile(owner, "student-chat-image:" + scope).then(blob => {
        if (!blob || cancelled) return;
        const reader = new FileReader();
        reader.onload = () => { if (!cancelled) setImage({ name: chat.imageName!, url: String(reader.result) }); };
        reader.onerror = () => { if (!cancelled) setError("图片读取失败，请重新选择。"); };
        reader.readAsDataURL(blob);
      }).catch(() => { if (!cancelled) setError("图片读取失败，请重新选择。"); });
    }
    return () => { cancelled = true; };
  }, [owner, scope, chat?.imageName]);
  const local = value.chats.filter(c => c.root || c.text || c.imageName || c.pendingKey);
  const rows = local.map(c => {
    const server = conversations?.find(row => row.conversation_id === c.root);
    const unplanned = c.pendingKey && !c.sentRunId;
    return { key: c.id, root: c.root || c.id, title: server?.message || c.title, runId: unplanned ? undefined : c.runId || server?.id, pendingKey: c.pendingKey, state: unplanned ? "unknown" : run && c.runId === run.id ? run.state : server?.state || (c.pendingKey ? "unknown" : "draft") };
  });
  for (const row of conversations || []) if (!local.some(c => c.root === row.conversation_id)) rows.push({ key: row.conversation_id, root: row.conversation_id, title: row.message, runId: row.id, pendingKey: undefined, state: row.state });
  return {
    value: chat?.text || "", error, image, scope, rows,
    set(text: string) { if (chat) { chat.text = text; if (!chat.root) chat.title = text.trim().slice(0, 48) || "新对话"; persist(); } },
    newChat() { const next = fresh(); value.chats.unshift(next); value.active = next.id; persist(); },
    select,
    begin(text: string) {
      if (!chat) return undefined;
      chat.title = chat.root ? chat.title : text.slice(0, 48);
      chat.sent = text;
      delete chat.sentRunId;
      persist();
      return (planned: AIRun) => {
        if (current.current.owner !== owner) return;
        chat.root = planned.conversation_id || chat.root || planned.id;
        chat.runId = planned.id;
        chat.sentRunId = planned.id;
        persist();
      };
    },
    starting(key: string) { if (chat) { chat.pendingKey = key; persist(); } },
    rejected() { if (chat) { delete chat.pendingKey; delete chat.sent; delete chat.sentRunId; persist(); } },
    async attach(file: File) {
      if (!owner || !chat) return;
      const slot = "student-chat-image:" + scope;
      const version = (imageVersions.current.get(scope) || 0) + 1;
      imageVersions.current.set(scope, version);
      chat.imageName = file.name;
      persist();
      try {
        await saveWorkspaceFile(owner, slot, file);
        if (current.current.owner !== owner && !readWorkspaceDraft(owner, "student-chat")) { await removeWorkspaceFile(owner, slot); return; }
        if (imageVersions.current.get(scope) !== version) return;
        if (!mounted.current || current.current.owner !== owner || current.current.scope !== scope) return;
        const reader = new FileReader();
        reader.onload = () => { if (current.current.owner === owner && current.current.scope === scope && imageVersions.current.get(scope) === version) setImage({ name: file.name, url: String(reader.result) }); };
        reader.onerror = () => setError("图片读取失败，请重新选择。");
        reader.readAsDataURL(file);
      } catch { if (current.current.owner === owner) setError("图片暂未保存，请重新选择或保留当前页面。"); }
    },
    removeImage() {
      if (!owner || !chat) return;
      imageVersions.current.set(scope, (imageVersions.current.get(scope) || 0) + 1);
      delete chat.imageName;
      setImage(null);
      persist();
      void removeWorkspaceFile(owner, "student-chat-image:" + scope).catch(() => setError("图片清理未完成，请重新尝试。"));
    },
  };
}
