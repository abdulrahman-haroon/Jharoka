import { useId } from "react";
import { EditorIcon } from "./Icons";

const EDITOR_MARKS = [
  ["visual studio", "VS", "#7b52c9"],
  ["vs code", "<>", "#1f7fd0"],
  ["rider", "RD", "#c1447e"],
  ["cursor", "Cu", "#4b4f56"],
  ["windsurf", "WS", "#12877a"],
] as const;

// IntelliJ IDEA logo: Copyright 2000-2024 JetBrains s.r.o. and contributors, Apache 2.0.
function IdeaLogo() {
  const id = useId();
  return (
    <span className="ck-editor-own">
      <svg width={18} height={18} viewBox="0 0 64 64" aria-hidden="true">
        <radialGradient id={id} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(62.25 1.75) rotate(135) scale(85.56)">
          <stop offset="0.08" stopColor="#FE2857" />
          <stop offset="0.72" stopColor="#007EFF" />
        </radialGradient>
        <path fill={`url(#${id})`} d="M59.93 0H24.96c-1.08 0-2.12.43-2.88 1.19L1.19 22.08C.43 22.84 0 23.88 0 24.96v34.97C0 62.18 1.82 64 4.07 64h34.97c1.08 0 2.12-.43 2.88-1.19L62.81 41.9c.76-.77 1.19-1.8 1.19-2.88V4.07C64 1.82 62.18 0 59.93 0Z" />
        <path fill="#000" d="M52 12H12v40h40z" />
        <path fill="#fff" d="M33 44H17v3h16zM17 29.39h2.98v-9.78H17V17h8.84v2.61h-2.98v9.78h2.98V32H17zM27.34 29.3h2.15c.44 0 .82-.09 1.16-.28.34-.18.6-.45.79-.79.19-.34.28-.72.28-1.16V17h2.93v10.27c0 .9-.21 1.71-.62 2.43-.42.72-.99 1.28-1.72 1.69-.73.41-1.55.61-2.45.61h-2.52z" />
      </svg>
    </span>
  );
}

export function EditorMark({ name }: { name: string }) {
  if (/visual studio|vs code|terminal|powershell|explorer/i.test(name)) return <span className="ck-editor-own"><EditorIcon name={name} size={18} /></span>;
  if (/intellij/i.test(name)) return <IdeaLogo />;
  const [, text, color] = EDITOR_MARKS.find(([key]) => name.toLowerCase().includes(key)) ?? ["", name.slice(0, 2), "#4b4f56"];
  return <span className="ck-editor-mark" style={{ background: color }} aria-hidden="true">{text}</span>;
}
