import type { Changes } from "../api";

export type FilePatch = { file: string; add: number; del: number; body: string };

export function splitPatch(patch: string): FilePatch[] {
  const out: { file: string; add: number; del: number; lines: string[] }[] = [];
  for (const line of patch.split("\n")) {
    const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (head) { out.push({ file: head[2], add: 0, del: 0, lines: [] }); continue; }
    if (out.length === 0) {
      if (!line.trim()) continue;
      out.push({ file: "Changes", add: 0, del: 0, lines: [] });
    }
    const cur = out[out.length - 1];
    if (/^(index |--- |\+\+\+ |new file mode|deleted file mode|similarity index|rename (from|to) |old mode|new mode)/.test(line)) continue;
    cur.lines.push(line);
    if (line.startsWith("+")) cur.add += 1;
    else if (line.startsWith("-")) cur.del += 1;
  }
  return out.map(({ lines, ...rest }) => ({ ...rest, body: lines.join("\n").replace(/\n+$/, "") }));
}

export type ChatProject = { name: string; role: string; own: boolean; open: boolean; mine: string[]; changes: Changes | null };

export type ProjectFile = { path: string; add: number; del: number; body: string; fresh: boolean; mine: boolean };
export type ProjectSummary = Omit<ChatProject, "mine" | "changes"> & { git: boolean; truncated: boolean; files: ProjectFile[]; add: number; del: number };

export function summarize(projects: ChatProject[]): ProjectSummary[] {
  return projects.map(({ mine, changes, ...project }) => {
    const edited = new Set(mine.map((f) => f.toLowerCase()));
    const files = [
      ...splitPatch(changes?.patch ?? "").map(({ file, add, del, body }) => ({ path: file, add, del, body, fresh: false })),
      ...(changes?.untracked ?? []).map((path) => ({ path, add: 0, del: 0, body: "", fresh: true })),
    ].map((f) => ({ ...f, mine: edited.has(f.path.toLowerCase()) }));
    return { ...project, git: !!changes, truncated: !!changes?.truncated, files, add: files.reduce((n, f) => n + f.add, 0), del: files.reduce((n, f) => n + f.del, 0) };
  });
}

export function changedLabel(list: ProjectSummary[]) {
  const changed = list.filter((p) => p.files.length > 0);
  if (changed.length === 0) return null;
  const count = list.length > 1 ? changed.length : changed[0].files.length;
  const noun = list.length > 1 ? "project" : "file";
  return { text: `${count} ${noun}${count === 1 ? "" : "s"} changed`, add: changed.reduce((n, p) => n + p.add, 0), del: changed.reduce((n, p) => n + p.del, 0) };
}
