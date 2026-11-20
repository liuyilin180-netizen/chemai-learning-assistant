import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "./auth";
import type { Role } from "./api";
import { LocalReport, StructuredPlan, TeacherInsights, TeacherStudentPlan } from "./LocalInsights";
import "./examples.css";
import { ClassOverview } from "./ClassOverview";
import { childName } from "./presentation";
import { useParentFamily } from "./ParentFamily";
import { ParentFamilyGate } from "./ParentOverview";
import { ParentMessages } from "./ParentMessages";
import { useParentMessages } from "./ParentMessageState";
import { parentMessageIds } from "./parent-message-data";
import { StudentBindingCode, StudentLogout } from "./StudentAccountSettings";

type Demo = {
  read: string[];
  period: number;
  group: string;
  plan: string;
  confirmed: boolean;
  child: string | null;
  children: string[];
  reminders: boolean;
};
const initial = (): Demo => ({
  read: ["notice"],
  period: 0,
  group: "a",
  plan: "周一：复习氧化还原的电子转移。\n周三：完成2道物质的量练习。\n周五：回顾本周错题。",
  confirmed: false,
  child: null,
  children: [],
  reminders: true,
});
const views = {
  reports: "学习报告",
  dashboard: "班级学情",
  diagnosis: "诊断分析",
  inbox: "收件箱",
  plans: "学习计划",
  binding: "亲子绑定",
  settings: "个人设置",
  support: "家长AI助手",
};
type View = keyof typeof views;

function restore(key: string): Demo {
  const base = initial();
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "null");
    if (saved === null) return base;
    if (typeof saved !== "object" || Array.isArray(saved) || (saved.read !== undefined && !Array.isArray(saved.read)) || (saved.children !== undefined && !Array.isArray(saved.children))) throw new Error("Saved information is unreadable");
    return {
      read: Array.isArray(saved.read)
        ? saved.read.filter((x: unknown) => typeof x === "string" && parentMessageIds.has(x))
        : base.read,
      period: saved.period === 1 ? 1 : 0,
      group: saved.group === "b" ? "b" : "a",
      plan:
        typeof saved.plan === "string" ? saved.plan.slice(0, 2000) : base.plan,
      confirmed: saved.confirmed === true,
      child: ["小禾", "小青"].includes(saved.child) && (!Array.isArray(saved.children) || saved.children.includes(saved.child)) ? saved.child : null,
      children: Array.isArray(saved.children) ? saved.children.filter((c: string) => ["小禾", "小青"].includes(c)) : ["小禾", "小青"].includes(saved.child) ? [saved.child] : [],
      reminders: saved.reminders !== false,
    };
  } catch {
    throw new Error("信息暂时无法读取，原记录仍保留。");
  }
}

function restoreView(key: string) {
  try { return { data: restore(key), error: "" }; } catch { return { data: initial(), error: "信息暂时无法读取，原记录仍保留。" }; }
}

export function ExamplePages({ view }: { view?: View }) {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  if (user && params.get("view") === "sources") return <Navigate to={`/${user.role}/settings`} replace />;
  if (user && (view || params.get("view")) === "inbox" && user.role !== "parent")
    return <Navigate to={`/${user.role}/home`} replace />;
  if (user?.role === "parent" && (view || params.get("view")) === "inbox") return <ParentMessages onOpenReport={() => view ? navigate("/parent/report") : setParams({ view: "reports" })}/>;
  return user ? (
    <Examples
      key={user.id + (view || "")}
      id={user.id}
      role={user.role}
      fixedView={view}
    />
  ) : null;
}

function Examples({
  id,
  role,
  fixedView,
}: {
  id: string;
  role: Role;
  fixedView?: View;
}) {
  const navigate = useNavigate();
  const family = useParentFamily();
  const location = useLocation();
  const storage = `chemai:demo:${id}`;
  const [restored] = useState(() => restoreView(storage));
  const [data, setData] = useState(restored.data);
  const [readable, setReadable] = useState(!restored.error);
  const [storageError, setStorageError] = useState(restored.error);
  const [saveRevision, setSaveRevision] = useState(0);
  const lastSaved = useRef(restored.data);
  const messageState = useParentMessages();
  const [params, setParams] = useSearchParams();
  const allowed: View[] =
    role === "teacher"
      ? ["dashboard", "diagnosis", "reports", "plans", "settings"]
      : role === "student"
        ? ["reports", "plans", "binding", "settings"]
        : ["reports", "inbox", "binding", "settings", "support"];
  const requested = fixedView || (params.get("view") as View);
  const view = allowed.includes(requested) ? requested : allowed[0]!;
  const [message, setMessage] = useState("");
  const [modal, setModal] = useState<"plan" | "bind" | "unbind" | null>(null);
  const [code, setCode] = useState(""),
    [password, setPassword] = useState("");
  const [oldPassword, setOldPassword] = useState(""),
    [confirmPassword, setConfirmPassword] = useState("");
  const [pendingChild, setPendingChild] = useState("小禾");
  useEffect(() => {
    if (!readable || data === lastSaved.current) return;
    try {
      const latest = restore(storage), next = { ...latest };
      for (const field of Object.keys(data) as (keyof Demo)[]) {
        if (JSON.stringify(data[field]) !== JSON.stringify(lastSaved.current[field])) Object.assign(next, { [field]: data[field] });
      }
      sessionStorage.setItem(storage, JSON.stringify(next));
      lastSaved.current = next; setData(next); setStorageError("");
      window.dispatchEvent(new Event("chemai:demo-change"));
    } catch { setStorageError("信息未能保存，修改仍保留，请重试保存。"); }
  }, [data, storage, readable, saveRevision]);
  useEffect(() => {
    const sync = () => {
      try {
        const next = restore(storage);
        if (data === lastSaved.current) { lastSaved.current = next; setData(next); }
        setReadable(true);
      } catch { setReadable(false); setStorageError("信息暂时无法读取，原记录仍保留。"); }
    };
    window.addEventListener("chemai:demo-change", sync);
    return () => window.removeEventListener("chemai:demo-change", sync);
  }, [storage, data]);
  const retryRead = () => {
    try { const next = restore(storage); lastSaved.current = next; setData(next); setReadable(true); setStorageError(""); family?.retry(); }
    catch { setStorageError("信息暂时无法读取，原记录仍保留。"); }
  };
  const changeView = (next: View) => {
    if (fixedView)
      navigate(
        `/${role}/${{ reports: "report", dashboard: "overview", diagnosis: "diagnosis", inbox: "messages", plans: "plan", binding: "binding", settings: "preferences", support: "support" }[next]}`,
        { state: location.state },
      );
    else setParams({ view: next });
    setMessage("");
    setModal(null);
  };
  const unread = messageState?.unread;
  if (!readable) return <main className="examples-main"><section className="panel"><p role="alert">{storageError}</p><button onClick={retryRead}>重新读取信息</button></section></main>;
  if (role === "parent" && view === "support") return <Navigate to="/parent/home" replace />;
  if (role === "parent" && family && ["reports", "inbox"].includes(view) && family.phase !== "ready") return <main className="examples-main"><ParentFamilyGate /></main>;
  return (
    <main
      className={`examples-main ${view === "support" ? "support-page" : ""} ${view === "inbox" ? "inbox-page" : ""} ${view === "reports" ? "report-page" : ""}`}
    >
      <div className="example-heading">
        <h1>{views[view]}</h1>
      </div>
      {!fixedView && (
        <nav className="example-tabs" aria-label="功能导航">
          {allowed.map((v) => (
            <button
              key={v}
              aria-pressed={view === v}
              onClick={() => changeView(v)}
            >
              {views[v]}
              {v === "inbox" && unread !== null && unread !== undefined ? `（${unread}未读）` : ""}
            </button>
          ))}
        </nav>
      )}
      {message && <p role="status">{message}</p>}
      {storageError && <section><p role="alert">{storageError}</p><button onClick={() => setSaveRevision(n => n + 1)}>重试保存信息</button></section>}

      {view === "reports" && <LocalReport role={role} child={role === "parent" && family ? family.child?.localId || null : data.child} parentChildName={family?.child?.name} period={data.period} onPeriod={period => setData(d => ({ ...d, period }))}/>}
      {view === "dashboard" && role === "teacher" && <ClassOverview/>}
      {view === "diagnosis" && role === "teacher" && <TeacherInsights diagnosis/>}

      {view === "plans" && (role === "teacher" && params.get("student") ? <TeacherStudentPlan owner={id} student={params.get("student")!}/> : <StructuredPlan id={id} role={role} seed={data.plan}/>)}

      {view === "binding" && role === "student" && <StudentBindingCode key={id}/>}
      {view === "binding" && role !== "student" && <section className="panel"><h2>孩子管理</h2>
        {<>
          {family ? <>
            {family.phase !== "ready" ? <ParentFamilyGate /> : family.child ? <><p>当前孩子：{family.child.name}</p><label>切换孩子<select aria-label="切换孩子" value={family.child.id} onChange={e => family.select(e.target.value)}>{family.children.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>{family.child.localId && <button onClick={() => setModal("unbind")}>解除绑定</button>}<h3>绑定新孩子</h3></> : <p>还没有绑定孩子，请输入孩子提供的绑定码。</p>}
          </> : data.child ? <><p>当前孩子：{childName(data.child)}</p><label>切换孩子<select aria-label="切换孩子" value={data.child} onChange={e => setData(d => ({ ...d, child: e.target.value }))}>{data.children.map(c => <option key={c} value={c}>{childName(c)}</option>)}</select></label><button onClick={() => setModal("unbind")}>解除绑定</button><h3>绑定新孩子</h3></> : <p>还没有绑定孩子，请输入孩子提供的绑定码。</p>}
          <label>绑定码<input aria-label="输入绑定码" value={code} onChange={e => setCode(e.target.value)} placeholder="请输入6位绑定码"/></label>
          <button onClick={() => { if (!["728190", "384625", "CHEM2026"].includes(code.trim().toUpperCase())) setMessage("绑定码不正确，请核对后重试。"); else { setMessage(""); setPendingChild(code.trim() === "384625" ? "小青" : "小禾"); setModal("bind"); } }}>核对孩子信息</button>
        </>}
      </section>}

      {view === "settings" && (
        <section className="panel">
          <h2>偏好设置</h2>
          <label className="example-check">
            <input
              type="checkbox"
              checked={data.reminders}
              onChange={(e) =>
                setData((d) => ({ ...d, reminders: e.target.checked }))
              }
            />
            学习提醒
          </label>
          {role !== "parent" && (
            <>
              <h3>修改密码</h3>
              <label>
                当前密码
                <input
                  aria-label="当前密码"
                  type="password"
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  placeholder="请输入当前密码"
                />
              </label>
              <label>
                新密码
                <input
                  aria-label="新密码"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="至少6位，与当前密码不同"
                />
              </label>
              <label>
                确认新密码
                <input
                  aria-label="确认新密码"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="再次输入新密码"
                />
              </label>
              <button
                onClick={() =>
                  setMessage(
                    !oldPassword
                      ? "请填写当前密码。"
                      : password.length < 6
                        ? "新密码至少6位。"
                        : password === oldPassword
                          ? "新密码不能与当前密码相同。"
                          : password !== confirmPassword
                            ? "两次输入的新密码不一致。"
                            : "密码格式校验通过。",
                  )
                }
              >
                保存密码设置
              </button>
            </>
          )}
        </section>
      )}

      {view === "settings" && role === "student" && <><StudentBindingCode key={id}/><StudentLogout/></>}

      {modal && (
        <div className="example-modal-backdrop">
          <section
            className="panel example-modal"
            role="dialog"
            aria-modal="true"
            aria-label={
              modal === "plan"
                ? "确认学习计划"
                : modal === "unbind"
                  ? "确认解除绑定"
                  : "确认绑定"
            }
          >
            <h2>
              {modal === "plan"
                ? "确认学习计划"
                : modal === "unbind"
                  ? "确认解除绑定"
                  : "确认绑定"}
            </h2>
            <p className="example-pre">
              {modal === "plan"
                ? data.plan
                : modal === "unbind"
                  ? `确认解除与${childName(data.child)}的绑定？`
                  : `请确认孩子信息：${childName(pendingChild)} · 高三(1)班。`}
            </p>
            <button
              onClick={() => {
                if (family && (modal === "bind" || modal === "unbind")) {
                  const saved = modal === "bind" ? family.bindLocal(pendingChild) : family.unbindLocal();
                  if (!saved) { setMessage("关联信息未能保存，请重试。"); return; }
                  if (modal === "unbind") setMessage("绑定已解除。");
                  setModal(null);
                  return;
                }
                setData((d) =>
                  modal === "plan"
                    ? { ...d, confirmed: true }
                    : modal === "unbind" ? { ...d, children: d.children.filter(c => c !== d.child), child: d.children.find(c => c !== d.child) || null } : { ...d, child: pendingChild, children: [...new Set([...d.children, pendingChild])] },
                );
                if (modal === "unbind")
                  setMessage("绑定已解除。");
                setModal(null);
              }}
            >
              {" "}
              {modal === "plan"
                ? "确认学习计划"
                : modal === "unbind"
                  ? "确认解除绑定"
                  : "确认绑定"}
            </button>
            <button onClick={() => setModal(null)}>返回修改</button>
          </section>
        </div>
      )}
    </main>
  );
}

