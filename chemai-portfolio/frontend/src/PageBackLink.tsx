import { ArrowLeft } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import type { Role } from "./api";

export function pageParent(role: Role, pathname: string) {
  const [, , page = "home", detail] = pathname.split("/");
  const root = `/${role}`;
  if (page === "home") return null;
  if (role === "student") {
    // Results know their task id only after reading the authorized record.
    if (page === "attempts") return null;
    if (page === "tasks" && detail)
      return { to: root + "/tasks", label: "返回任务列表" };
    if ((page === "wrong" && detail) || page === "variants" || page === "review")
      return { to: root + "/wrong", label: "返回错题本" };
    if (["tasks", "wrong", "settings"].includes(page))
      return null;
    return { to: root + "/settings", label: "返回我的" };
  }
  if (role === "parent") {
    return ["binding", "preferences"].includes(page)
      ? { to: root + "/settings", label: "返回个人设置" }
      : null;
  }
  const lists: Record<string, string> = {
    papers: "返回草稿列表",
    publications: "返回已发布列表",
    materials: "返回资料列表",
  };
  if (detail && lists[page])
    return { to: `${root}/${page}`, label: lists[page]! };
  if (page === "grading" && detail === "upload" && pathname.split("/")[4])
    return { to: root + "/grading/upload", label: "返回答题卡列表" };
  if (page === "grading" && detail && !["upload", "pending", "online"].includes(detail))
    return { to: root + "/grading/online", label: "返回判卷列表" };
  return null;
}

export function PageBackLink({ role }: { role: Role }) {
  const { pathname, search, state } = useLocation();
  const wrongMatch = role === "student" ? pathname.match(/^\/student\/(?:wrong|variants)\/([^/]+)$/) : null;
  let wrongId = wrongMatch?.[1] || "";
  try { wrongId = decodeURIComponent(wrongId); } catch { /* Invalid bookmarks still get a safe local parent. */ }
  const wrongParent = wrongMatch ? { to: `/student/wrong?tab=${new URLSearchParams(search).get("tab") === "archived" ? "archived" : "active"}&open=${encodeURIComponent(wrongId)}`, label: "返回错题本" } : null;
  const fromProfile = state?.returnTo === `/${role}/settings`;
  const taskParent = role === "student" && /^\/student\/tasks\/[^/]+$/.test(pathname) && state?.taskListTab === "completed" ? { to: "/student/tasks?tab=completed", label: "返回任务列表" } : null;
  const gradingParent = role === "teacher" && /^\/teacher\/grading\/[^/]+$/.test(pathname) && ["/teacher/grading/upload", "/teacher/grading/pending", "/teacher/grading/online"].includes(state?.gradingReturnTo)
    ? { to: state.gradingReturnTo as string, label: state.gradingReturnTo === "/teacher/grading/upload" ? "返回纸质答卷" : state.gradingReturnTo === "/teacher/grading/pending" ? "返回待确认队列" : "返回判卷列表" } : null;
  let planParent: { to: string; label: string } | null = null;
  if (role === "teacher" && pathname === "/teacher/plan") {
    const source: string = typeof state?.returnTo === "string" ? state.returnTo : "";
    const match = source.match(/^\/teacher\/(students|overview|diagnosis)(\?[^#]*)?$/);
    if (match) {
      const labels: Record<string, string> = { students: "返回学生管理", overview: "返回班级学情", diagnosis: "返回诊断分析" };
      planParent = { to: source, label: labels[match[1]!]! };
    } else {
      const current = new URLSearchParams(search), context = new URLSearchParams();
      for (const field of ["student", "class"]) if (current.get(field)) context.set(field, current.get(field)!);
      planParent = { to: "/teacher/students" + (context.size ? "?" + context.toString() : ""), label: "返回学生管理" };
    }
  }
  const parent = wrongParent || gradingParent || planParent || taskParent || (fromProfile && pathname !== `/${role}/settings`
    ? { to: `/${role}/settings`, label: role === "student" ? "返回我的" : "返回个人设置" }
    : pageParent(role, pathname));
  return parent ? (
    <nav className="page-return" aria-label="页面返回">
      <Link to={parent.to}>
        <ArrowLeft size={17} aria-hidden="true" />
        {parent.label}
      </Link>
    </nav>
  ) : null;
}
