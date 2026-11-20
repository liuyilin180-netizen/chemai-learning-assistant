import { useEffect, useRef, useState } from "react";
import {
  Menu,
  Plus,
  Lightbulb,
  FlaskConical,
  BookOpen,
  Scale,
  Search,
  ClipboardList,
  ChartNoAxesCombined,
  ArrowUp,
  ImagePlus,
  X,
} from "lucide-react";
import { api } from "./api";
import { useAuth } from "./auth";
import { FormulaText } from "./ChemContent";
import { useAssistance, aiLabels } from "./useAssistance";
import "./assistance.css";
import { useTeacherChatDraft } from "./useTeacherChatDraft";
import { ChemistryKeyboard } from "./ChemistryKeyboard";
import { useStudentChat } from "./useStudentChat";
import { Modal } from "./roster-ui";

type State = ReturnType<typeof useAssistance>;
function RunState({ state, quiet = false, hideMessage = false }: { state: State; quiet?: boolean; hideMessage?: boolean }) {
  return (
    <>
      {state.message && !hideMessage && (
        <p role="status">{state.message}</p>
      )}
      {state.run && (!quiet || state.run.state !== "succeeded") && (
        <p role="status">{aiLabels[state.run.state] ?? state.run.state}</p>
      )}
      {state.run?.error_message && (
        <p role="alert">{state.run.error_message}</p>
      )}
      {state.pending && (!quiet || state.run?.state !== "succeeded") && (
        <button disabled={state.busy} onClick={() => void state.query()}>
          查询本次AI记录
        </button>
      )}
      {state.run?.state === "authorized" && (
        <button disabled={state.busy} onClick={() => void state.resume()}>
          执行已确认的请求
        </button>
      )}
    </>
  );
}

function Consent({
  state,
  ordinary = false,
}: {
  state: State;
  ordinary?: boolean;
}) {
  const [accepted, setAccepted] = useState(false),
    [unknown, setUnknown] = useState(false);
  useEffect(() => {
    setAccepted(false);
    setUnknown(false);
  }, [state.run?.id]);
  const r = state.run;
  if (!r || r.state !== "planned") return null;
  return (
    <div className="ai-consent">
      <p>
        将本次{r.kind === "grading" ? "题目、参考和原作答" : "消息与本段问答"}
        发送至DeepSeek，最多{r.max_http_requests}次请求，费用上限
        {r.max_cost_cny}元。保守预留不是实际账单。
      </p>
      {!ordinary && (
        <label className="check-row">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
          />
          同意本次AI范围及费用上限
        </label>
      )}
      {r.previous_unknown && (
        <label className="check-row">
          <input
            type="checkbox"
            checked={unknown}
            onChange={(e) => setUnknown(e.target.checked)}
          />
          确认此前结果未知，本次可能重复计费
        </label>
      )}
      <button
        disabled={
          state.busy ||
          (!ordinary && !accepted) ||
          (r.previous_unknown && !unknown)
        }
        onClick={() => void state.accept(unknown)}
      >
        确认并执行本次AI
      </button>
    </div>
  );
}

function History({
  state,
  grading = false,
  expanded = false,
}: {
  state: State;
  grading?: boolean;
  expanded?: boolean;
}) {
  return state.status?.history?.length ? (
    <details open={expanded || undefined}>
      <summary>{grading ? "已有AI判卷记录" : "最近问答"}</summary>
      {state.status.history.map((x) => (
        <button
          disabled={state.busy}
          key={x.id}
          onClick={() => void state.load(x.id)}
        >
          {x.message} · {aiLabels[x.state] ?? x.state}
        </button>
      ))}
    </details>
  ) : null;
}

export function AIGrading({
  attemptId,
  blocked,
  onApplied,
  onBusyChange,
}: {
  attemptId: string;
  blocked: boolean;
  onApplied: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const state = useAssistance("grading:" + attemptId);
  useEffect(() => onBusyChange?.(state.busy), [state.busy, onBusyChange]);
  const [reason, setReason] = useState("");
  const r = state.run;
  return (
    <section className="panel assistance-panel">
      <h2>AI自动判卷</h2>
      <p>
        使用本次原答和题目参考。规则与AI一致的可靠项自动通过，其他项待教师复核；正式成绩仍需整卷发布。
      </p>
      {blocked && (
        <p>
          当前有未保存输入或待确认操作，请先保存或重新读取，避免被AI结果覆盖。
        </p>
      )}
      <button
        disabled={
          blocked ||
          state.busy ||
          !state.status?.available ||
          (!!state.pending && !r)
        }
        onClick={() =>
          void state.prepare({ kind: "grading", attempt_id: attemptId })
        }
      >
        预览AI判卷范围
      </button>
      {state.status && !state.status.available && <p>{state.status.reason}</p>}
      <RunState state={state} />
      <Consent state={state} />
      {!!r?.items?.length &&
        ["succeeded", "partial", "failed", "unknown"].includes(r.state) && (
          <>
            {r.items.map((x) => (
              <div className="ai-grade-item" key={x.position}>
                <b>
                  第{x.position + 1}题 ·{" "}
                  {x.confirmed ? "自动核对通过" : "待教师复核"}
                </b>
                <p>
                  {
                    (
                      {
                        correct: "正确",
                        partial: "部分正确",
                        wrong: "错误",
                        pending: "待核对",
                      } as Record<string, string>
                    )[x.status]
                  }
                  {x.score !== null ? ` · ${x.score}分` : " · 无确定分值"}
                </p>
                <p>{x.reason}</p>
              </div>
            ))}
            {r.stale && !r.applied_version && (
              <p>评分输入已变化，原AI记录仅供查看，不能覆盖当前草稿。</p>
            )}
            {!!r.base_grade_version && (
              <label>
                本次更正原因
                <select
                  aria-label="AI更正原因"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                >
                  <option value="">请选择</option>
                  <option value="decision">判定修正</option>
                  <option value="score">分值修正</option>
                  <option value="basis">依据修正</option>
                  <option value="other">其他</option>
                </select>
              </label>
            )}
            <button
              disabled={
                blocked ||
                state.busy ||
                r.stale ||
                !!r.applied_version ||
                !r.can_apply ||
                (!!r.base_grade_version && !reason)
              }
              onClick={() =>
                void state.work(async (token) => {
                  await api("/assistance/runs/" + r.id + "/apply", {
                    expected_version: r.draft_version,
                    base_grade_version: r.base_grade_version,
                    reason: reason || null,
                  });
                  if (state.isCurrent(token)) onApplied();
                })
              }
            >
              {r.applied_version ? "已采用到评分草稿" : "采用到评分草稿"}
            </button>
          </>
        )}
      <History state={state} grading />
    </section>
  );
}

export function AIChat() {
  const { user } = useAuth();
  const teacher = user?.role === "teacher";
  const state = useAssistance("chat");
  const draft = useTeacherChatDraft(teacher ? user?.id : undefined, state.run, state.pending);
  const student = useStudentChat(teacher ? undefined : user?.id, state.run, state.status?.conversations);
  const input = teacher ? draft.value : student.value;
  const setInput = (value: string) => teacher ? draft.set(value) : student.set(value);
  const [drawer, setDrawer] = useState(false);
  const [teacherAttachment, setAttachment] = useState<{
    name: string;
    url: string;
  } | null>(null);
  const attachment = teacher ? teacherAttachment : student.image;
  const [zoom, setZoom] = useState(false);
  const [attachmentError, setAttachmentError] = useState("");
  const composer = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const actor = useRef(user?.id);
  actor.current = user?.id;
  const imageEpoch = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);
  const r = state.run;
  useEffect(() => {
    setDrawer(false);
    setAttachment(null);
    setAttachmentError("");
    imageEpoch.current++;
  }, [user?.id]);
  useEffect(() => { setZoom(false); setAttachmentError(""); }, [student.scope, user?.id]);
  useEffect(() => {
    scroll.current?.scrollTo?.({
      top: scroll.current.scrollHeight,
      behavior: "smooth",
    });
  }, [r?.reply, state.busy]);
  const unresolved =
    !!state.pending &&
    (!r || ["planned", "authorized", "running", "unknown"].includes(r.state));
  const newChat = () => {
    if (teacher) draft.newChat();
    else student.newChat();
    state.reset();
    imageEpoch.current++;
    setAttachment(null);
    setAttachmentError("");
    setDrawer(false);
  };
  const send = () => {
    if (!input.trim() || unresolved || state.busy || !state.status?.available)
      return;
    void state.prepare(
      {
        kind: "chat",
        message: input,
        previous_id: r?.state === "succeeded" ? r.id : null,
      },
      true,
      teacher ? draft.begin(input) : student.begin(input),
      teacher ? undefined : student.starting,
      teacher ? undefined : student.rejected,
    );
  };
  return (
    <section className="assistance-panel ai-chat student-chat">
      <header className="chat-header">
        <button
          className="chat-icon-button"
          aria-label="查看对话历史"
          onClick={() => setDrawer(true)}
        >
          <Menu size={20} />
        </button>
        <div className="chat-brand">
          <strong>
            ChemAI 助教 <i />
          </strong>
          <small>{teacher ? "教学讨论 · 高中化学" : "启发式辅导 · 高中化学专区"}</small>
        </div>
        <button
          className="new-chat"
          type="button"
          disabled={state.busy}
          onClick={newChat}
          aria-label="开始新对话"
        >
          <Plus size={15} />
          新对话
        </button>
      </header>
      <div className="chat-scroll" ref={scroll}>
        {!r && (
          <section className="chat-welcome">
            <div className="chat-welcome-title">
              <span>
                <Lightbulb size={23} />
              </span>
              <div>
                <h2>{teacher ? "一起准备下一堂化学课" : "你好！我是你的专属化学助教"}</h2>
                <p>今天，从一个好问题开始</p>
              </div>
            </div>
            <p>
              {teacher ? "选择下方快捷指令，补充具体要求后发送，或直接输入教学问题。" : "我会一步步引导你理清化学反应原理、守恒关系与实验设计。直接输入问题，或点选快捷主题："}
            </p>
            <div className="chat-topics">
              {(teacher ? [
                ["配平方程式", "化合价与电子转移", "请协助我讲解方程式配平，我会补充反应物和条件，请说明化合价与电子转移关系。", Scale],
                ["出题练习", "题型变式与解析", "请帮我梳理一组化学练习的出题要求，我会补充知识点、难度和题型。", ClipboardList],
                ["模拟实验", "反应现象与异常处理", "请帮我梳理化学实验的教学说明，我会补充实验条件，请重点讨论现象和异常处理。", FlaskConical],
                ["讲解概念", "微观机理与图解", "请协助我设计一个化学概念的课堂讲解，我会补充概念名称和学生基础。", BookOpen],
                ["查真题", "考纲母题与命题趋势", "我想查找相关化学真题，请先帮我梳理检索关键词和核对来源的方法，不编造试题出处。", Search],
                ["错题诊断", "薄弱点归因与干预", "我想讨论一道错题的可能错因，我会补充题目、作答与评分依据，请先询问缺失信息，不直接认定错因。", ChartNoAxesCombined],
              ] : [
                [
                  "实验模拟",
                  "离子检验与排杂",
                  "我想讨论实验现象，请先询问我实验条件。",
                  FlaskConical,
                ],
                [
                  "知识讲解",
                  "勒夏特列原理",
                  "请先问我的理解，再引导我理解勒夏特列原理。",
                  BookOpen,
                ],
                [
                  "方程式配平",
                  "氧化还原得失守恒",
                  "请引导我配平方程式，我会补充反应物与条件。",
                  Scale,
                ],
              ]).map(([title, hint, prompt, Icon]) => {
                const TopicIcon = Icon as typeof Lightbulb;
                return (
                  <button
                    key={String(title)}
                    onClick={() => {
                      setInput(String(prompt));
                      composer.current?.focus();
                    }}
                    disabled={state.busy}
                  >
                    <TopicIcon size={17} />
                    <b>{String(title)}</b>
                    <small>{String(hint)}</small>
                  </button>
                );
              })}
            </div>
          </section>
        )}
        <div className="ai-messages" aria-label="AI对话记录">
          {r?.messages?.map((m, i) => (
            <div key={i} className={"ai-message " + m.role}>
              <b>{m.role === "user" ? "我" : "ChemAI 助教"}</b>
              <FormulaText text={m.content} />
            </div>
          ))}
          {r?.reply && (
            <div className="ai-message assistant">
              <b>ChemAI 助教</b>
              <FormulaText text={r.reply} />
            </div>
          )}
        </div>
        <RunState state={state} quiet hideMessage={drawer} />
        <Consent state={state} ordinary />
        {state.busy && (
          <p role="status" className="chat-typing">
            助教正在思考…
          </p>
        )}
        {state.status && !state.status.available && (
          <p className="notice">{state.status.reason}</p>
        )}
      </div>
      <form
        className="chat-compose"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {attachment && (
          <div className="chat-attachment">
            <button type="button" className="chat-image-preview" aria-label="放大题目图片" onClick={() => setZoom(true)}><img src={attachment.url} alt="本地题目图片" /></button>
            <div>
              {attachment.name}
              <small>
                图片预览，请在下方补充题干与思路。
              </small>
            </div>
            <button
              type="button"
              aria-label="移除图片"
              onClick={() => { setZoom(false); if (teacher) setAttachment(null); else student.removeImage(); }}
            >
              <X size={16} />
            </button>
          </div>
        )}
        {attachmentError && <p role="alert">{attachmentError}</p>}
        {teacher && draft.error && <p role="status">{draft.error}</p>}
        {!teacher && student.error && <p role="status">{student.error}</p>}
        {teacher && <ChemistryKeyboard field={composer} value={input} change={setInput} disabled={state.busy || unresolved}/>}
        <div className="chat-input-row">
          <input
            ref={file}
            type="file"
            accept="image/png,image/jpeg"
            className="dropzone-input"
            aria-label="选择题目图片"
            onChange={(e) => {
              const selected = e.target.files?.[0];
              e.target.value = "";
              if (!selected) return;
              if (
                !/^image\/(png|jpeg)$/.test(selected.type) ||
                selected.size > 2 * 1024 * 1024
              ) {
                setAttachmentError(
                  "请选择不超过2MiB的PNG或JPEG图片，已有内容已保留。",
                );
                return;
              }
              if (!teacher) { setAttachmentError(""); void student.attach(selected); return; }
              const owner = actor.current,
                epoch = ++imageEpoch.current;
              const reader = new FileReader();
              reader.onload = () => {
                if (actor.current !== owner || imageEpoch.current !== epoch)
                  return;
                setAttachment({
                  name: selected.name,
                  url: String(reader.result),
                });
                setAttachmentError("");
              };
              reader.onerror = () =>
                setAttachmentError("图片读取失败，请重新选择。");
              reader.readAsDataURL(selected);
            }}
          />
          <button
            type="button"
            className="chat-icon-button"
            aria-label="添加题目图片"
            disabled={state.busy}
            onClick={() => file.current?.click()}
          >
            <ImagePlus size={20} />
          </button>
          <textarea
            ref={composer}
            aria-label="输入AI消息"
            maxLength={2000}
            value={input}
            disabled={state.busy}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="问化学题、求反应机理或实验思路…"
            rows={1}
          />
          <button
            className="chat-send"
            aria-label="发送"
            disabled={
              !input.trim() ||
              state.busy ||
              unresolved ||
              !state.status?.available
            }
          >
            <ArrowUp size={21} />
          </button>
        </div>
      </form>
      {drawer && (
        <>
          <button
            className="chat-drawer-mask"
            aria-label="关闭历史遮罩"
            onClick={() => setDrawer(false)}
          />
          <aside
            className="chat-history-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="对话历史"
          >
            <div className="chat-history-heading">
              <h2>对话历史</h2>
              <button
                aria-label="关闭对话历史"
                onClick={() => setDrawer(false)}
              >
                <X size={20} />
              </button>
            </div>
            <button disabled={state.busy} onClick={newChat}>
              <Plus size={16} />
              新建对话
            </button>
            {state.message && <p className="notice" role="alert">{state.message}</p>}
            {teacher ? <History state={state} expanded /> : student.rows.length > 0 && <details open><summary>最近对话</summary>{student.rows.map(row => <button key={row.key} disabled={state.busy} onClick={async () => {
              if (row.runId) { if (!await state.load(row.runId)) return; }
              else if (row.pendingKey) await state.restoreOperation(row.pendingKey);
              else state.reset();
              student.select(row.root, row.title, row.runId);
              setDrawer(false);
            }}>{row.title} · {aiLabels[row.state] || (row.state === "draft" ? "草稿" : row.state)}</button>)}</details>}
            {!(teacher ? state.status?.history?.length : student.rows.length) && (
              <p>还没有对话记录。发送问题后会保留在这里。</p>
            )}
          </aside>
        </>
      )}
      {zoom && attachment && <Modal title="题目图片" className={teacher ? "chat-image-modal" : "chat-image-modal student-image-modal"} onClose={() => setZoom(false)}><img className="chat-image-full" src={attachment.url} alt="题目图片大图" /></Modal>}
    </section>
  );
}
