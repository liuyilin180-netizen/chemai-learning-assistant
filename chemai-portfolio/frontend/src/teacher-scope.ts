import { useEffect, useState } from "react";
import { api, ApiError, describe } from "./api";
import type { RosterStudent } from "./roster-types";

export function useClassRoster(group: string, version = 0, all = false) {
  const scope = all ? "authorized-all" : group;
  const [state, setState] = useState<{ group: string; data: { items: RosterStudent[] } | null; loading: boolean; error: string; status?: number }>({ group: scope, data: null, loading: true, error: "" });
  useEffect(() => {
    const abort = new AbortController();
    setState({ group: scope, data: null, loading: true, error: "" });
    if (!group && !all) { setState({ group: scope, data: { items: [] }, loading: false, error: "" }); return () => abort.abort(); }
    void (async () => {
      const items: RosterStudent[] = [];
      for (let page = 1; ; page++) {
        const result = await api<{ items: RosterStudent[]; total?: number }>(`/teacher/roster?page_size=50&page=${page}${group ? `&class_id=${encodeURIComponent(group)}` : ""}`, undefined, abort.signal);
        items.push(...result.items);
        if (!result.items.length || items.length >= (result.total ?? items.length)) break;
      }
      if (!abort.signal.aborted) setState({ group: scope, data: { items }, loading: false, error: "" });
    })().catch(e => { if (!abort.signal.aborted) setState({ group: scope, data: null, loading: false, error: describe(e), status: e instanceof ApiError ? e.status : 0 }); });
    return () => abort.abort();
  }, [group, version, all]);
  return state.group === scope ? state : { group: scope, data: null, loading: true, error: "" };
}
