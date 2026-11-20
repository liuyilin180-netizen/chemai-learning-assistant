import {
  useEffect,
  useRef,
  useState,
  lazy,
  Suspense,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  BrowserRouter,
  Link,
  NavLink,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  NotebookPen,
  BookX,
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  FlaskConical,
  House,
  Lightbulb,
  LoaderCircle,
  LockKeyhole,
  MessageCircle,
  Menu,
  X,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserRound,
  Users,
} from "lucide-react";
import {
  api,
  ApiError,
  describe,
  roleNames,
  type Identity,
  type Person,
  type Role,
} from "./api";
import { AuthProvider, useAuth } from "./auth";
import "./styles.css";
import "./alignment.css";
import "./prototype-polish.css";
import "./page-layout.css";
import "./local-insights.css";
import { StudentProfile } from "./StudentProfile";
import { BatchAnswerUpload } from "./BatchAnswerUpload";
import { HistoricalQuestions } from "./HistoricalQuestions";
import { PageBackLink } from "./PageBackLink";
import { personName } from "./presentation";
import { GradingCenter, QuestionWorkspace, LegacyExamples } from "./Workspace";
import { ParentFamilyBar } from "./ParentFamilyBar";
import { ParentOverview } from "./ParentOverview";
import { ParentFamilyProvider } from "./ParentFamily";
import { ParentAssistant } from "./ParentAssistant";
import { ParentMessagesProvider, useParentMessages } from "./ParentMessageState";
import { TeacherRoster } from "./Roster";
const AIChat = lazy(() =>
  import("./Assistance").then((m) => ({ default: m.AIChat })),
);
const ExamplePages = lazy(() =>
  import("./ExamplePages").then((m) => ({ default: m.ExamplePages })),
);
const TeachingContent = lazy(() =>
  import("./TeachingContent").then((m) => ({ default: m.TeachingContent })),
);
const Materials = lazy(() =>
  import("./Materials").then((m) => ({ default: m.Materials })),
);
const KnowledgeSearch = lazy(() =>
  import("./KnowledgeSearch").then((m) => ({ default: m.KnowledgeSearch })),
);
const GenerationPage = lazy(() =>
  import("./GenerationPage").then((m) => ({ default: m.GenerationPage })),
);
const StudentTasks = lazy(() =>
  import("./TeachingContent").then((m) => ({ default: m.StudentTasks })),
);
const roles: Role[] = ["teacher", "student", "parent"];
const LearningPage = lazy(() =>
  import("./LearningPages").then((m) => ({ default: m.LearningPage })),
);
const home = (u: Identity) =>
  u.role === "student" && !u.onboarding_completed
    ? "/student/onboarding"
    : `/${u.role}/home`;
function Notice({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <div
      className={error ? "notice error" : "notice"}
      role={error ? "alert" : "status"}
    >
      {children}
    </div>
  );
}
function Waiting() {
  return (
    <div className="waiting" role="status">
      <LoaderCircle className="spin" />
      正在核对登录状态…
    </div>
  );
}
function Brand({ role }: { role: Role }) {
  return (
    <div className="brand">
      <div className="brand-icon">
        <FlaskConical size={30} />
      </div>
      <h1>
        ChemAI <span>{roleNames[role]}</span>
      </h1>
      <p>
        {role === "student"
          ? "启发式化学智能助教与个性化学习空间"
          : role === "parent"
            ? "看见成长，也陪伴每一次进步"
            : "让教学判断更有依据"}
      </p>
    </div>
  );
}
function Entry() {
  return (
    <main className="entry">
      <div className="entry-brand">
        <FlaskConical size={40} />
        <h1>ChemAI 智辅化学</h1>
        <p>选择你的学习与教学空间</p>
      </div>
      <div className="entry-roles">
        {roles.map((r, i) => (
          <Link to={`/${r}/login`} key={r}>
            <span className="entry-symbol">{["Fe", "H", "O"][i]}</span>
            <h2>{roleNames[r]}</h2>
            <p>
              {
                [
                  "准备教学，关注每位学生",
                  "独立思考，积累每次进步",
                  "理解学情，陪伴孩子成长",
                ][i]
              }
            </p>
            <span>
              进入
              <ArrowRight size={18} />
            </span>
          </Link>
        ))}
      </div>
    </main>
  );
}
function RolePage() {
  const { role } = useParams();
  return roles.includes(role as Role) ? (
    <div className={`role-page ${role}`}>
      <Outlet />
    </div>
  ) : (
    <Navigate to="/" replace />
  );
}
function Guard() {
  const { user, loading, error, refresh } = useAuth();
  const { role } = useParams();
  const location = useLocation();
  if (loading) return <Waiting />;
  if (error)
    return (
      <div className="state-pad">
        <Notice error>{error}</Notice>
        <button onClick={() => void refresh()}>重新核对</button>
      </div>
    );
  if (!user) return <Navigate to={`/${role}/login`} replace />;
  if (user.role !== role)
    return (
      <div className="state-pad">
        <ShieldCheck size={36} />
        <h2>当前身份无权访问此页面</h2>
        <Link to={home(user)}>返回{roleNames[user.role]}</Link>
      </div>
    );
  if (
    user.role === "student" &&
    !user.onboarding_completed &&
    location.pathname !== "/student/onboarding"
  )
    return <Navigate to="/student/onboarding" replace />;
  return <Outlet />;
}
function Login() {
  const role = useParams().role as Role,
    auth = useAuth(),
    navigate = useNavigate(),
    key = `chemai:remember:${role}`;
  const [identifier, setIdentifier] = useState(
      () => localStorage.getItem(key) ?? "",
    ),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [show, setShow] = useState(false),
    [remember, setRemember] = useState(() =>
      Boolean(localStorage.getItem(key)),
    );
  const [busy, setBusy] = useState(false),
    [preparing, setPreparing] = useState(false),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [message, setMessage] = useState(""),
    [cooldown, setCooldown] = useState(0);
  const [challenge, setChallenge] = useState<{
    challenge_id: string;
    local_test_code: string;
    expires_at: number;
    retry_after: number;
    phone: string;
  } | null>(null);
  const revision = useRef(0),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      revision.current++;
    };
  }, []);
  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);
  function change(value: string) {
    revision.current++;
    setIdentifier(value);
    setErrors({});
    setMessage("");
    setChallenge(null);
    setCode("");
    setCooldown(0);
  }
  async function getCode() {
    if (preparing || cooldown > 0) return;
    if (!/^1\d{10}$/.test(identifier.trim())) {
      setErrors({ identifier: "手机号须为以1开头的11位数字" });
      document.getElementById("identifier")?.focus();
      return;
    }
    const mine = revision.current,
      phone = identifier.trim();
    setPreparing(true);
    setErrors({});
    setMessage("");
    try {
      const result = await api<Omit<NonNullable<typeof challenge>, "phone">>(
        "/auth/parent/challenges",
        { phone },
      );
      if (alive.current && mine === revision.current) {
        setChallenge({ ...result, phone });
        setCooldown(result.retry_after);
      }
    } catch (e) {
      if (alive.current && mine === revision.current) {
        setMessage(describe(e));
        if (e instanceof ApiError) setCooldown(e.retryAfter);
      }
    } finally {
      if (alive.current) setPreparing(false);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const e: Record<string, string> = {};
    if (role === "student" && !/^\d{4,12}$/.test(identifier.trim()))
      e.identifier = "学号须为4—12位数字";
    if (role === "teacher" && !identifier.trim())
      e.identifier = "请输入教师账号";
    if (role === "parent" && !/^1\d{10}$/.test(identifier.trim()))
      e.identifier = "手机号须为以1开头的11位数字";
    if (role !== "parent" && password.length < 6) e.password = "密码至少6位";
    if (role === "parent" && !/^\d{6}$/.test(code))
      e.code = "验证码须为6位数字";
    setErrors(e);
    setMessage("");
    if (Object.keys(e).length) {
      document.getElementById(Object.keys(e)[0])?.focus();
      return;
    }
    if (
      role === "parent" &&
      (!challenge || challenge.phone !== identifier.trim())
    ) {
      setMessage("请先为当前手机号获取验证码");
      return;
    }
    const mine = revision.current;
    setBusy(true);
    try {
      const user = await api<Identity>(
        role === "parent" ? "/auth/parent/login" : "/auth/login",
        role === "parent"
          ? {
              phone: identifier.trim(),
              challenge_id: challenge!.challenge_id,
              code,
            }
          : { role, identifier: identifier.trim(), password },
      );
      if (!alive.current || mine !== revision.current) return;
      if (remember) localStorage.setItem(key, identifier.trim());
      else localStorage.removeItem(key);
      auth.accept(user);
      navigate(home(user), { replace: true });
    } catch (err) {
      if (alive.current && mine === revision.current) {
        setMessage(describe(err));
        if (err instanceof ApiError) setErrors(err.fields);
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <main className={`login ${role === "teacher" ? "teacher-login" : ""}`}>
      {role === "teacher" && <Link className="auth-return" to="/">
        <ArrowLeft size={17} /> 返回身份选择
      </Link>}
      {role === "teacher" && (
        <aside className="teacher-intro">
          <span className="eyebrow">CHEMISTRY · INTELLIGENCE</span>
          <h2>
            把时间留给
            <br />
            真正的教学。
          </h2>
          <p>从每一次作答，看见理解的过程。</p>
          <div className="periodic">
            <span>
              1<big>H</big>启发
            </span>
            <span>
              8<big>O</big>洞察
            </span>
            <span>
              26<big>Fe</big>成长
            </span>
          </div>
          <small>教师教学空间</small>
        </aside>
      )}
      <section className="login-card">
        <Brand role={role} />
        <form onSubmit={submit} noValidate>
          <div className="field">
            <label className="sr-only" htmlFor="identifier">
              {role === "student"
                ? "学生学号"
                : role === "parent"
                  ? "家长手机号"
                  : "教师账号"}
            </label>
            <div className={`input-row ${errors.identifier ? "invalid" : ""}`}>
              <UserRound size={18} />
              <input
                id="identifier"
                value={identifier}
                onChange={(e) => change(e.target.value)}
                placeholder={
                  role === "student"
                    ? "请输入学生学号"
                    : role === "parent"
                      ? "请输入家长手机号"
                      : "请输入教师账号"
                }
                inputMode={role === "teacher" ? "text" : "numeric"}
                autoComplete="username"
                aria-invalid={Boolean(errors.identifier)}
                aria-describedby="identifier-error"
                disabled={busy}
              />
              {identifier && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="清空账号"
                  disabled={busy}
                  onClick={() => change("")}
                >
                  ×
                </button>
              )}
            </div>
            <p id="identifier-error" className="field-error">
              {errors.identifier}
            </p>
          </div>
          {role === "parent" ? (
            <>
              <div className="field">
                <label className="sr-only" htmlFor="code">
                  短信验证码
                </label>
                <div className={`input-row ${errors.code ? "invalid" : ""}`}>
                  <Smartphone size={18} />
                  <input
                    id="code"
                    value={code}
                    inputMode="numeric"
                    onChange={(e) => {
                      revision.current++;
                      setCode(e.target.value);
                      setErrors({});
                      setMessage("");
                    }}
                    placeholder="请输入6位验证码"
                    autoComplete="one-time-code"
                    aria-invalid={Boolean(errors.code)}
                    aria-describedby="code-error"
                    disabled={busy}
                  />
                  <button
                    className="code-button"
                    type="button"
                    disabled={preparing || cooldown > 0 || busy}
                    onClick={() => void getCode()}
                  >
                    {preparing
                      ? "准备中…"
                      : cooldown > 0
                        ? `${cooldown}s后重试`
                        : "获取验证码"}
                  </button>
                </div>
                <p id="code-error" className="field-error">
                  {errors.code}
                </p>
              </div>
              {challenge && (
                <Notice>
                  验证码：<strong>{challenge.local_test_code}</strong>
                </Notice>
              )}
            </>
          ) : (
            <div className="field">
              <label className="sr-only" htmlFor="password">
                登录密码
              </label>
              <div className={`input-row ${errors.password ? "invalid" : ""}`}>
                <LockKeyhole size={18} />
                <input
                  id="password"
                  type={show ? "text" : "password"}
                  value={password}
                  onChange={(e) => {
                    revision.current++;
                    setPassword(e.target.value);
                    setErrors({});
                    setMessage("");
                  }}
                  placeholder="请输入登录密码"
                  autoComplete="current-password"
                  aria-invalid={Boolean(errors.password)}
                  aria-describedby="password-error"
                  disabled={busy}
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={show ? "隐藏密码" : "显示密码"}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <p id="password-error" className="field-error">
                {errors.password}
              </p>
            </div>
          )}
          {message && <Notice error>{message}</Notice>}
          <label className="remember">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            {role === "student"
              ? "记住学号"
              : role === "parent"
                ? "记住手机号"
                : "记住账号"}
          </label>
          <button
            className="primary login-submit"
            disabled={busy || preparing}
            type="submit"
          >
            {busy ? (
              <>
                <LoaderCircle size={18} className="spin" />
                正在核对…
              </>
            ) : (
              "登 录"
            )}
          </button>
        </form>
        <Link className="entry-back" to="/">
          切换身份入口
        </Link>
      </section>
    </main>
  );
}
const guide = [
  {
    title: "不直接抛出答案，引导独立思考",
    text: "从已知条件出发，拆解解题逻辑，再一步步验证你的思路。",
    tag: "启发式对话辅导",
    lines: [
      "确认题意和已知条件",
      "通过追问发现关键线索",
      "总结规律，迁移到新问题",
    ],
    Icon: Lightbulb,
  },
  {
    title: "每一道错题，都是进步的线索",
    text: "回看原作答，理解错误的原因，再通过针对性训练巩固。",
    tag: "错题与变式训练",
    lines: [
      "保留原答案与正式结果",
      "区分归档和已掌握",
      "按自己的节奏回顾与练习",
    ],
    Icon: BookOpen,
  },
  {
    title: "让学习有方向，也有积累",
    text: "查看学习任务和阶段报告，把每次练习连接成看得见的成长。",
    tag: "学习计划与回顾",
    lines: ["查看已发布的学习任务", "跟进复习安排", "用阶段报告回顾变化"],
    Icon: Sparkles,
  },
];
function Onboarding() {
  const { user, accept, refresh } = useAuth(),
    navigate = useNavigate();
  const [step, setStep] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (user?.role !== "student")
    return <Navigate to={user ? home(user) : "/student/login"} replace />;
  if (user?.onboarding_completed)
    return <Navigate to="/student/home" replace />;
  async function finish() {
    setBusy(true);
    setError("");
    try {
      const u = await api<Identity>("/student/onboarding/complete", {});
      accept(u);
      navigate("/student/home", { replace: true });
    } catch (e) {
      const u = await refresh(true);
      if (u?.onboarding_completed) navigate("/student/home", { replace: true });
      else setError(describe(e));
    } finally {
      setBusy(false);
    }
  }
  const page = guide[step],
    Icon = page.Icon;
  return (
    <main className="guide">
      <header className="guide-head">
        <span>
          WELCOME GUIDE <b>{step + 1} / 3</b>
        </span>
        <button
          className="text-button"
          onClick={() => void finish()}
          disabled={busy}
        >
          跳过引导
        </button>
      </header>
      <section className="guide-center">
        <div className="guide-preview">
          <span className="eyebrow">{page.tag}</span>
          <div className="guide-art">
            <Icon size={62} strokeWidth={1.3} />
          </div>
          <div className="guide-lines">
            {page.lines.map((t) => (
              <div key={t}>
                <Check size={16} />
                {t}
              </div>
            ))}
          </div>
        </div>
        <h2>{page.title}</h2>
        <p>{page.text}</p>
      </section>
      <footer className="guide-footer">
        {error && <Notice error>{error}</Notice>}
        <div className="dots" aria-label={`第${step + 1}步，共3步`}>
          {guide.map((_, i) => (
            <i className={i === step ? "active" : ""} key={i} />
          ))}
        </div>
        <button
          className="primary"
          disabled={busy}
          onClick={() => (step < 2 ? setStep(step + 1) : void finish())}
        >
          {busy
            ? "正在保存…"
            : step < 2
              ? `下一步 (${step + 2}/3)`
              : "开始学习"}
          <ArrowRight size={17} />
        </button>
        <div className="previous-slot">
          {step === 0 && <Link to="/student/login">返回登录</Link>}
          {step > 0 && (
            <button
              className="text-button"
              disabled={busy}
              onClick={() => setStep(step - 1)}
            >
              返回上一步
            </button>
          )}
        </div>
        <small>完成引导后不再重复展示。</small>
      </footer>
    </main>
  );
}
function Frame() {
  const role = useParams().role;
  const { user } = useAuth();
  return role === "parent" ? <ParentFamilyProvider key={user?.id}><ParentMessagesProvider><RoleFrame /></ParentMessagesProvider></ParentFamilyProvider> : <RoleFrame />;
}
function RoleFrame() {
  const r = useParams().role as Role;
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [menu, setMenu] = useState(false);
  const unread = useParentMessages()?.unread || 0;
  useEffect(() => setMenu(false), [pathname]);
  const teacherItems = [
    ["home", "工作台", House],
    ["overview", "班级学情", Users],
    ["students", "学生管理", Users],
    ["questions", "出题工作台", BookOpen],
    ["diagnosis", "诊断分析", Lightbulb],
    ["grading", "判卷中心", Check],
  ] as const;
  const questionArea = [
    "questions",
    "papers",
    "publications",
    "materials",
    "generate",
    "knowledge",
    "past-questions",
  ].some((p) => pathname.startsWith("/teacher/" + p));
  const answerPage = r === "student" && /\/(?:tasks|variants)\/[^/]+$/.test(pathname);
  return (
    <div
      className={`app-frame ${r === "student" && pathname === "/student/home" ? "is-student-chat" : r === "teacher" && pathname === "/teacher/home" ? "is-teacher-chat" : ""}`}
    >
      <header className="app-header">
        {r === "teacher" && (
          <button
            className="mobile-menu"
            aria-label={menu ? "关闭导航" : "打开导航"}
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            {menu ? <X size={22} /> : <Menu size={22} />}
          </button>
        )}
        <Link to={`/${r}/home`} className="wordmark">
          <FlaskConical size={22} />
          ChemAI
        </Link>
        <span>
          {r === "student"
            ? (
                {
                  tasks: "练习",
                  wrong: "错题本",
                  settings: "我的",
                  preferences: "个人设置",
                  report: "学习报告",
                  plan: "学习计划",
                  review: "复习中心",
                  variants: "变式训练",
                  knowledge: "课程知识",
                  binding: "亲子绑定",
                  attempts: "作答结果",
                } as Record<string, string>
              )[pathname.split("/")[2] || ""] || "学生端"
            : roleNames[r]}
        </span>
        <div className="header-actions">
          {r === "parent" && (
            <Link
              to="/parent/messages"
              aria-label="消息收件箱"
              title="消息收件箱"
            >
              <MessageCircle size={20} />
              {unread > 0 && (
                <small className="unread-badge" aria-hidden="true">
                  {unread}
                </small>
              )}
            </Link>
          )}
          {r === "parent" && (
            <Link to="/parent/settings" aria-label="个人设置">
              <Settings size={20} />
            </Link>
          )}
        </div>
      </header>
      {r === "teacher" && (
        <>
          {menu && (
            <button
              className="nav-shade"
              aria-label="关闭菜单遮罩"
              onClick={() => setMenu(false)}
            />
          )}
          <aside
            className={`teacher-nav ${menu ? "is-open" : ""}`}
            aria-label="教师导航"
          >
            <div className="sidebar-brand">
              <FlaskConical size={28} />
              <div>
                <strong>ChemAI</strong>
                <small>智辅化学 · 教学空间</small>
              </div>
            </div>
            {!pathname.endsWith("/settings") && (
              <div className="sidebar-person">
                <span className="avatar">{user?.display_name[0]}</span>
                <div>
                  {personName(user?.display_name)}
                  <small>教师</small>
                </div>
              </div>
            )}
            {teacherItems.map(([p, label, Icon]) => (
              <NavLink
                key={p}
                to={`/teacher/${p === "questions" ? "generate" : p}`}
                end={p === "home"}
                aria-label={label}
                className={({ isActive }) =>
                  isActive || (p === "questions" && questionArea)
                    ? "active"
                    : ""
                }
              >
                <Icon size={20} />
                {label}
              </NavLink>
            ))}
            <Link className="sidebar-settings" to="/teacher/settings">
              <Settings size={18} />
              个人设置
            </Link>
          </aside>
        </>
      )}
      <section className="app-content">
        {r === "parent" && <ParentFamilyBar />}
        <PageBackLink role={r} />
        {r === "teacher" && questionArea && (
          <>
            <div className="workspace-kicker">出题工作台</div>
            <QuestionWorkspace />
          </>
        )}
        <Outlet />
      </section>
      {r === "parent" && <ParentAssistant />}
      {r !== "teacher" && !answerPage && (
        <nav className="bottom-nav" aria-label="主导航">
          {r === "student" ? (
            <>
              <NavLink to="/student/home">
                <FlaskConical size={20} />
                AI助教
              </NavLink>
              <NavLink to="/student/tasks">
                <NotebookPen size={20} />
                练习
              </NavLink>
              <NavLink to="/student/wrong">
                <BookX size={20} />
                错题
              </NavLink>
              <NavLink to="/student/settings">
                <UserRound size={20} />
                我的
              </NavLink>
            </>
          ) : (
            <>
              <NavLink to="/parent/home">
                <House size={20} />
                概览
              </NavLink>
              <NavLink to="/parent/report">
                <BookOpen size={20} />
                学习报告
              </NavLink>
              <NavLink to="/parent/messages">
                <MessageCircle size={20} />
                消息
                {unread > 0 && (
                  <small aria-hidden="true" className="unread-badge">
                    {unread}
                  </small>
                )}
              </NavLink>
            </>
          )}
        </nav>
      )}
    </div>
  );
}
function useResource<T>(path: string) {
  const { user } = useAuth();
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setLoading(true);
    setError("");
    void api<T>(path, undefined, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setData(null);
          setError(describe(e));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, user?.id, user?.role, version]);
  useEffect(() => {
    const focus = () => setVersion((v) => v + 1);
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, []);
  return { data, error, loading, retry: () => setVersion((v) => v + 1) };
}
function Empty({
  title,
  text,
  icon,
}: {
  title: string;
  text: string;
  icon?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon ?? <BookOpen size={32} />}</div>
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}
function Home() {
  const { user } = useAuth();
  if (user!.role === "teacher") return (
    <main className="teacher-workbench">
      <h1>教师工作台</h1>
      <section className="teacher-chat-workspace" aria-label="教师AI对话">
        <Suspense fallback={<p>正在打开教学助手…</p>}><AIChat /></Suspense>
      </section>
    </main>
  );
  if (user!.role === "student") return (
    <main className="student-tutor"><Suspense fallback={<p>正在打开化学助教…</p>}><AIChat /></Suspense></main>
  );
  return <ParentHome />;
}
function ParentHome() {
  return <main className="dashboard home-parent">
    <div className="greeting"><h1>家长概览</h1><p>一起了解孩子的学习进展。</p></div>
    <ParentOverview />
  </main>;
}
function Personal() {
  const { user, clear } = useAuth(),
    navigate = useNavigate();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [hidden, setHidden] = useState(false);
  async function logout() {
    setBusy(true);
    setError("");
    setHidden(true);
    try {
      await api("/auth/logout", {});
      const r = user!.role;
      clear();
      navigate(`/${r}/login`, { replace: true });
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }
  if (user?.role === "student")
    return (
      <StudentProfile
        key={user.id}
        hidden={hidden}
        busy={busy}
        error={error}
        logout={() => void logout()}
      />
    );
  return (
    <main className="dashboard">
      <h1>个人设置</h1>
      <nav className="profile-links" aria-label="个人功能">
        {user!.role === "parent" && (
          <Link to="/parent/binding" state={{ returnTo: "/parent/settings" }}>
            孩子管理
            <ChevronRight size={18} />
          </Link>
        )}
        <Link to={`/${user!.role}/preferences`} state={{ returnTo: `/${user!.role}/settings` }}>
          个人偏好设置
          <ChevronRight size={18} />
        </Link>
      </nav>
      {!hidden && (
        <section className="panel profile">
          <div className="avatar large">{user!.display_name[0]}</div>
          <h2>{personName(user!.display_name)}</h2>
          <span className="pill">{roleNames[user!.role]}</span>
        </section>
      )}
      {error && <Notice error>退出结果尚未确认。{error} 请重试退出。</Notice>}
      <button
        className="logout-button"
        onClick={() => void logout()}
        disabled={busy}
      >
        {busy ? "正在退出…" : "退出登录"}
      </button>
    </main>
  );
}
export function AppRoutes() {
  return (
    <Suspense fallback={<p role="status">正在打开页面…</p>}>
      <Routes>
        <Route path="/" element={<Entry />} />
        <Route path="/:role" element={<RolePage />}>
          <Route path="login" element={<Login />} />
          <Route element={<Guard />}>
            <Route path="onboarding" element={<Onboarding />} />
            <Route element={<Frame />}>
              <Route path="home" element={<Home />} />
              <Route path="settings" element={<Personal />} />
              <Route path="students" element={<TeacherRoster />} />
              <Route path="materials" element={<Materials />} />
              <Route path="materials/:id" element={<Materials />} />
              <Route path="knowledge" element={<KnowledgeSearch />} />
              <Route path="past-questions" element={<HistoricalQuestions/>} />
              <Route path="generate" element={<GenerationPage />} />
              <Route path="variants/:wrongId" element={<GenerationPage />} />
              <Route
                path="questions"
                element={<TeachingContent tab="questions" />}
              />
              <Route
                path="questions/:id"
                element={<TeachingContent tab="questions" />}
              />
              <Route path="papers" element={<TeachingContent tab="papers" />} />
              <Route
                path="papers/:id"
                element={<TeachingContent tab="papers" />}
              />
              <Route
                path="publications"
                element={<TeachingContent tab="publications" />}
              />
              <Route
                path="publications/:id"
                element={<TeachingContent tab="publications" />}
              />
              <Route path="tasks" element={<StudentTasks />} />
              <Route path="examples" element={<LegacyExamples />} />
              <Route path="report" element={<ExamplePages view="reports" />} />
              <Route
                path="overview"
                element={<ExamplePages view="dashboard" />}
              />
              <Route path="messages" element={<ExamplePages view="inbox" />} />
              <Route path="plan" element={<ExamplePages view="plans" />} />
              <Route path="binding" element={<ExamplePages view="binding" />} />
              <Route
                path="preferences"
                element={<ExamplePages view="settings" />}
              />
              <Route path="sources" element={<Navigate to="../settings" replace />} />
              <Route path="support" element={<ExamplePages view="support" />} />
              <Route
                path="diagnosis"
                element={
                  <>
                    <ExamplePages view="diagnosis" />
                  </>
                }
              />
              <Route path="tasks/:id" element={<LearningPage view="task" />} />
              <Route
                path="attempts/:id/result"
                element={<LearningPage view="result" />}
              />
              <Route path="grading" element={<GradingCenter />}>
                <Route index element={<Navigate to="upload" replace />} />
                <Route path="upload" element={<BatchAnswerUpload />} />
                <Route path="upload/:id" element={<Materials answerSheets />} />
                <Route
                  path="online"
                  element={<LearningPage view="grading" />}
                />
                <Route
                  path="pending"
                  element={<LearningPage view="grading" />}
                />
                <Route path=":id" element={<LearningPage view="grading" />} />
              </Route>
              <Route path="wrong" element={<LearningPage view="wrong" />} />
              <Route path="wrong/:id" element={<LearningPage view="wrong" />} />
              <Route path="review" element={<LearningPage view="review" />} />
            </Route>
          </Route>
          <Route index element={<Navigate to="login" replace />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}
