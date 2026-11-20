export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields: Record<string, string> = {},
    public retryAfter = 0,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(12000);
  let response: Response;
  try {
    response = await fetch("/api" + path, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError(
      0,
      "NETWORK_UNKNOWN",
      "请求未确认，请检查网络后重试；操作可能已在服务端完成。",
    );
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (
      response.status === 401 &&
      !path.startsWith("/auth/login") &&
      !path.startsWith("/auth/parent/")
    )
      window.dispatchEvent(new Event("chemai:expired"));
    throw new ApiError(
      response.status,
      data?.code ?? "REQUEST_FAILED",
      data?.message ?? "请求失败，请重试",
      data?.field_errors ?? {},
      data?.retry_after ?? 0,
    );
  }
  if (data === null)
    throw new ApiError(0, "INVALID_RESPONSE", "返回内容无法确认，请重试");
  return data as T;
}
export type Role = "teacher" | "student" | "parent";
export type Identity = {
  id: string;
  role: Role;
  display_name: string;
  onboarding_completed?: boolean;
};
export type Person = {
  id: string;
  display_name: string;
  student_number?: string;
};
export const roleNames: Record<Role, string> = {
  teacher: "教师端",
  student: "学生端",
  parent: "家长端",
};
export const describe = (e: unknown) => {
  if (e instanceof ApiError && e.code === "LOCAL_ACCOUNT_ONLY")
    return "未找到该手机号对应的账号，请核对后重试。";
  if (e instanceof ApiError && e.code === "CHANNEL_UNAVAILABLE")
    return "验证码服务暂不可用，请稍后重试。";
  return e instanceof Error ? e.message : "请求失败，请重试";
};
