import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { clearWorkspaceFiles } from "./workspace-files";
import { api, ApiError, type Identity } from "./api";
type Auth = {
  user: Identity | null;
  loading: boolean;
  error: string;
  refresh: (preserveOnFailure?: boolean) => Promise<Identity | null>;
  accept: (u: Identity) => void;
  clear: () => void;
};
function clearLearningLocalData() {
  try {
    for (const key of Object.keys(sessionStorage))
      if (
        key.startsWith("chemai:learning:") ||
        key.startsWith("chemai:materials:") ||
        key.startsWith("chemai:knowledge:") ||
        key.startsWith("chemai:generation:") ||
        key.startsWith("chemai:assistance:") ||
        key.startsWith("chemai:demo:") ||
        key.startsWith("chemai:parent-family:") ||
        key.startsWith("chemai:parent-chat:") ||
        key.startsWith("chemai:parent-report:") ||
        key.startsWith("chemai:parent-messages:") ||
        key.startsWith("chemai:plan:") ||
        key.startsWith("chemai:diagnosis:") ||
        key.startsWith("chemai:class-overview:") ||
        key.startsWith("chemai:student-management:") ||
        key.startsWith("chemai:student-plan:") ||
        key.startsWith("chemai:targeted-exercise:") ||
        key.startsWith("chemai:workspace:") ||
        key.startsWith("chemai:wrong-tags:")
      )
        sessionStorage.removeItem(key);
  } catch {
    /* Do not block logout if browser storage is unavailable. */
  }
}
const Context = createContext<Auth | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Identity | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const generation = useRef(0);
  const currentOwner = useRef<string | null>(null);
  currentOwner.current = user?.id || currentOwner.current;
  const clear = useCallback(() => {
    clearLearningLocalData();
    if (currentOwner.current) void clearWorkspaceFiles(currentOwner.current).catch(() => {});
    currentOwner.current = null;
    generation.current++;
    setUser(null);
    setLoading(false);
    setError("");
  }, []);
  const accept = useCallback((u: Identity) => {
    generation.current++;
    setUser(u);
    setLoading(false);
    setError("");
  }, []);
  const refresh = useCallback(async (preserveOnFailure = false) => {
    const mine = ++generation.current;
    try {
      const u = await api<Identity>("/auth/me");
      if (mine === generation.current) {
        setUser(u);
        setError("");
        setLoading(false);
      }
      return u;
    } catch (e) {
      if (mine === generation.current) {
        if (e instanceof ApiError && e.status === 401) { clearLearningLocalData(); if (currentOwner.current) void clearWorkspaceFiles(currentOwner.current).catch(() => {}); currentOwner.current = null; }
        if (!preserveOnFailure || (e instanceof ApiError && e.status === 401))
          setUser(null);
        setLoading(false);
        setError(
          preserveOnFailure
            ? ""
            : e instanceof ApiError && e.status === 401
              ? ""
              : e instanceof Error
                ? e.message
                : "无法确认登录状态",
        );
      }
      return null;
    }
  }, []);
  useEffect(() => {
    void refresh();
    const check = () => void refresh();
    window.addEventListener("focus", check);
    window.addEventListener("chemai:expired", clear);
    return () => {
      generation.current++;
      window.removeEventListener("focus", check);
      window.removeEventListener("chemai:expired", clear);
    };
  }, [refresh, clear]);
  return (
    <Context.Provider value={{ user, loading, error, refresh, accept, clear }}>
      {children}
    </Context.Provider>
  );
}
export function useAuth() {
  const value = useContext(Context);
  if (!value) throw new Error("AuthProvider required");
  return value;
}
