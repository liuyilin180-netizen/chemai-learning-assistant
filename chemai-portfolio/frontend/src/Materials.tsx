import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, describe } from "./api";
import { useAuth } from "./auth";
import { MaterialOCR } from "./MaterialOCR";
import { FileDropZone } from "./FileDropZone";
import { PaperConfirmation } from "./PaperConfirmation";
import { getWorkspaceFile, saveWorkspaceFile, removeWorkspaceFile } from "./workspace-files";
import { useGradingScope } from "./GradingScope";
import { ManualPaperReview } from "./ManualPaperReview";
import { readWorkspaceDraft, writeWorkspaceDraft } from "./workspace-drafts";
import { personName } from "./presentation";
import "./teaching-content.css";
import "./materials.css";
import { OriginalImage } from "./OriginalImage";

type Page = {
  id: string;
  page_no: number;
  state: string;
  engine: string;
  original_text: string;
  corrected_text: string;
  correction_version: number;
  image_url: string;
  provenance: { source_record?: string; reused?: boolean };
  correction_history: {
    version: number;
    content: string;
    created_at: number;
  }[];
};
type Job = {
  id: string;
  input_version: number;
  state: string;
  error_code: string | null;
  pages: Page[];
};
type SheetItem = {
  question_index: number;
  page_id: string;
  correction_version: number;
  answer_text: string;
};
type Material = {
  id: string;
  name: string;
  purpose: string;
  version: number;
  page_count: number;
  state: string;
  original_url: string;
  media_type: string;
  reusable_ocr: boolean;
  job: Job | null;
  job_history: { id: string; input_version: number; state: string }[];
  mappings: {
    version: number;
    input_version: number;
    task_id: string;
    student_id: string;
    attempt_id: string | null;
    items: SheetItem[];
  }[];
};
type Result = {
  file_id: string;
  job_id?: string;
  attempt_id?: string;
  question_id?: string;
  page_id?: string;
  version?: number;
};
type Pending = {
  path: string;
  body: object & { request_key: string };
  correctionPage?: string;
};
type MatchOptions = {
  students: {
    id: string;
    display_name: string;
    attempts: { id: string; round_no: number; state: string }[];
  }[];
  questions: { index: number; title: string }[];
};
const states: Record<string, string> = {
  queued: "等待本地处理",
  running: "处理中",
  succeeded: "已提取，待核对",
  partial: "部分页面已提取",
  waiting_ocr: "待识别，可先手动录入",
  unknown: "处理结果未知，请先核对记录",
  failed: "处理失败",
  cancelled: "处理已取消",
  stale: "资料版本已变化",
  uploaded: "已保存原文件",
  ready: "已提取",
};

export function Materials({
  answerSheets = false,
}: {
  answerSheets?: boolean;
}) {
  const materialBase = answerSheets
    ? "/teacher/grading/upload"
    : "/teacher/materials";
  const { user } = useAuth();
  const gradingScope = useGradingScope();
  const formOwner = useRef(user?.id);
  const { id } = useParams();
  const navigate = useNavigate();
  const [historyJob, setHistoryJob] = useState<Job | null>(null);
  const [items, setItems] = useState<Material[]>([]),
    [doc, setDoc] = useState<Material | null>(null);
  const [dataOwner, setDataOwner] = useState<string | undefined>();
  const [samples, setSamples] = useState<{ id: string; label: string }[]>([]);
  const candidateInputs = useRef(
    new Map<
      string,
      { title: string; stem: string; answer: string; analysis: string }
    >(),
  );
  const [refresh, setRefresh] = useState(0),
    [message, setMessage] = useState("");
  const [refreshNeeded, setRefreshNeeded] = useState(false);
  const [busy, setBusy] = useState(false),
    [reading, setReading] = useState(false);
  const [filename, setFilename] = useState(""),
    [data, setData] = useState("");
  const [purpose, setPurpose] = useState(
      answerSheets ? "answer_sheet" : "question_material",
    ),
    [pageId, setPageId] = useState("");
  const [text, setText] = useState(""),
    [pending, setPending] = useState<Pending | null>(null);
  const [draftTitle, setDraftTitle] = useState(""),
    [stem, setStem] = useState("");
  const [answer, setAnswer] = useState(""),
    [analysis, setAnalysis] = useState("");
  const [tasks, setTasks] = useState<
    { id: string; snapshot: { title: string } }[]
  >([]);
  const initialTask = readWorkspaceDraft<{ taskId: string }>(user?.id || "", "file-task:" + id);
  const [taskId, setTaskId] = useState(initialTask?.taskId || gradingScope?.taskId || ""),
    [studentId, setStudentId] = useState(""),
    [attemptId, setAttemptId] = useState("");
  const [mappingLoaded, setMappingLoaded] = useState("");
  const mappingKey = "mapping:" + id + ":" + taskId;
  useEffect(() => { if (!answerSheets || !gradingScope || !id) return; const stored = readWorkspaceDraft<{ selected: string }>(user?.id || "", "file-task:" + id); if (stored && typeof stored.selected === "string") gradingScope.choose(stored.selected); }, [id]);
  useEffect(() => { if (answerSheets && gradingScope) setTaskId(gradingScope.taskId); }, [gradingScope?.taskId]);
  const [options, setOptions] = useState<MatchOptions | null>(null),
    [questionIndex, setQuestionIndex] = useState(0),
    [sheetAnswer, setSheetAnswer] = useState("");
  const fileGeneration = useRef(0),
    mounted = useRef(true),
    drafts = useRef(new Map<string, string>());
  const actor = useRef(user?.id);
  actor.current = user?.id;
  const currentDoc = dataOwner === user?.id && doc?.id === id ? doc : null;
  const page =
    currentDoc?.job?.pages.find((p) => p.id === pageId) ??
    currentDoc?.job?.pages[0];
  const prefix = `chemai:materials:${user?.id}:`;
  const stored = (pid: string) => {
    if (drafts.current.has(pid)) return drafts.current.get(pid);
    try {
      return sessionStorage.getItem(prefix + pid) ?? undefined;
    } catch {
      return undefined;
    }
  };
  const remember = (pid: string, value: string) => {
    drafts.current.set(pid, value);
    try {
      sessionStorage.setItem(prefix + pid, value);
    } catch {
      /* Keep the in-memory edit. */
    }
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      fileGeneration.current++;
    };
  }, []);
  useEffect(() => {
    if (formOwner.current === user?.id) return;
    formOwner.current = user?.id;
    drafts.current.clear();
    candidateInputs.current.clear();
    setSamples([]);
    setPending(null);
    setData("");
    setFilename("");
    setText("");
    setDraftTitle("");
    setStem("");
    setAnswer("");
    setAnalysis("");
    setSheetAnswer("");
    setBusy(false);
    setReading(false);
    setMessage("");
    setRefreshNeeded(false);
    fileGeneration.current++;
  }, [user?.id]);
  useEffect(() => {
    if (user?.role !== "teacher") return;
    const controller = new AbortController();
    Promise.all([
      api<{ items: Material[] }>(
        "/teacher/materials",
        undefined,
        controller.signal,
      ),
      id
        ? api<Material>(
            "/teacher/materials/" + id,
            undefined,
            controller.signal,
          )
        : Promise.resolve(null),
    ])
      .then(([list, detail]) => {
        if (!controller.signal.aborted) {
          setItems(list.items);
          setDoc(detail);
          setDataOwner(user.id);
          setRefreshNeeded(false);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setMessage(describe(e));
          setRefreshNeeded(true);
          if (e instanceof ApiError && [401, 403, 404].includes(e.status))
            setDoc(null);
        }
      });
    return () => controller.abort();
  }, [id, refresh, user?.id, user?.role]);
  useEffect(() => {
    if (page)
      setText(
        stored(page.id) ??
          (page.correction_version ? page.corrected_text : page.original_text),
      );
    // The saved server version refreshes only if there is no local edit to preserve.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.id, page?.correction_version, page?.original_text]);
  useEffect(() => {
    if (currentDoc?.purpose !== "answer_sheet" || user?.role !== "teacher")
      return;
    const controller = new AbortController();
    api<{ items: { id: string; snapshot: { title: string } }[] }>(
      "/teacher/publications",
      undefined,
      controller.signal,
    )
      .then((x) => {
        if (!controller.signal.aborted) setTasks(x.items);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setMessage(describe(e));
      });
    return () => controller.abort();
  }, [currentDoc?.id, currentDoc?.purpose, user?.role]);
  useEffect(() => {
    setOptions(null);
    setStudentId("");
    setAttemptId("");
    setQuestionIndex(0);
    if (!taskId || !currentDoc || user?.role !== "teacher") return;
    const controller = new AbortController();
    api<MatchOptions>(
      `/teacher/materials/${currentDoc.id}/matching-options?task_id=${encodeURIComponent(taskId)}`,
      undefined,
      controller.signal,
    )
      .then((x) => {
        if (!controller.signal.aborted) setOptions(x);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setMessage(describe(e));
      });
    return () => controller.abort();
  }, [taskId, currentDoc?.id, user?.role]);

  useEffect(() => {
    if (user?.role !== "teacher" || id) return;
    const controller = new AbortController();
    api<{ items: { id: string; label: string }[] }>(
      "/teacher/material-samples",
      undefined,
      controller.signal,
    )
      .then((x) => {
        if (!controller.signal.aborted) setSamples(x.items);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [id, user?.id, user?.role]);
  useEffect(() => {
    const value = page ? candidateInputs.current.get(page.id) || readWorkspaceDraft<{ title: string; stem: string; answer: string; analysis: string }>(user?.id || "", "material-candidate:" + page.id) : undefined;
    setDraftTitle(value?.title ?? "");
    setStem(value?.stem ?? "");
    setAnswer(value?.answer ?? "");
    setAnalysis(value?.analysis ?? "");
  }, [page?.id]);
  useEffect(() => {
    setHistoryJob(null);
  }, [id, user?.id]);
  useEffect(() => { if (!id || !answerSheets) return; const stored = readWorkspaceDraft<{ studentId: string; attemptId: string; questionIndex: number; sheetAnswer: string }>(user?.id || "", mappingKey); setStudentId(stored?.studentId || ""); setAttemptId(stored?.attemptId || ""); setQuestionIndex(stored?.questionIndex || 0); setSheetAnswer(stored?.sheetAnswer || ""); setMappingLoaded(mappingKey); }, [mappingKey]);
  useEffect(() => { if (id && answerSheets && mappingLoaded === mappingKey && user) try { writeWorkspaceDraft(user.id, mappingKey, { studentId, attemptId, questionIndex, sheetAnswer }); } catch { /* Keep active input. */ } }, [mappingLoaded, mappingKey, studentId, attemptId, questionIndex, sheetAnswer]);
  useEffect(() => {
    if (!user || id || answerSheets) return;
    const mine = fileGeneration.current; let active = true;
    void getWorkspaceFile(user.id, "question-material-selected").then(file => {
      if (!file || !active || mine !== fileGeneration.current) return;
      setReading(true); const reader = new FileReader(); reader.onload = () => { if (active && mine === fileGeneration.current) { const meta = readWorkspaceDraft<{ filename: string }>(user.id, "question-material-selected"); setFilename(meta?.filename || "课程资料.pdf"); setData(String(reader.result).split(",")[1] || ""); setReading(false); } }; reader.onerror = () => { if (active) { setReading(false); setMessage("原文件读取失败，请重新选择。"); } }; reader.readAsDataURL(file);
    }).catch(() => {});
    return () => { active = false; };
  }, [user?.id, id, answerSheets]);
  if (user?.role !== "teacher")
    return (
      <main>
        <h1>资料与识别仅供教师使用</h1>
      </main>
    );

  const updateCandidate = (
    field: "title" | "stem" | "answer" | "analysis",
    value: string,
  ) => {
    if (!page) return;
    const previous = candidateInputs.current.get(page.id) ?? {
      title: draftTitle,
      stem,
      answer,
      analysis,
    };
    candidateInputs.current.set(page.id, { ...previous, [field]: value });
    try { writeWorkspaceDraft(user.id, "material-candidate:" + page.id, { ...previous, [field]: value }); } catch { /* Keep current input. */ }
    if (field === "title") setDraftTitle(value);
    if (field === "stem") setStem(value);
    if (field === "answer") setAnswer(value);
    if (field === "analysis") setAnalysis(value);
  };
  const reload = () => setRefresh((x) => x + 1);
  const viewHistory = async (identifier: string) => {
    const owner = user.id;
    setBusy(true);
    try {
      const result = await api<Job>("/teacher/material-jobs/" + identifier);
      if (mounted.current && actor.current === owner) setHistoryJob(result);
    } catch (e) {
      if (mounted.current && actor.current === owner) setMessage(describe(e));
    } finally {
      if (mounted.current && actor.current === owner) setBusy(false);
    }
  };
  const accept = async (result: Result, intent: Pending) => {
    if (!answerSheets && intent.path === "/teacher/materials" && result.file_id) void removeWorkspaceFile(user.id, "question-material-selected").catch(() => {});
    if (answerSheets && intent.path === "/teacher/materials" && result.job_id) {
      const owner = user.id;
      try {
        await api(`/teacher/material-jobs/${result.job_id}/process`, {});
      } catch {
        /* Original is preserved; detail offers manual status lookup. */
      }
      if (!mounted.current || actor.current !== owner) return;
    }
    if (intent.correctionPage) {
      drafts.current.delete(intent.correctionPage);
      try {
        sessionStorage.removeItem(prefix + intent.correctionPage);
      } catch {
        /* Not required for save. */
      }
    }
    setPending(null);
    setMessage("已保存。原文件、识别结果和历史版本均保留。");
    if (result.attempt_id) navigate("/teacher/grading/" + result.attempt_id);
    else if (result.question_id)
      navigate("/teacher/questions/" + result.question_id);
    else if (!id) navigate(materialBase + "/" + result.file_id);
    reload();
  };
  const send = async (intent: Pending) => {
    setBusy(true);
    setMessage("");
    const owner = user.id;
    try {
      const result = await api<Result>(intent.path, intent.body);
      if (mounted.current && actor.current === owner)
        await accept(result, intent);
    } catch (e) {
      if (mounted.current && actor.current === owner) {
        setMessage(describe(e));
        setRefreshNeeded(true);
        if (e instanceof ApiError && (e.status === 0 || e.status >= 500))
          setPending(intent);
        else setPending(null);
      }
    } finally {
      if (mounted.current && actor.current === owner) setBusy(false);
    }
  };
  const perform = (path: string, body: object, correctionPage?: string) =>
    send({
      path,
      body: { ...body, request_key: crypto.randomUUID() },
      correctionPage,
    });
  const resolve = async () => {
    if (!pending) return;
    setBusy(true);
    const owner = user.id;
    try {
      const result = await api<Result>(
        "/teacher/materials/operations/" + pending.body.request_key,
      );
      if (mounted.current && actor.current === owner)
        await accept(result, pending);
    } catch (e) {
      if (mounted.current && actor.current === owner) setMessage(describe(e));
    } finally {
      if (mounted.current && actor.current === owner) setBusy(false);
    }
  };
  const process = async () => {
    if (!currentDoc?.job) return;
    setBusy(true);
    setMessage("");
    const owner = user.id;
    try {
      await api(`/teacher/material-jobs/${currentDoc.job.id}/process`, {});
      if (mounted.current && actor.current === owner)
        setMessage("本地处理已结束，请核对原图与文字。");
    } catch (e) {
      if (mounted.current && actor.current === owner)
        setMessage(describe(e) + " 请刷新资料查询任务状态，当前校正输入保留。");
    } finally {
      if (mounted.current && actor.current === owner) {
        setBusy(false);
        reload();
      }
    }
  };
  const chooseFile = (file?: File) => {
    const generation = ++fileGeneration.current;
    setData("");
    setFilename("");
    setMessage("");
    if (!file) {
      if (!answerSheets) void removeWorkspaceFile(user.id, "question-material-selected").catch(() => {});
      setReading(false);
      return;
    }
    if (
      file.size === 0 ||
      file.size > 5 * 1024 * 1024 ||
      !/\.(png|jpe?g|pdf)$/i.test(file.name)
    ) {
      setReading(false);
      setMessage("请选择不超过5MiB的PNG、JPEG或PDF文件。");
      return;
    }
    if (!answerSheets) { void saveWorkspaceFile(user.id, "question-material-selected", file).catch(() => setMessage("文件暂未保留，请勿切换页面。")); try { writeWorkspaceDraft(user.id, "question-material-selected", { filename: file.name }); } catch { /* Retain the active file. */ } }
    setReading(true);
    const reader = new FileReader();
    reader.onload = () => {
      if (mounted.current && generation === fileGeneration.current) {
        setFilename(file.name);
        setData(String(reader.result).split(",")[1] ?? "");
        setReading(false);
      }
    };
    reader.onerror = () => {
      if (generation === fileGeneration.current) {
        setReading(false);
        setMessage("文件读取失败，请重新选择。");
      }
    };
    reader.readAsDataURL(file);
  };
  const frozen = busy || Boolean(pending);
  return (
    <main className="teaching-content materials">
      <div className="content-row">
        <div>
          <p className="eyebrow">PRIVATE MATERIALS</p>
          {answerSheets ? <h2 className="section-heading">上传与校正答题卡</h2> : <h1>资料与识别</h1>}
        </div>
        <Link
          to={answerSheets ? "/teacher/grading/online" : "/teacher/questions"}
        >
          {answerSheets ? "查看已录入答卷" : "返回题库"}
        </Link>
      </div>
      {answerSheets && (
        <ol className="paper-steps" aria-label="纸质判卷流程">
          <li>上传原图</li>
          <li>识别与校正</li>
          <li>匹配学生与题号</li>
          <li>确认纸质录入</li>
          <li>AI判卷与复核发布</li>
        </ol>
      )}
      {message && (
        <p role="status" className="material-notice">
          {message}
        </p>
      )}
      {pending && (
        <div className="material-notice" role="alert">
          <p>
            操作结果尚未确认，输入已保留。请先查询，避免创建重复资料或版本。
          </p>
          <div className="content-actions">
            <button disabled={busy} onClick={resolve}>
              查询该操作结果
            </button>
            <button disabled={busy} onClick={() => send(pending)}>
              使用同一操作重试
            </button>
          </div>
        </div>
      )}
      {!id ? (
        <>
          {refreshNeeded && <button onClick={reload} disabled={busy}>重新读取资料</button>}
          {samples.length > 0 && purpose === "question_material" && (
            <section className="card">
              <h2>已有课程原页</h2>
              <p>
                含参考答案，仅教师可见。导入并明确复用此前真实识别结果，本次不发起云调用。
              </p>
              <div className="content-actions">
                {samples.map((sample) => (
                  <button
                    key={sample.id}
                    disabled={frozen}
                    onClick={() =>
                      perform("/teacher/material-samples/" + sample.id, {})
                    }
                  >
                    {sample.label} · 导入并复用识别
                  </button>
                ))}
              </div>
            </section>
          )}
          <form
            className="card"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void perform("/teacher/materials", {
                filename,
                purpose,
                data_base64: data,
              });
            }}
          >
            <h2>{answerSheets ? "选择学生答题卡" : "保存私有资料"}</h2>
            <p>
              支持PNG、JPEG及不超过10页的PDF，单文件最多5MiB。上传后先做本地提取，不自动调用云服务。
            </p>
            <fieldset disabled={frozen} className="content-work">
              {!answerSheets && (
                <>
                  <label>
                    资料用途
                    <select
                      aria-label="资料用途"
                      value={purpose}
                      onChange={(e) => setPurpose(e.target.value)}
                    >
                      {!answerSheets && (
                        <option value="question_material">题库资料</option>
                      )}
                      <option value="answer_sheet">学生答题卡</option>
                    </select>
                  </label>
                </>
              )}
              <FileDropZone
                disabled={frozen || reading}
                onSelect={chooseFile}
              />
              {data && (
                <div className="upload-selection">
                  <p>{filename} · 尚未上传</p>
                  {/\.(png|jpe?g)$/i.test(filename) && (
                    <img
                      alt="所选答题卡预览"
                      src={`data:image/${/\.png$/i.test(filename) ? "png" : "jpeg"};base64,${data}`}
                    />
                  )}
                  <button type="button" onClick={() => chooseFile()}>
                    移除所选文件
                  </button>
                </div>
              )}
              <button className="primary" disabled={!data || reading}>
                {reading
                  ? "正在读取文件…"
                  : answerSheets
                    ? "上传答题卡"
                    : "保存资料"}
              </button>
            </fieldset>
          </form>
          <div className="question-list">
            {(dataOwner === user.id ? items : [])
              .filter(
                (item) => !answerSheets || item.purpose === "answer_sheet",
              )
              .map((item) => (
                <Link
                  className="card question-card"
                  key={item.id}
                  to={materialBase + "/" + item.id}
                >
                  <h2>{item.name}</h2>
                  <p>
                    {item.purpose === "answer_sheet"
                      ? "学生答题卡"
                      : "题库资料"}{" "}
                    · {item.page_count}页 · {states[item.state] ?? item.state}
                  </p>
                </Link>
              ))}
          </div>
          {items.length === 0 && (
            <p>尚无私有资料，可从上方选择已有课程文件。</p>
          )}
        </>
      ) : !currentDoc ? (
        refreshNeeded ? (
          <button onClick={reload} disabled={busy}>重新读取资料</button>
        ) : <p role="status">正在读取资料…</p>
      ) : (
        <>
          <div className="card">
            <div className="content-row">
              <h2>{currentDoc.name}</h2>
            </div>
            <p>
              {currentDoc.purpose === "answer_sheet"
                ? "学生答题卡"
                : "题库资料"}{" "}
              · 处理版本{currentDoc.version} ·{" "}
              {states[currentDoc.state] ?? currentDoc.state}
            </p>
            <div className="content-actions">
              <a
                href={currentDoc.original_url}
                target="_blank"
                rel="noreferrer"
              >
                打开原文件
              </a>
              {(refreshNeeded || ["failed", "unknown", "stale"].includes(currentDoc.job?.state ?? "")) && (
                <button onClick={reload} disabled={busy}>
                  刷新资料（保留输入）
                </button>
              )}
              {currentDoc.job?.state === "queued" && (
                <button className="primary" disabled={frozen} onClick={process}>
                  本地提取文字与预览
                </button>
              )}
              {currentDoc.reusable_ocr &&
                currentDoc.job &&
                !["queued", "running"].includes(currentDoc.job.state) && (
                  <button
                    disabled={frozen}
                    onClick={() =>
                      perform(`/teacher/materials/${currentDoc.id}/jobs`, {
                        expected_file_version: currentDoc.version,
                        kind: "reuse_ocr",
                      })
                    }
                  >
                    准备复用已验证的课程OCR
                  </button>
                )}
              {currentDoc.job &&
                !["queued", "running"].includes(currentDoc.job.state) && (
                  <button
                    disabled={frozen}
                    onClick={() =>
                      perform(`/teacher/materials/${currentDoc.id}/jobs`, {
                        expected_file_version: currentDoc.version,
                        kind: "extract",
                      })
                    }
                  >
                    重新提取并保留旧版本
                  </button>
                )}
            </div>
            {["waiting_ocr", "partial"].includes(currentDoc.state) && (
              <p className="material-notice">
                尚未识别的图片可先手动录入，也可在下方选择云识别范围。课程结果复用会明确标记来源。
              </p>
            )}
            {currentDoc.job?.error_code && (
              <p role="alert">
                处理未完成：{currentDoc.job.error_code}
                。已有成功页面及校正仍保留，请先核对记录。
              </p>
            )}
          </div>
          {currentDoc.job && (
            <MaterialOCR
              key={user.id + currentDoc.id}
              fileId={currentDoc.id}
              version={currentDoc.version}
              pages={currentDoc.job.pages}
              disabled={frozen}
              onFinished={reload}
            />
          )}
          {currentDoc.job && (
            <div
              className="content-actions material-pages"
              aria-label="资料页导航"
            >
              {currentDoc.job.pages.map((p) => (
                <button
                  key={p.id}
                  aria-pressed={page?.id === p.id}
                  onClick={() => setPageId(p.id)}
                >
                  第{p.page_no}页{p.correction_version ? " · 已校正" : ""}
                </button>
              ))}
            </div>
          )}
          {page && (
            <section key={page.id}>
              <div className="material-compare">
                <div className="card">
                  <h2>第{page.page_no}页原图</h2>
                  {!["pending", "processing"].includes(page.state) ||
                  currentDoc.media_type.startsWith("image/") ? (
                    <OriginalImage key={page.id + page.image_url} src={page.image_url} original={currentDoc.original_url} alt={`第${page.page_no}页原图，仅教师可见`}/>
                  ) : (
                    <p>本地处理完成后显示页面预览。</p>
                  )}
                </div>
                <div className="card">
                  <h2>校正文字</h2>
                  <p>
                    {page.engine === "baidu_accurate_basic_reused"
                      ? "复用此前真实百度高精度结果，本次未发起云调用。"
                      : page.engine === "pdf_text"
                        ? "从PDF文字层提取；公式与上下标仍需核对。"
                        : "尚无已完成的识别结果，可对照原图手动录入。"}
                  </p>
                  {page.provenance.source_record && (
                    <p>
                      来源为此前获准的课程页识别记录，仍需对照原图核对公式。
                    </p>
                  )}
                  <fieldset
                    disabled={
                      frozen || ["pending", "processing"].includes(page.state)
                    }
                    className="content-work"
                  >
                    <label>
                      对照原图校正
                      <textarea
                        aria-label="对照原图校正"
                        rows={16}
                        value={text}
                        onChange={(e) => {
                          setText(e.target.value);
                          remember(page.id, e.target.value);
                        }}
                        maxLength={100000}
                      />
                    </label>
                    <button
                      className="primary"
                      onClick={() =>
                        perform(
                          `/teacher/material-pages/${page.id}/corrections`,
                          {
                            expected_file_version: currentDoc.version,
                            expected_version: page.correction_version,
                            content: text,
                          },
                          page.id,
                        )
                      }
                    >
                      保存校正版本
                    </button>
                  </fieldset>
                  <p>
                    保存校正不修改原识别文字，也不等于发布题目或提交学生作答。
                  </p>
                  <details>
                    <summary>原始提取/识别文字</summary>
                    <pre className="material-raw">
                      {page.original_text || "尚未识别"}
                    </pre>
                  </details>
                  {page.correction_history.length > 0 && (
                    <details>
                      <summary>校正历史</summary>
                      {page.correction_history.map((x) => (
                        <details key={x.version}>
                          <summary>校正版本{x.version}</summary>
                          <pre className="material-raw">{x.content}</pre>
                        </details>
                      ))}
                    </details>
                  )}
                </div>
              </div>
              {page.correction_version > 0 &&
                (currentDoc.purpose === "question_material" ? (
                  <form
                    className="card"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void perform(
                        `/teacher/material-pages/${page.id}/question-draft`,
                        {
                          expected_file_version: currentDoc.version,
                          correction_version: page.correction_version,
                          content: {
                            title: draftTitle,
                            question_type: "short_answer",
                            stem,
                            answer,
                            analysis,
                          },
                        },
                      );
                    }}
                  >
                    <h2>从已保存校正创建题目候选</h2>
                    <p>
                      分别填写题干与参考答案，避免把原页解析混入学生题干。创建后可在题库继续编辑题型与选项，核对后再确认。
                    </p>
                    <fieldset disabled={frozen} className="content-work">
                      <label>
                        题目名称
                        <input
                          required
                          maxLength={120}
                          value={draftTitle}
                          onChange={(e) =>
                            updateCandidate("title", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        仅题干
                        <textarea
                          aria-label="仅题干"
                          required
                          value={stem}
                          onChange={(e) =>
                            updateCandidate("stem", e.target.value)
                          }
                          maxLength={20000}
                        />
                      </label>
                      <label>
                        参考答案
                        <textarea
                          aria-label="参考答案"
                          required
                          value={answer}
                          onChange={(e) =>
                            updateCandidate("answer", e.target.value)
                          }
                          maxLength={10000}
                        />
                      </label>
                      <label>
                        答案依据
                        <textarea
                          aria-label="答案依据"
                          required
                          value={analysis}
                          onChange={(e) =>
                            updateCandidate("analysis", e.target.value)
                          }
                          maxLength={20000}
                        />
                      </label>
                      <button className="primary">创建题目草稿</button>
                    </fieldset>
                  </form>
                ) : gradingScope?.paper ? (
                  <ManualPaperReview key={currentDoc.id + gradingScope.paper.id} fileId={currentDoc.id} sourceVersion={currentDoc.version} sourceText={page.corrected_text || page.original_text || ""}/>
                ) : (
                  <form
                    className="card"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const old = currentDoc.mappings[0];
                      const item = {
                        question_index: questionIndex,
                        page_id: page.id,
                        correction_version: page.correction_version,
                        answer_text: sheetAnswer,
                      };
                      const prior =
                        old?.input_version === currentDoc.version &&
                        old.task_id === taskId &&
                        old.student_id === studentId &&
                        old.attempt_id === (attemptId || null)
                          ? old.items.filter(
                              (x) => x.question_index !== questionIndex,
                            )
                          : [];
                      void perform(
                        `/teacher/materials/${currentDoc.id}/sheet-mapping`,
                        {
                          expected_file_version: currentDoc.version,
                          expected_version: old?.version ?? 0,
                          task_id: taskId,
                          student_id: studentId,
                          attempt_id: attemptId || null,
                          items: [...prior, item],
                        },
                      );
                    }}
                  >
                    <h2>匹配答题卡来源</h2>
                    <p>
                      逐题匹配学生、任务与原图校正版本；保存匹配不改变作答。全部题号完成后，在下方预览并明确确认纸质录入。
                    </p>
                    <fieldset disabled={frozen} className="content-work">
                      <label>
                        已发布任务
                        <select
                          aria-label="已发布任务"
                          required
                          value={taskId}
                          onChange={(e) => { setTaskId(e.target.value); gradingScope?.choose(e.target.value); }}
                        >
                          <option value="">请选择任务</option>
                          {tasks.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.snapshot.title}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        学生
                        <select
                          aria-label="学生"
                          required
                          value={studentId}
                          onChange={(e) => {
                            setStudentId(e.target.value);
                            setAttemptId("");
                          }}
                        >
                          <option value="">请选择学生</option>
                          {options?.students.map((s) => (
                            <option key={s.id} value={s.id}>
                              {personName(s.display_name)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        作答轮次
                        <select
                          aria-label="作答轮次"
                          value={attemptId}
                          onChange={(e) => setAttemptId(e.target.value)}
                        >
                          <option value="">未指定轮次，仅保留独立来源</option>
                          {options?.students
                            .find((s) => s.id === studentId)
                            ?.attempts.map((a) => (
                              <option
                                key={a.id}
                                value={a.id}
                                disabled={a.state === "submitted"}
                              >
                                第{a.round_no}轮 ·{" "}
                                {a.state === "submitted"
                                  ? "已提交，不覆盖"
                                  : "草稿"}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        题号
                        <select
                          aria-label="题号"
                          value={questionIndex}
                          onChange={(e) =>
                            setQuestionIndex(Number(e.target.value))
                          }
                        >
                          {options?.questions.map((q) => (
                            <option key={q.index} value={q.index}>
                              第{q.index + 1}题 · {q.title}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        该题识别/校正后的作答
                        <textarea
                          aria-label="该题识别/校正后的作答"
                          value={sheetAnswer}
                          onChange={(e) => setSheetAnswer(e.target.value)}
                          maxLength={10000}
                        />
                      </label>
                      <button
                        className="primary"
                        disabled={
                          !taskId || !studentId || !options?.questions.length
                        }
                      >
                        保存匹配来源
                      </button>
                    </fieldset>
                    {currentDoc.mappings.length > 0 && (
                      <p>
                        已保留{currentDoc.mappings.length}
                        个匹配版本。匹配本身不录入作答、不发布成绩。
                      </p>
                    )}
                  </form>
                ))}
            </section>
          )}
          {currentDoc.purpose === "answer_sheet" && !historyJob && !gradingScope?.paper && (
            <PaperConfirmation
              fileId={currentDoc.id}
              version={currentDoc.version}
              mappingVersion={currentDoc.mappings[0]?.version ?? 0}
              disabled={frozen}
              confirm={(body) =>
                void perform(
                  `/teacher/materials/${currentDoc.id}/paper-confirm`,
                  body,
                )
              }
            />
          )}
          {currentDoc.job_history.length > 0 && (
            <details className="card">
              <summary>处理历史（保留原版本）</summary>
              {currentDoc.job_history.map((j) => (
                <p key={j.id}>
                  处理版本{j.input_version} · {states[j.state] ?? j.state} ·{" "}
                  <button disabled={busy} onClick={() => viewHistory(j.id)}>
                    查看处理版本{j.input_version}
                  </button>
                </p>
              ))}
              {historyJob && (
                <section
                  aria-label={
                    "处理版本" + historyJob.input_version + "只读记录"
                  }
                >
                  <h3>处理版本{historyJob.input_version} · 只读记录</h3>
                  {historyJob.pages.map((p) => (
                    <details key={p.id}>
                      <summary>
                        第{p.page_no}页 · {states[p.state] ?? p.state}
                      </summary>
                      <h4>原始提取/识别文字</h4>
                      <pre className="material-raw">
                        {p.original_text || "尚未识别"}
                      </pre>
                      {p.correction_history.map((c) => (
                        <details key={c.version}>
                          <summary>校正版本{c.version}</summary>
                          <pre className="material-raw">{c.content}</pre>
                        </details>
                      ))}
                    </details>
                  ))}
                </section>
              )}
            </details>
          )}
        </>
      )}
    </main>
  );
}
