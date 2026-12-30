export type Finding = { file: string; line: string; text: string };
export type Review = { by: string; lead: string; findings: Finding[]; clean: boolean };

const TITLE = "Fresh review of the change";
const MARK = /^(?:\d+[.)]|[-*•])\s+/;
const PLACE = /^\**`?((?:[\w@.-]+[/\\])*[\w@.-]+\.\w+)(?::(\d+(?:-\d+)?))?`?\**\s*(?:[:—–-]+\s*)?/;

export function parseReview(note: string): Review | null {
  if (!note.startsWith(TITLE)) return null;
  const end = note.indexOf("\n");
  const head = end < 0 ? note : note.slice(0, end);
  const body = end < 0 ? "" : note.slice(end + 1).trim();
  const by = /\(([^)]*)\)/.exec(head)?.[1] ?? "Claude Code · Sonnet · Auto effort";
  const items: string[] = [];
  const lead: string[] = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (MARK.test(line)) items.push(line.replace(MARK, ""));
    else if (items.length) items[items.length - 1] += ` ${line}`;
    else lead.push(line);
  }
  const clean = !items.length && /^no problems found/i.test(body);
  if (!items.length && !clean && PLACE.test(body)) items.push(lead.splice(0).join(" "));
  const findings = items.map((item) => {
    const found = PLACE.exec(item);
    return found ? { file: found[1], line: found[2] ?? "", text: item.slice(found[0].length) } : { file: "", line: "", text: item };
  });
  return { by, lead: clean ? "" : lead.join(" "), findings, clean };
}

const where = (f: Finding) => (f.file ? `${f.file}${f.line ? `:${f.line}` : ""}: ` : "");

export function fixMessage(findings: Finding[]) {
  return `Fix ${findings.length === 1 ? "this problem" : "these problems"} from the review of your change. Check each one is real first.\n\n${findings.map((f, i) => `${i + 1}. ${where(f)}${f.text}`).join("\n")}`;
}
