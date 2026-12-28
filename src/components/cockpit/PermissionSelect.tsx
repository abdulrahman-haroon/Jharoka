import { useState } from "react";
import { allowAllByDefault, taskAllowAll, PERMISSIONS_KEY, type AgentTask } from "../../api";
import { SearchSelect } from "../SearchSelect";

const OPTIONS = [
  { value: "ask", label: "Ask each time" },
  { value: "all", label: "Allow all, ask before deleting" },
];

type Props = { task?: AgentTask | null; onDone: () => void; onError: (message: string) => void };

export function PermissionSelect({ task, onDone, onError }: Props) {
  const [preferred, setPreferred] = useState(allowAllByDefault);
  const value = (task ? task.allow_all : preferred) ? "all" : "ask";
  const pick = (next: string) => {
    localStorage.setItem(PERMISSIONS_KEY, next);
    setPreferred(next === "all");
    if (task) taskAllowAll(task.id, next === "all").then(onDone).catch((e) => onError(String(e)));
  };
  return (
    <span className="ck-strip-item" title="Applies to this chat and to new ones you start here">
      <SearchSelect label="Permissions" value={value} options={OPTIONS} onChange={pick} />
    </span>
  );
}
