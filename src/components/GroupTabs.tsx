import type { GroupInfo } from "../features/groups";
import { groupColor } from "../features/groups";

type Props = { groups: GroupInfo[]; value: string; total: number; onChange: (key: string) => void };

export function GroupTabs({ groups, value, total, onChange }: Props) {
  if (groups.length < 2) return null;
  const tab = (key: string, label: string, count: number, need = 0, work = 0) => (
    <button key={key || "all"} type="button" role="tab" aria-selected={value === key} className={`gt-tab ${value === key ? "gt-on" : ""}`} onClick={() => onChange(key)}>
      {key && <i className="gt-dot" style={{ background: groupColor(key) }} aria-hidden="true" />}
      <span className="gt-name">{label}</span>
      <span className="gt-count">{count}</span>
      {need > 0 ? <span className="gt-flag gt-need" title={`${need} need you`} /> : work > 0 ? <span className="gt-flag gt-work" title={`${work} working`} /> : null}
    </button>
  );
  return (
    <div className="gt" role="tablist" aria-label="Project groups">
      {tab("", "All", total)}
      {groups.map((g) => tab(g.key, g.label, g.count, g.need, g.work))}
    </div>
  );
}
