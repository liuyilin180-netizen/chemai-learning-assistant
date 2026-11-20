import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import { StudentBindingCode, StudentLogout } from "./StudentAccountSettings";
let owner = "student-one", rejectLogout = false;
const copy = vi.fn();
function Settings() { const { user } = useAuth(); return user ? <><StudentBindingCode key={user.id}/><StudentLogout/></> : null; }
function show() { return render(<StrictMode><MemoryRouter><AuthProvider><Routes><Route path="/" element={<Settings/>}/><Route path="/student/login" element={<h1>返回学生登录</h1>}/></Routes></AuthProvider></MemoryRouter></StrictMode>); }
beforeEach(() => {
  sessionStorage.clear(); owner = "student-one"; rejectLogout = false; copy.mockReset();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.setAttribute("open", ""); } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.removeAttribute("open"); } });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/auth/me") ? new Response(JSON.stringify({ id: owner, role: "student", display_name: "林同学" })) : rejectLogout ? new Response(JSON.stringify({ message: "退出请求未确认" }), { status: 503 }) : new Response(null, { status: 204 })));
});
afterEach(() => { cleanup(); Reflect.deleteProperty(navigator, "clipboard"); vi.unstubAllGlobals(); });
it("绑定码按身份保留，刷新式重挂载可读，其他身份不继承", async () => {
  const first = show(); await waitFor(() => expect(fetch).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "生成绑定码" })); await screen.findByLabelText("当前绑定码");
  first.unmount(); const second = show(); await screen.findByRole("button", { name: "查看绑定码" });
  expect(screen.getByLabelText("当前绑定码")).toHaveTextContent("728190");
  second.unmount(); owner = "student-two"; show(); await waitFor(() => expect(screen.getByRole("button", { name: "生成绑定码" })).toBeEnabled());
  expect(screen.queryByLabelText("当前绑定码")).not.toBeInTheDocument();
});
it("只有实际复制成功才提示成功，失败保留手动复制入口", async () => {
  show(); await waitFor(() => expect(fetch).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "生成绑定码" })); await screen.findByLabelText("当前绑定码");
  copy.mockRejectedValueOnce(new Error("denied")); fireEvent.click(screen.getByRole("button", { name: "复制绑定码" }));
  expect(await screen.findByLabelText("可手动复制的绑定码")).toHaveValue("728190");
  expect(screen.queryByText("绑定码已复制。")).not.toBeInTheDocument(); fireEvent.click(screen.getByRole("button", { name: "关闭弹窗" }));
  copy.mockResolvedValueOnce(undefined); fireEvent.click(screen.getByRole("button", { name: "复制绑定码" }));
  await screen.findByText("绑定码已复制。"); expect(copy).toHaveBeenCalledWith("728190");
  expect(vi.mocked(fetch).mock.calls.every(([url]) => String(url).endsWith("/auth/me"))).toBe(true);
});
it("设置内退出失败保留输入和本机码，确认成功后清理并返回登录", async () => {
  show(); await waitFor(() => expect(fetch).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "生成绑定码" })); await screen.findByLabelText("当前绑定码");
  rejectLogout = true; fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  await screen.findByRole("alert"); expect(screen.getByLabelText("当前绑定码")).toHaveTextContent("728190");
  rejectLogout = false; fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  await screen.findByRole("heading", { name: "返回学生登录" });
  expect(sessionStorage.getItem("chemai:workspace:student-one:parent-code")).toBeNull();
});
