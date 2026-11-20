import { useEffect, useState } from "react";
import { api, ApiError, describe } from "./api";
export function useRosterData<T>(path: string, version = 0) {
  const [state, setState] = useState<{
    path: string;
    data: T | null;
    error: string;
    loading: boolean;
    status: number;
  }>({ path, data: null, error: "", loading: true, status: 0 });
  useEffect(() => {
    const abort = new AbortController();
    setState({ path, data: null, error: "", loading: true, status: 0 });
    void api<T>(path, undefined, abort.signal)
      .then((data) => {
        if (!abort.signal.aborted)
          setState({ path, data, error: "", loading: false, status: 200 });
      })
      .catch((e) => {
        if (!abort.signal.aborted)
          setState({
            path,
            data: null,
            error: describe(e),
            loading: false,
            status: e instanceof ApiError ? e.status : 0,
          });
      });
    return () => abort.abort();
  }, [path, version]);
  return state.path === path
    ? state
    : { path, data: null, error: "", loading: true, status: 0 };
}
