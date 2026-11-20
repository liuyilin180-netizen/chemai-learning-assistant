import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, describe } from "./api";
import { personName } from "./presentation";

type Preview = {
  file_version: number;
  mapping_version: number;
  preview_digest: string;
  task_title: string;
  student_name: string;
  recorded?: boolean;
  attempt_id?: string;
  items: {
    index: number;
    title: string;
    answer: string;
    reference: string;
    maximum: number | null;
  }[];
};

export function PaperConfirmation({
  fileId,
  version,
  mappingVersion,
  disabled,
  confirm,
}: {
  fileId: string;
  version: number;
  mappingVersion: number;
  disabled: boolean;
  confirm: (body: object) => void;
}) {
  const [view, setView] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [accepted, setAccepted] = useState(false);
  useEffect(() => {
    setView(null);
    setAccepted(false);
    setError("");
  }, [fileId, version, mappingVersion]);
  useEffect(() => {
    if (!busy) return;
    const controller = new AbortController();
    void api<Preview>(
      `/teacher/materials/${fileId}/paper-preview`,
      undefined,
      controller.signal,
    )
      .then((x) => {
        if (!controller.signal.aborted) setView(x);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(describe(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [busy, fileId, version, mappingVersion]);
  return (
    <section className="card paper-confirmation">
      <h2>确认纸质答卷并进入判卷</h2>
      <p>
        先逐题保存匹配，空白题也要明确记录。确认后以“教师录入纸质答卷”保存原答，随后进入AI判卷；已有线上草稿或提交不会被覆盖。
      </p>
      <button
        disabled={disabled || busy}
        onClick={() => {
          setError("");
          setAccepted(false);
          setBusy(true);
        }}
      >
        预览全卷匹配与评分依据
      </button>
      {error && <p role="alert">{error}</p>}
      {view?.recorded ? (
        <Link
          className="button primary"
          to={`/teacher/grading/${view.attempt_id}`}
        >
          查看原纸质答卷判卷记录
        </Link>
      ) : (
        view && (
          <>
            <h3>
              {view.task_title} · {personName(view.student_name)}
            </h3>
            {view.items.map((x) => (
              <div className="paper-answer" key={x.index}>
                <b>
                  第{x.index + 1}题 · {x.title}
                </b>
                <p>纸面作答：{x.answer || "（已核对，未作答）"}</p>
                <p>
                  参考：{x.reference} ·{" "}
                  {x.maximum === null ? "无数值分值" : `满分${x.maximum}分`}
                </p>
              </div>
            ))}
            <label className="example-check">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
              />
              我已逐题核对学生、任务、原图、校正文字及空白题，确认录入纸质答卷。
            </label>
            <button
              className="primary"
              disabled={disabled || !accepted}
              onClick={() =>
                confirm({
                  expected_file_version: view.file_version,
                  mapping_version: view.mapping_version,
                  preview_digest: view.preview_digest,
                  confirm_complete: true,
                })
              }
            >
              确认录入并进入判卷
            </button>
            <p>此步骤不调用模型、不发布成绩，不消费学生重做机会。</p>
          </>
        )
      )}
    </section>
  );
}
