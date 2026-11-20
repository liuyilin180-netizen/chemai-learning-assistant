export type Question = {
  question_id: string;
  revision_id: string;
  title: string;
  question_type: string;
  stem: string;
  choices: string[];
  assets: string[];
  tables: string[][][];
  max_score: number | null;
  version: number;
};
export type AttemptMeta = {
  source_kind?: "paper" | "online";
  id: string;
  task_id: string;
  round_no: number;
  state: string;
  version: number;
  submitted_at: number | null;
  grade_version: number;
};
export type Attempt = AttemptMeta & {
  answers: string[];
  deadline: string | null;
  read_only: boolean;
  server_time: number;
};
export type Task = {
  id: string;
  title: string;
  kind: string;
  questions: Question[];
  deadline: string | null;
  server_time: number;
  attempts: AttemptMeta[];
  grants: {
    id: string;
    used: boolean;
    deadline: string | null;
    expired: boolean;
    version: number;
  }[];
};
export type Grade = {
  status: "correct" | "partial" | "wrong" | "pending";
  score: number | null;
  confirmed: boolean;
};
export type Summary = {
  correct: number;
  partial: number;
  wrong: number;
  pending: number;
  graded: number;
  correct_rate: number | null;
  score: number | null;
  maximum: number | null;
  score_state: string;
};
export type Official = {
  version: number;
  summary: Summary;
  items?: Grade[];
  reason?: string | null;
  note?: string;
  published_at: number;
};
export type Result = {
  attempt: AttemptMeta;
  title: string;
  kind: string;
  status: string;
  items: {
    index: number;
    question: Question;
    original_answer: string | null;
    answer_available: boolean;
    grade?: Grade;
    reference?: { answer: string; analysis: string };
  }[];
  official: Official | null;
  first_attempt_main?: {
    attempt_id: string;
    version: number;
    summary: Summary;
  };
};
export type Grading = {
  paper_source?: {
    file_id: string;
    label: string;
    mapping_version: number;
  } | null;
  attempt: AttemptMeta;
  student: { id: string; name: string; number: string };
  snapshot: {
    title: string;
    kind: string;
    items: {
      content: {
        title: string;
        question_type: string;
        stem: string;
        choices: string[];
        answer: string;
        analysis: string;
        assets: string[];
        tables: string[][][];
        issues: string[];
        reviewed_materials: boolean;
      };
      score: number | null;
    }[];
  };
  original_answers: string[];
  draft: {
    saved_for_current_base?: boolean;
    version: number;
    base_grade_version: number;
    items: Grade[];
    reason: string | null;
    note: string;
  };
  official: Official | null;
  history: Official[];
  reason_categories: { id: string; label: string }[];
};
export type Wrong = {
  id: string;
  version: number;
  question: Question;
  active: boolean;
  archived: boolean;
  mastered: boolean;
  mastery_source: string | null;
  auto_enabled: boolean;
  created_at: number;
  original_answer: string;
  error_count?: number;
  sources?: { task_id: string; title: string }[];
  was_blank: boolean;
  answer_available: boolean;
  reference?: { answer: string; analysis: string };
  evidence: {
    attempt_id: string;
    round_no: number;
    grade_version: number;
    active: boolean;
    task_title?: string;
  }[];
  history?: { kind: string; at: number; data: Record<string, unknown> }[];
};
export type Review = {
  id: string;
  wrong_id: string;
  due_at: number;
  state: string;
  overdue: boolean;
  can_complete: boolean;
  level: number;
  source: string;
  wrong: Wrong;
  completion: {
    self_correct: boolean;
    completed_at: number;
    next_review_id: string | null;
    old_level?: number;
    new_level?: number | null;
    next_due_at?: number | null;
    next_state?: string | null;
  } | null;
};
export const gradeNames = {
  correct: "正确",
  partial: "部分正确",
  wrong: "错误",
  pending: "待核对",
};
