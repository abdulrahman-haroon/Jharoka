import { EditorIcon } from "./Icons";

const EDITOR_MARKS = [
  ["visual studio", "VS", "#7b52c9"],
  ["vs code", "<>", "#1f7fd0"],
  ["intellij", "IJ", "#d63a6f"],
  ["rider", "RD", "#c1447e"],
  ["cursor", "Cu", "#4b4f56"],
  ["windsurf", "WS", "#12877a"],
] as const;

export function EditorMark({ name }: { name: string }) {
  if (/visual studio|vs code|terminal|powershell|explorer/i.test(name)) return <span className="ck-editor-own"><EditorIcon name={name} size={18} /></span>;
  const [, text, color] = EDITOR_MARKS.find(([key]) => name.toLowerCase().includes(key)) ?? ["", name.slice(0, 2), "#4b4f56"];
  return <span className="ck-editor-mark" style={{ background: color }} aria-hidden="true">{text}</span>;
}
