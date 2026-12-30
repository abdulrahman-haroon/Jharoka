export type ToolLine = { name: string; verb: string; detail: string; mono: boolean; path?: string };

type Entry = { verb: string; mono?: boolean; file?: boolean; format?: (detail: string) => string };

const fileName = (path: string) => path.replace(/\\/g, "/");

export const TOOLS: Record<string, Entry> = {
  Read: { verb: "Read", mono: true, file: true, format: fileName },
  Edit: { verb: "Edit", mono: true, file: true, format: fileName },
  MultiEdit: { verb: "Edit", mono: true, file: true, format: fileName },
  Write: { verb: "Write", mono: true, file: true, format: fileName },
  NotebookEdit: { verb: "Edit notebook", mono: true, file: true, format: fileName },
  NotebookRead: { verb: "Read notebook", mono: true, file: true, format: fileName },
  Bash: { verb: "Run", mono: true },
  PowerShell: { verb: "Run", mono: true },
  BashOutput: { verb: "Check output" },
  KillShell: { verb: "Stop command" },
  Glob: { verb: "Find files", mono: true },
  Grep: { verb: "Search", mono: true },
  LS: { verb: "List", mono: true, format: fileName },
  WebSearch: { verb: "Search the web" },
  WebFetch: { verb: "Fetch", mono: true },
  Task: { verb: "Sub-agent" },
  Agent: { verb: "Sub-agent" },
  TodoWrite: { verb: "Update plan" },
  ExitPlanMode: { verb: "Plan ready" },
  AskUserQuestion: { verb: "Ask you" },
  Skill: { verb: "Use skill" },
  SlashCommand: { verb: "Command", mono: true },
};

const LINE = /^([A-Za-z_][\w.-]*)(?::\s([\s\S]*))?$/;

export function toolLine(text: string): ToolLine {
  const match = LINE.exec(text.trim());
  if (!match) return { name: "", verb: "", detail: text, mono: false };
  const [, name, detail = ""] = match;
  const entry = TOOLS[name];
  if (entry) return { name, verb: entry.verb, detail: entry.format ? entry.format(detail) : detail, mono: !!entry.mono, path: entry.file && detail ? detail : undefined };
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return { name, verb: mcp[2].replace(/_/g, " "), detail: detail || mcp[1], mono: false };
  return { name: "", verb: "", detail: text, mono: false };
}

export function toolSummary(text: string) {
  const line = toolLine(text);
  return line.verb ? `${line.verb.toLowerCase()} ${line.detail}`.trim() : line.detail;
}
