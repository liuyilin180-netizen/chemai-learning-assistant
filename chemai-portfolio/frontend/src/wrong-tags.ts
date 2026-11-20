import { useEffect, useState } from "react";
import { useAuth } from "./auth";
export const knowledgeTags = ["待标注", "氧化还原", "物质的量", "原子结构", "化学平衡", "反应条件"];
export const causeTags = ["待核对", "概念", "审题", "表达"];
type Tag = { knowledge: string; cause: string };
export function useWrongTags() {
  const { user } = useAuth();
  const key = `chemai:wrong-tags:${user?.id}`;
  const [tags, setTags] = useState<Record<string, Tag>>({});
  const [error, setError] = useState("");
  useEffect(() => { const sync = () => { try { const raw = JSON.parse(sessionStorage.getItem(key) || "{}"); setTags(Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, Tag] => { const v = entry[1] as Tag; return !!v && knowledgeTags.includes(v.knowledge) && causeTags.includes(v.cause); }))); } catch { setTags({}); } }; sync(); window.addEventListener("chemai:wrong-tags", sync); return () => window.removeEventListener("chemai:wrong-tags", sync); }, [key]);
  const persist = (next: Record<string, Tag>) => {
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
      setError("");
      window.dispatchEvent(new Event("chemai:wrong-tags"));
    } catch {
      setError("分类标签尚未保存，当前输入已保留，请重试保存。");
    }
  };
  const save = (id: string, value: Tag) => {
    const next = { ...tags, [id]: value };
    setTags(next);
    persist(next);
  };
  return [tags, save, { error, retry: () => persist(tags) }] as const;
}
