import { useAuth } from "./auth";
import { Feedback } from "./roster-ui";
import { StudentManagement } from "./StudentManagement";
import "./roster.css";
export { useRosterData } from "./roster-api";
export function TeacherRoster() {
  const { user } = useAuth();
  if (user?.role !== "teacher") return <main className="dashboard"><Feedback>当前身份无权访问教学名单</Feedback></main>;
  return <StudentManagement key={user.id} owner={user.id}/>;
}
