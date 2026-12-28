import { decidePermission, taskAnswer, taskDecide, type Approval, type Question } from "../api";
import type { Source } from "./worklist";

type Answers = Record<string, string>;

/** One thing an agent is waiting for: a permission or a question, from an in-app chat or a hook. */
export type Ask = {
  id: string;
  tool: string;
  /** What will run or change, exactly as the agent sent it. */
  detail: string;
  /** The whole tool input, when `detail` is only its main part. */
  full: string;
  destructive: boolean;
  outside: boolean;
  questions: Question[];
  expires: number | null;
  more: number;
  allow: (answers?: Answers) => Promise<unknown>;
  deny: () => Promise<unknown>;
};

/** The questions inside an AskUserQuestion request, texts untouched (they key the answers). */
export function questionsOf(a: Approval): Question[] {
  if (a.tool_name !== "AskUserQuestion") return [];
  try {
    return JSON.parse(a.detail).questions.map((q: Question & { multiSelect?: boolean }) => ({ ...q, multi_select: q.multiSelect === true, options: q.options ?? [] }));
  } catch {
    return [];
  }
}

export function askOf(source: Source): Ask | null {
  if (source.kind === "approval") {
    const a = source.approval;
    const questions = questionsOf(a);
    return {
      id: a.request_id,
      tool: a.tool_name,
      detail: a.summary || a.detail,
      full: a.summary ? a.detail : "",
      destructive: false,
      outside: false,
      questions,
      expires: Date.parse(a.expires_at),
      more: 0,
      allow: (answers) => decidePermission(a.request_id, true, "", answers),
      deny: () => decidePermission(a.request_id, false, questions.length > 0 ? "The user chose not to answer." : ""),
    };
  }
  const r = source.kind === "task" ? source.task.pending[0] : undefined;
  if (source.kind !== "task" || !r) return null;
  const { id, pending } = source.task;
  return {
    id: r.request_id,
    tool: r.tool,
    detail: r.detail,
    full: "",
    destructive: r.destructive,
    outside: r.outside,
    questions: r.kind === "question" ? r.questions : [],
    expires: null,
    more: pending.length - 1,
    allow: (answers) => (answers ? taskAnswer(id, r.request_id, answers) : taskDecide(id, r.request_id, true)),
    deny: () => taskDecide(id, r.request_id, false),
  };
}

export const isCommand = (tool: string) => tool === "Bash" || tool === "PowerShell";

export function wants(ask: Ask): string {
  if (ask.questions.length > 0) return "Has a question";
  if (isCommand(ask.tool)) return "Wants to run a command";
  if (["Edit", "MultiEdit", "Write", "NotebookEdit"].includes(ask.tool)) return "Wants to change a file";
  if (["WebFetch", "WebSearch"].includes(ask.tool)) return "Wants to use the web";
  return `Wants to use ${ask.tool}`;
}
