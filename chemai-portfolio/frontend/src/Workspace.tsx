import { useEffect, useState } from "react";
import {
  Link,
  NavLink,
  Navigate,
  Outlet,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import { api, describe } from "./api";
import { useAuth } from "./auth";
import { GradingScopeProvider, GradingSetup } from "./GradingScope";
import "./teacher-alignment.css";
import { materialState, materialReason, type MaterialSummary } from "./material-status";

export function GradingCenter() {
  const { user } = useAuth();
  return <GradingScopeProvider key={user?.id}><GradingLayout/></GradingScopeProvider>;
}
function GradingLayout() {
  const { pathname } = useLocation();
  const listPage = ["/teacher/grading/pending", "/teacher/grading/online"].includes(pathname);
  return (
    <div className="grading-center">
      <header className="workspace-heading">
        <div>
          <p className="eyebrow">ASSESSMENT CENTER</p>
          <h1>判卷中心</h1>
          <p>上传答题卡、核对原图与评分依据，或处理线上交卷。</p>
        </div>
        <Link className="button" to="/teacher/publications">
          查看已发布任务
        </Link>
      </header>
      <nav className="workspace-tabs" aria-label="判卷分区">
        <NavLink to="/teacher/grading/upload">答题卡上传与识别</NavLink>
        <NavLink to="/teacher/grading/pending">待确认队列</NavLink>
        <NavLink to="/teacher/grading/online">线上提交与改判</NavLink>
      </nav>
      <div hidden={listPage}><GradingSetup /></div>
      <Outlet />
    </div>
  );
}

export function QuestionWorkspace() {
  const { pathname } = useLocation();
  if (!pathname.startsWith("/teacher/")) return null;
  const page = pathname.split("/")[2];
  const authoring = ["generate", "materials", "knowledge"].includes(page || "") || pathname === "/teacher/questions/new";
  const exam = ["papers", "publications"].includes(page || "");
  const main = authoring ? "authoring" : page === "past-questions" ? "history" : exam ? "exams" : "bank";
  return <div className="question-navigation">
    <nav className="workspace-tabs question-workspace-tabs" aria-label="出题工作台分区">{[["authoring", "generate", "出题工作台"], ["bank", "questions", "题库管理"], ["history", "past-questions", "历史真题库"], ["exams", "papers", "考试列表"]].map(([key, target, name]) => <Link aria-current={main === key ? "page" : undefined} className={main === key ? "active" : ""} key={key} to={`/teacher/${target}`}>{name}</Link>)}</nav>
    {authoring && <nav className="workspace-tabs question-mode-tabs" aria-label="出题模式">{[["generate", "AI出题"], ["questions/new", "手动录入"], ["materials", "OCR导入"], ["knowledge", "课程检索"]].map(([target, name]) => <Link key={target} className={pathname === `/teacher/${target}` || (target === "materials" && page === "materials") ? "active" : ""} to={`/teacher/${target}`}>{name}</Link>)}</nav>}
    {exam && <nav className="workspace-tabs" aria-label="考试列表分区"><NavLink to="/teacher/papers">组卷草稿</NavLink><NavLink to="/teacher/publications">已发布考试与练习</NavLink></nav>}
  </div>;
}

export function LegacyExamples() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const role = pathname.split("/")[1];
  const view = params.get("view");
  if (view === "sources") return <LegacyRedirect to={`/${role}/settings`} />;
  if (view === "inbox" && role !== "parent")
    return <LegacyRedirect to={`/${role}/home`} />;
  const target =
    (
      {
        dashboard: "overview",
        reports: "report",
        inbox: "messages",
        plans: "plan",
        binding: "binding",
        settings: "preferences",
      } as Record<string, string>
    )[view || ""] || (role === "teacher" ? "overview" : "report");
  return <LegacyRedirect to={`/${role}/${target}`} />;
}

function LegacyRedirect({ to }: { to: string }) {
  return <Navigate to={to} replace />;
}

export function PaperQueue() {
  const { user } = useAuth();
  const [items, setItems] = useState<MaterialSummary[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setItems([]);
    void api<{ items: typeof items }>(
      "/teacher/materials",
      undefined,
      controller.signal,
    )
      .then((x) => {
        if (!controller.signal.aborted)
          setItems(
            x.items.filter(
              (f) => f.purpose === "answer_sheet" && !f.paper_attempt_id,
            ),
          );
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(describe(e));
      });
    return () => controller.abort();
  }, [user?.id]);
  return (
    <section className="panel">
      <h2>待校正与匹配的答题卡</h2>
      {error && <p role="alert">{error}</p>}
      {items.map((x) => (
        <Link
          className="paper-answer"
          key={x.id}
          to={`/teacher/grading/upload/${x.id}`}
        >
          <b>{x.name} · {materialState(x.state)}</b>
          {materialReason(x) && <p>{materialReason(x)}</p>}继续核对 →
        </Link>
      ))}
      {!items.length && !error && (
        <p>暂无待核对答题卡，可在上传分区选择文件。</p>
      )}
    </section>
  );
}
