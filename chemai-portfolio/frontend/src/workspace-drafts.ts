export function readWorkspaceDraft<T>(owner: string, slot: string): T | null {
  try { return JSON.parse(sessionStorage.getItem(`chemai:workspace:${owner}:${slot}`) || "null") as T | null; } catch { return null; }
}
export function writeWorkspaceDraft(owner: string, slot: string, value: unknown) {
  sessionStorage.setItem(`chemai:workspace:${owner}:${slot}`, JSON.stringify(value));
}
export function clearWorkspaceDraft(owner: string, slot: string) { sessionStorage.removeItem(`chemai:workspace:${owner}:${slot}`); }
