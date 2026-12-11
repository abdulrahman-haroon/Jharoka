import { useEffect, useState } from "react";
import { shortcuts, type ShortcutInfo } from "../api";

const IN_APP: [string, string][] = [
  ["Move between sessions in Review", "J / K"],
  ["Mark the session as checked and go on", "C"],
  ["Open the session", "O"],
  ["Close a tip or panel", "Esc"],
];

/** Every keyboard shortcut in one place, with whether the system-wide ones could be registered. */
export function ShortcutsCard() {
  const [list, setList] = useState<ShortcutInfo[]>([]);
  useEffect(() => { shortcuts().then(setList).catch(() => {}); }, []);
  return (
    <section className="card">
      <h2 className="card-title">Keyboard shortcuts</h2>
      <p className="muted">System-wide shortcuts work from any program while Jharoka runs.</p>
      <ul className="keys">
        {list.map((s) => (
          <li key={s.keys}>
            <span>{s.action}{!s.active && <span className="key-warn"> Another program is using this combination.</span>}</span>
            <kbd>{s.keys.split("+").join(" + ")}</kbd>
          </li>
        ))}
      </ul>
      <h3 className="keys-sub">Inside Jharoka</h3>
      <ul className="keys">
        {IN_APP.map(([action, keys]) => <li key={action}><span>{action}</span><kbd>{keys}</kbd></li>)}
      </ul>
    </section>
  );
}
