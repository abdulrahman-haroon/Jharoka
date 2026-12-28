import { useEffect, useState } from "react";
import { shortcuts, type ShortcutInfo } from "../api";

const IN_APP: [string, [string, string][]][] = [
  ["Window", [
    ["Search projects, chats and pages", "Ctrl + K"],
    ["Collapse or expand the sidebar", "Ctrl + B"],
    ["Go back or forward (also the mouse side buttons)", "Alt + ← / →"],
    ["Move the selected tab", "Ctrl + Shift + ← / →"],
  ]],
  ["Code page", [
    ["Go to a file", "Ctrl + P"],
    ["Search in all files", "Ctrl + Shift + F"],
    ["Show the file tree", "Ctrl + Shift + E"],
    ["Find in the open file", "Ctrl + F"],
    ["Close the open file", "Ctrl + W"],
  ]],
  ["Chats and Git", [
    ["Send a message", "Enter"],
    ["New line", "Shift + Enter"],
    ["Queue a message while the agent works", "Ctrl + Enter"],
    ["Commit, from the commit message box", "Ctrl + Enter"],
  ]],
  ["Review", [
    ["Move between sessions", "J / K"],
    ["Mark the session as checked and go on", "C"],
    ["Open the session", "O"],
    ["Close a tip or panel", "Esc"],
  ]],
];

/** Every keyboard shortcut in one place, with whether the system-wide ones could be registered. */
export function ShortcutsCard() {
  const [list, setList] = useState<ShortcutInfo[]>([]);
  useEffect(() => { shortcuts().then(setList).catch(() => {}); }, []);
  return (
    <section className="card">
      <h2 className="card-title">Keyboard shortcuts</h2>
      <h3 className="keys-sub">Anywhere in Windows</h3>
      <p className="muted">These work from any program while Jharoka runs. The talk key is set under Voice.</p>
      <ul className="keys">
        {list.map((s) => (
          <li key={s.keys}>
            <span>{s.action}{!s.active && <span className="key-warn"> Another program is using this combination.</span>}</span>
            <kbd>{s.keys.split("+").join(" + ")}</kbd>
          </li>
        ))}
      </ul>
      {IN_APP.map(([group, rows]) => (
        <div key={group}>
          <h3 className="keys-sub">{group}</h3>
          <ul className="keys">
            {rows.map(([action, keys]) => <li key={action}><span>{action}</span><kbd>{keys}</kbd></li>)}
          </ul>
        </div>
      ))}
    </section>
  );
}
