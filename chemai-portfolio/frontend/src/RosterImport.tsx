import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { api, ApiError, describe } from "./api";
import { useAuth } from "./auth";
import { useRosterData } from "./roster-api";
import { Feedback, Modal } from "./roster-ui";
import type { Candidate, Classroom, ImportResult, Recovery } from "./roster-types";
import { statusNames } from "./roster-types";
import { canonicalCsv, defaultColumns, readRosterFile, type FileRows } from "./roster-file";
import { personName, classroomName } from "./presentation";
export function ImportDialog({
  mode,
  classes,
  classesKnown,
  initialClass,
  recovery,
  remember,
  onSaved,
  onClose,
}: {
  mode: "csv" | "single" | "recovery";
  classes: Classroom[];
  classesKnown: boolean;
  initialClass: string;
  recovery: Recovery | null;
  remember: (x: Recovery | null) => void;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const [classId, setClassId] = useState(
      recovery?.class_id || initialClass || classes[0]?.id || "",
    ),
    [candidate, setCandidate] = useState(""),
    [csvText, setCsvText] = useState(""),
    [filename, setFilename] = useState(""),
    [error, setError] = useState("");
  const [fileRows, setFileRows] = useState<FileRows | null>(null);
  const [columns, setColumns] = useState({ number: -1, name: -1 });
  const [reading, setReading] = useState(false), [repairing, setRepairing] = useState(false);
  useEffect(() => {
    try { setCsvText(fileRows ? canonicalCsv(fileRows.rows, columns.number, columns.name) : ""); }
    catch { setCsvText(""); }
  }, [fileRows, columns]);
  const [op, setOp] = useState<ImportResult | null>(null),
    [pending, setPending] = useState<Recovery | null>(
      mode === "recovery" ? recovery : null,
    );
  const [phase, setPhase] = useState<"choose" | "unknown" | "record">(
      mode === "recovery" ? "unknown" : "choose",
    ),
    [busy, setBusy] = useState(false);
  const mounted = useRef(true),
    generation = useRef(0),
    owner = user!.id;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, []);
  const choices = useRosterData<{ items: Candidate[] }>(
    "/teacher/classes/" + encodeURIComponent(classId) + "/candidates",
  );
  useEffect(() => {
    if (classesKnown && classId && !classes.some((c) => c.id === classId)) {
      generation.current++;
      setBusy(false);
      setOp(null);
      setCandidate("");
      setPhase("unknown");
      setError("该班级教学权限已变化，请核对当前授权后再操作");
    }
  }, [classesKnown, classes, classId]);
  function validResponse(mine: number) {
    return mounted.current && mine === generation.current;
  }
  async function readFile(file: File | undefined) {
    if (!file) return;
    setError("");
    setCsvText("");
    setFilename(file.name);
    const mine = ++generation.current;
    setFileRows(null); setReading(true); setRepairing(false);
    try {
      const rows = await readRosterFile(file);
      if (validResponse(mine)) { setFileRows(rows); setColumns(defaultColumns(rows.headers)); }
    } catch (e) {
      if (validResponse(mine)) setError(describe(e));
    } finally { if (validResponse(mine)) setReading(false); }
  }

  async function prepare() {
    if (busy || reading) return;
    let content = csvText,
      name = filename.replace(/\.xlsx$/i, ".csv");
    if (mode === "single") {
      const selected = choices.data?.items.find((s) => s.id === candidate);
      if (!selected) {
        setError("请选择一个已有学生");
        return;
      }
      content =
        "student_number,name\n" +
        selected.student_number +
        "," +
        '"' +
        selected.display_name.replaceAll('"', '""') +
        '"\n';
      name = "single-student.csv";
    }
    if (!classId || !content) {
      setError("请选择班级和有效CSV文件");
      return;
    }
    const ref = pending ?? {
      request_key: crypto.randomUUID(),
      class_id: classId,
    };
    setPending(ref);
    remember(ref);
    setBusy(true);
    setError("");
    const mine = ++generation.current;
    try {
      const result = await api<ImportResult>(
        "/teacher/roster/imports/preview",
        {
          class_id: ref.class_id,
          request_key: ref.request_key,
          filename: name,
          csv_text: content,
        },
      );
      if (validResponse(mine)) {
        setOp(result);
        setPhase("record");
        const known = { ...ref, id: result.id };
        setPending(known);
        remember(known);
      }
    } catch (e) {
      if (validResponse(mine)) {
        setError(describe(e));
        if (e instanceof ApiError && e.status === 0) setPhase("unknown");
        else if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
          setOp(null);
          setPhase("unknown");
        } else if (!pending) {
          setPending(null);
          remember(null);
        }
      }
    } finally {
      if (validResponse(mine)) setBusy(false);
    }
  }
  async function recover() {
    if (!pending || busy) return;
    setBusy(true);
    setError("");
    setOp(null);
    const mine = ++generation.current;
    try {
      const result = await api<ImportResult>(
        pending.id
          ? "/teacher/roster/imports/" + pending.id
          : "/teacher/roster/imports?request_key=" +
              encodeURIComponent(pending.request_key),
      );
      if (validResponse(mine)) {
        setOp(result);
        setPhase("record");
        const known = { ...pending, id: result.id };
        setPending(known);
        remember(known);
        if (result.state === "finished") onSaved();
      }
    } catch (e) {
      if (validResponse(mine)) {
        if (e instanceof ApiError && e.status === 404 && !pending.id) {
          setPhase("choose");
          setError(
            "原请求暂未查到。请用原班级和原文件重新预览，将继续使用同一请求标识。",
          );
        } else {
          setPhase("unknown");
          setError(describe(e));
        }
      }
    } finally {
      if (validResponse(mine)) setBusy(false);
    }
  }
  async function commit() {
    if (!op || busy) return;
    setBusy(true);
    setError("");
    const mine = ++generation.current;
    try {
      const result = await api<ImportResult>(
        "/teacher/roster/imports/" + op.id + "/confirm",
        {},
      );
      if (validResponse(mine)) {
        setOp(result);
        setPhase("record");
        onSaved();
      }
    } catch (e) {
      if (validResponse(mine)) {
        setError(describe(e));
        if (e instanceof ApiError && e.status === 0) {
          setOp(null);
          setPhase("unknown");
        }
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
          setOp(null);
          setPhase("unknown");
        }
        if (e instanceof ApiError && e.status === 410)
          setOp({ ...op, expired: true });
      }
    } finally {
      if (validResponse(mine)) setBusy(false);
    }
  }
  function close() {
    generation.current++;
    if (op?.state === "finished") remember(null);
    onClose();
  }
  function newPreview() {
    setOp(null);
    setPending(null);
    remember(null);
    setPhase("choose");
    setError("");
  }
  // No names/CSV are stored in browser storage; only owner-scoped recovery identifiers.
  return (
    <Modal
      title={
        mode === "single"
          ? "加入已有学生"
          : mode === "recovery"
            ? "核对原操作"
            : "批量导入学生"
      }
      onClose={close}
    >
      <div className="import-body" data-owner={owner}>
        {error && <Feedback>{error}</Feedback>}
        {phase === "unknown" ? (
          <div className="empty">
            <h3>先核对原操作结果</h3>
            <p>当前结果未确认，查询原请求后再决定是否重试，避免重复添加。</p>
            <button
              className="primary"
              onClick={() => void recover()}
              disabled={busy}
            >
              {busy ? "正在查询…" : "查询原操作结果"}
            </button>
          </div>
        ) : phase === "choose" ? (
          <>
            <label className="form-label">
              目标班级
              <select
                value={classId}
                disabled={busy || Boolean(pending)}
                onChange={(e) => {
                  setClassId(e.target.value);
                  setCandidate("");
                  setError("");
                }}
              >
                {classes.map((c) => (
                  <option value={c.id} key={c.id}>
                    {classroomName(c.name)}
                  </option>
                ))}
              </select>
            </label>
            {mode === "single" ? (
              <label className="form-label">
                已有学生
                <select
                  value={candidate}
                  onChange={(e) => setCandidate(e.target.value)}
                  disabled={busy || choices.loading}
                >
                  <option value="">请选择获许可的学生</option>
                  {choices.data?.items.map((s) => (
                    <option key={s.id} value={s.id}>
                      {personName(s.display_name)} · {s.student_number}
                      {s.already_present ? "（已在名单）" : ""}
                    </option>
                  ))}
                </select>
                {choices.error && <Feedback>{choices.error}</Feedback>}
              </label>
            ) : (
              <>
                <label className="form-label">
                  选择名单文件
                  <input
                    aria-label="选择名单文件"
                    type="file"
                    accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    disabled={busy}
                    onChange={(e) => void readFile(e.target.files?.[0])}
                  />
                </label>
                <div className="sample-links">
                  <a href="/samples/roster-template.csv" download>
                    <Download size={15} />
                    下载空模板
                  </a>
                  <a href="/samples/roster-mixed.csv" download>
                    下载导入样本
                  </a>
                </div>
                <p className="muted">
                  支持UTF-8 CSV（256KiB内）与Excel .xlsx（5MiB内，读取首个工作表）；最多200行。先匹配字段和预览，确认后才加入。
                </p>
              </>
            )}
            {mode !== "single" && reading && <p role="status">正在读取文件…</p>}
            {mode !== "single" && fileRows && <section>
              <p>{filename} · {fileRows.rows.length}条记录</p>
              <div className="import-mapping">{[["number", "学号字段"], ["name", "姓名字段"]].map(([field, label]) => <label className="form-label" key={field}>{label}<select aria-label={label} disabled={Boolean(pending)} value={columns[field as "number" | "name"]} onChange={e => setColumns(c => ({ ...c, [field!]: Number(e.target.value) }))}><option value={-1}>请选择对应列</option>{fileRows.headers.map((h, i) => <option key={i} value={i}>{h || `第${i + 1}列`}</option>)}</select></label>)}</div>
              {!csvText && <p role="alert">请分别匹配学号和姓名字段，不能选择同一列。</p>}
              <p>文件预览（{repairing ? "修正失败行" : "前5行"}）</p><div className="import-local-preview"><table><thead><tr>{fileRows.headers.map((h, i) => <th key={i}>{h}</th>)}</tr></thead><tbody>{(repairing ? fileRows.rows : fileRows.rows.slice(0, 5)).map((row, i) => <tr key={i}>{fileRows.headers.map((_, col) => <td key={col}>{repairing ? <input aria-label={`修正第${i + 1}行${col === 0 ? "学号" : "姓名"}`} value={row[col] || ""} onChange={e => setFileRows(f => f && ({ ...f, rows: f.rows.map((r, n) => n === i ? r.map((cell, c) => c === col ? e.target.value : cell) : r) }))}/> : row[col]}</td>)}</tr>)}</tbody></table></div>
            </section>}
            <button
              className="primary"
              onClick={() => void prepare()}
              disabled={
                busy || reading || !classId || (mode === "single" ? !candidate : !csvText)
              }
            >
              {busy ? "正在校验…" : "预览名单"}
            </button>
          </>
        ) : (
          op && (
            <>
              <div className="import-overview">
                <span className="pill">
                  {op.state === "finished"
                    ? "处理完成"
                    : op.expired
                      ? "预览已过期"
                      : "预览 · 尚未加入"}
                </span>
                <p>
                  {op.filename} ·{" "}
                  {classes.find((c) => c.id === op.class_id)?.name ??
                    "目标班级"}
                </p>
                <div className="import-counts">
                  {Object.entries(op.summary).map(([s, n]) => (
                    <span key={s}>
                      {statusNames[s] ?? s} <strong>{n}</strong>
                    </span>
                  ))}
                </div>
              </div>
              <div className="roster-table-wrap">
                <table className="roster-table import-table">
                  <thead>
                    <tr>
                      <th>行</th>
                      <th>学号 / 姓名</th>
                      <th>状态与说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {op.rows.map((r) => (
                      <tr key={r.row_number}>
                        <td data-label="行">{r.row_number}</td>
                        <td data-label="学号 / 姓名">
                          {r.student_number}
                          <br />
                          {personName(r.name)}
                        </td>
                        <td data-label="状态与说明">
                          <span className={"row-status " + r.status}>
                            {statusNames[r.status] ?? r.status}
                          </span>
                          <p>{r.reason}</p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {op.state === "preview" && !op.expired ? (
                <>
                  <p className="muted">
                    只处理可加入行，其他行将明确跳过或拒绝，不会自动创建学生账号。
                  </p>
                  <button
                    className="primary"
                    disabled={busy || !op.summary.ready}
                    onClick={() => void commit()}
                  >
                    {busy
                      ? "正在确认…"
                      : `确认加入 ${op.summary.ready ?? 0} 名学生`}
                  </button>
                </>
              ) : op.state === "finished" ? (
                <p role="status" className="notice">
                  结果已保存，名单已刷新。再次查看或提交不会重复加入。
                </p>
              ) : (
                <Feedback>预览已过期，尚未加入，请重新预览。</Feedback>
              )}
              {op.state === "finished" && op.rows.some(r => ["invalid", "rejected", "duplicate"].includes(r.status)) && <button onClick={() => {
                const rows = op.rows.filter(r => ["invalid", "rejected", "duplicate"].includes(r.status)).map(r => [r.student_number, r.name]);
                newPreview(); setFileRows({ headers: ["student_number", "name"], rows }); setColumns({ number: 0, name: 1 }); setRepairing(true); setFilename("修正失败行.csv");
              }}>修正失败行</button>}
              <div className="import-bottom">
                {error && (
                  <button onClick={() => void recover()} disabled={busy}>
                    重新读取原结果
                  </button>
                )}
                <button onClick={newPreview} disabled={busy}>
                  重新选择
                </button>
              </div>
            </>
          )
        )}
      </div>
    </Modal>
  );
}
