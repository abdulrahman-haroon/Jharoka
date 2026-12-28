export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "em"; children: Inline[] }
  | { kind: "link"; text: string; url: string; path?: string };

export type ListItem = { children: Inline[]; sub: ListBlock | null };
export type ListBlock = { ordered: boolean; start: number; items: ListItem[] };

export type Block =
  | { kind: "p"; children: Inline[] }
  | { kind: "h"; level: number; children: Inline[] }
  | { kind: "code"; lang: string; text: string }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "list"; list: ListBlock }
  | { kind: "table"; head: Inline[][]; rows: Inline[][][] }
  | { kind: "hr" };

const FENCE = /^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const MAX_DEPTH = 6;
const URL_OK = /^(https?:\/\/|mailto:)/i;
const FILE_EXT = /\.(md|mdx|markdown|txt|log|json|jsonl|toml|ya?ml|xml|csv|html?|s?css|less|[cm]?[jt]sx?|rs|py|go|java|kt|cs|csproj|sln|c|h|cpp|hpp|rb|php|swift|sh|ps1|bat|sql|vue|svelte|png|jpe?g|gif|webp|avif|mp4|webm|mov|mp3|wav|ogg|flac|m4a|pdf)$/i;
const ABSOLUTE = /^[A-Za-z]:[\\/][^<>:"|?*`\n]*?\.(png|jpe?g|gif|webp|avif|mp4|webm|mov|mp3|wav|ogg|flac|m4a|pdf|md|txt|log|json|csv|html)(?![\w\\/])/i;

export function filePath(value: string): string | null {
  const path = value.trim().replace(/(#L\d+(-L?\d+)?|:\d+(:\d+|-\d+)?)$/, "");
  if (path.length > 260 || !FILE_EXT.test(path)) return null;
  return /^([A-Za-z]:[\\/])?[^<>:"|?*\n]+$/.test(path) && !/^[\\/]{2}/.test(path) ? path : null;
}

function indentOf(line: string) {
  let n = 0;
  for (const c of line) {
    if (c === " ") n += 1;
    else if (c === "\t") n += 4;
    else break;
  }
  return n;
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer) out.push({ kind: "text", text: buffer });
    buffer = "";
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!|>~]/.test(text[i + 1])) {
      buffer += text[i + 1];
      i += 2;
      continue;
    }
    if (ch === "`") {
      const ticks = /^`+/.exec(rest)![0];
      const end = text.indexOf(ticks, i + ticks.length);
      if (end > i + ticks.length) {
        flush();
        out.push({ kind: "code", text: text.slice(i + ticks.length, end).trim() });
        i = end + ticks.length;
        continue;
      }
    }
    const strong = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(rest);
    if (strong && (ch === "*" || !/\w/.test(text[i - 1] ?? " "))) {
      flush();
      out.push({ kind: "strong", children: parseInline(strong[2]) });
      i += strong[0].length;
      continue;
    }
    const em = /^(\*|_)(?=\S)([^\n]*?\S)\1/.exec(rest);
    if (em && !(em[1] === "_" && (/\w/.test(text[i - 1] ?? " ") || /\w/.test(text[i + em[0].length] ?? " ")))) {
      flush();
      out.push({ kind: "em", children: parseInline(em[2]) });
      i += em[0].length;
      continue;
    }
    const link = /^\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(rest);
    if (link) {
      flush();
      const url = URL_OK.test(link[2]) ? link[2] : "";
      const path = url ? null : filePath(link[2]);
      out.push({ kind: "link", text: link[1], url, ...(path ? { path } : {}) });
      i += link[0].length;
      continue;
    }
    const local = /\w/.test(text[i - 1] ?? " ") ? null : ABSOLUTE.exec(rest);
    if (local) {
      flush();
      out.push({ kind: "link", text: local[0], url: "", path: local[0] });
      i += local[0].length;
      continue;
    }
    const bare = /^https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?]/.exec(rest);
    if (bare) {
      flush();
      out.push({ kind: "link", text: bare[0], url: bare[0] });
      i += bare[0].length;
      continue;
    }
    buffer += ch;
    i += 1;
  }
  flush();
  return out;
}

function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") { cell += "|"; i += 1; }
    else if (trimmed[i] === "|") { cells.push(cell.trim()); cell = ""; }
    else cell += trimmed[i];
  }
  cells.push(cell.trim());
  return cells;
}

function parseList(lines: string[], depth: number): ListBlock {
  const first = ITEM.exec(lines[0])!;
  const base = indentOf(lines[0]);
  const ordered = /\d/.test(first[2]);
  const list: ListBlock = { ordered, start: ordered ? parseInt(first[2], 10) : 1, items: [] };
  let i = 0;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    if (!m || indentOf(lines[i]) !== base) {
      i += 1;
      continue;
    }
    const body: string[] = [];
    i += 1;
    while (i < lines.length) {
      const next = ITEM.exec(lines[i]);
      if (next && indentOf(lines[i]) <= base) break;
      body.push(lines[i]);
      i += 1;
    }
    const own: string[] = [m[3]];
    const nested: string[] = [];
    for (const line of body) {
      if (ITEM.test(line) || nested.length > 0) nested.push(line);
      else if (line.trim()) own.push(line.trim());
    }
    list.items.push({ children: parseInline(own.join(" ")), sub: nested.length > 0 && depth < MAX_DEPTH ? parseList(nested, depth + 1) : null });
  }
  return list;
}

export function parseMarkdown(source: string, depth = 0): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`).test(lines[i])) { body.push(lines[i]); i += 1; }
      i += 1;
      blocks.push({ kind: "code", lang: fence[2], text: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) { blocks.push({ kind: "h", level: heading[1].length, children: parseInline(heading[2]) }); i += 1; continue; }
    if (RULE.test(line) && !ITEM.test(line)) { blocks.push({ kind: "hr" }); i += 1; continue; }
    if (QUOTE.test(line) && depth < MAX_DEPTH) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) { body.push(QUOTE.exec(lines[i])![1]); i += 1; }
      blocks.push({ kind: "quote", blocks: parseMarkdown(body.join("\n"), depth + 1) });
      continue;
    }
    if (ITEM.test(line)) {
      const body: string[] = [];
      const baseIndent = indentOf(line);
      const ordered = /\d/.test(ITEM.exec(line)![2]);
      const sameList = (l: string) => {
        const m = ITEM.exec(l);
        return !m || indentOf(l) > baseIndent || /\d/.test(m[2]) === ordered;
      };
      while (i < lines.length && (ITEM.test(lines[i]) || (lines[i].trim() && indentOf(lines[i]) > 0) || (!lines[i].trim() && i + 1 < lines.length && ITEM.test(lines[i + 1])))) {
        if (lines[i].trim() && !sameList(lines[i])) break;
        if (!lines[i].trim() && !sameList(lines[i + 1])) { i += 1; break; }
        if (lines[i].trim()) body.push(lines[i]);
        i += 1;
      }
      blocks.push({ kind: "list", list: parseList(body, 0) });
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const head = splitRow(line).map(parseInline);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) { rows.push(splitRow(lines[i]).map(parseInline)); i += 1; }
      blocks.push({ kind: "table", head, rows });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !HEADING.test(lines[i]) && !ITEM.test(lines[i]) && !(QUOTE.test(lines[i]) && para.length === 0)) {
      para.push(lines[i].trim());
      i += 1;
      if (i < lines.length && RULE.test(lines[i])) break;
    }
    if (para.length === 0) { para.push(lines[i].trim()); i += 1; }
    blocks.push({ kind: "p", children: parseInline(para.join(" ")) });
  }
  return blocks;
}
