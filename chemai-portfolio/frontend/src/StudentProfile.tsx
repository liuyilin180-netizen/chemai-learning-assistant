import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { api, describe } from "./api";
import { useAuth } from "./auth";
import { personName } from "./presentation";
import { classroomName } from "./presentation";
import type { Review } from "./learning-types";

type Summary = {
  attempts: number;
  questions: number;
  correct_rate: number | null;
  graded: number;
  streak: number;
};
export function StudentProfile({
  hidden,
}: {
  hidden: boolean;
  busy: boolean;
  error: string;
  logout: () => void;
}) {
  const { user } = useAuth();
  const [profile, setProfile] = useState<{ student_number?: string; classes?: { id: string; name: string }[] } | null>(
    null,
  );
  const [stats, setStats] = useState<Summary | null>(null),
    [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [due, setDue] = useState<number | null>(null), [reviewError, setReviewError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setStats(null);
    setProfile(null);
    setLoadError("");
    setDue(null); setReviewError("");
    void api<{ items: Review[]; counts?: { due: number } }>("/student/reviews", undefined, controller.signal)
      .then(x => { if (!controller.signal.aborted) setDue(x.counts?.due ?? (x.items || []).filter(row => row.can_complete).length); })
      .catch(e => { if (!controller.signal.aborted) setReviewError(describe(e)); });
    void Promise.all([
      api<Summary>("/student/learning-summary", undefined, controller.signal),
      api<{ student_number?: string; classes?: { id: string; name: string }[] }>(
        "/student/profile",
        undefined,
        controller.signal,
      ),
    ])
      .then(([x, p]) => {
        if (!controller.signal.aborted) {
          setStats(x);
          setProfile(p);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setLoadError(describe(e));
      });
    return () => controller.abort();
  }, [user?.id, retry]);
  return (
    <main className="student-profile">
      <h1>个人中心</h1>
      {!hidden && (
        <section className="profile-identity">
          <div>
            <h2>{personName(user?.display_name)}</h2>
            <p>{profile ? profile.classes?.length ? profile.classes.map(x => classroomName(x.name)).join("、") : "暂无班级信息" : loadError ? "班级信息暂不可用" : "正在读取班级…"}</p>
            <p>学号 {profile?.student_number || "—"}</p>
          </div>
          <Link className="button" to="/student/preferences" state={{ returnTo: "/student/settings" }}>
            个人设置
          </Link>
        </section>
      )}
      {!hidden && (
        <>
          <h2 className="section-title">学情指标看板</h2>
          {loadError ? (
            <section className="panel">
              <p role="alert">{loadError}</p>
              <button onClick={() => setRetry((x) => x + 1)}>
                重新读取统计
              </button>
            </section>
          ) : (
            <div className="student-metric-grid">
              {[
                ["练习次数", stats ? `${stats.attempts}次` : "—"],
                [
                  "平均正确率",
                  stats?.correct_rate == null ? "—" : `${stats.correct_rate}%`,
                ],
                ["连续学习", stats ? `${stats.streak}天` : "—"],
                ["累计题量", stats ? `${stats.questions}题` : "—"],
              ].map(([name, value]) => (
                <section key={name}>
                  <small>{name}</small>
                  <strong>{value}</strong>
                  {name === "平均正确率" && stats?.correct_rate == null && (
                    <small>暂无已判定题目</small>
                  )}
                </section>
              ))}
            </div>
          )}
          <p className="student-metrics-note">
            统计当前授权的已提交记录；正确率仅使用正式发布的判定，纸质录入不计线上学习天数。
          </p>
          <section className="profile-focus">
            <h2>近期学习关注</h2>
            <p>从已保存的错题与到期复习开始，先说明思路，再核对条件。</p>
          </section>
          <div className="profile-card-links">
            {[
              ["学习报告", "查看个人作答、知识点与学习建议", "report"],
              ["学习计划", "查看本周安排，调整个人计划", "plan"],
              ["复习中心", due === null ? reviewError ? "到期数量暂不可用" : "正在读取到期数量…" : `${due}项到期复习`, "review"],
            ].map(([name, hint, path]) => (
              <Link key={path} to={`/student/${path}`} state={{ returnTo: "/student/settings" }}>
                <div>
                  <h2>{name}</h2>
                  <p>{hint}</p>
                </div>
                <ChevronRight size={20} />
              </Link>
            ))}
          </div>
          {reviewError && <div role="alert"><p>{reviewError}</p><button onClick={() => setRetry(x => x + 1)}>重新读取到期数量</button></div>}
        </>
      )}
    </main>
  );
}
