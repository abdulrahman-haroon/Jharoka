import type { ReactNode } from "react";
import type { Studio } from "../../api";
import { ROLES } from "../../features/studio";
import { BellIcon, BoxIcon, CodeIcon, EyeIcon, ListIcon, MessageIcon, TackIcon, PulseIcon } from "../Icons";
import { SearchSelect } from "../SearchSelect";

const ASK = [{ value: "always", label: "Every message" }, { value: "big", label: "Bigger tasks" }, { value: "never", label: "Never" }];
const LOOK: Record<string, [ReactNode, string]> = {
  planner: [<ListIcon size={22} />, "Plans, then asks"],
  architect: [<BoxIcon size={22} />, "Designs big changes"],
  builder: [<CodeIcon size={22} />, "Writes clean code"],
  tester: [<PulseIcon size={22} />, "Tests the change"],
  reviewer: [<EyeIcon size={22} />, "Fresh second look"],
};
const x = (stop: number) => 50 + stop * 100;

function path(off: boolean[]) {
  let d = `M${x(0)} 32`;
  for (let i = 0; i < off.length; i++) {
    if (!off[i]) continue;
    const from = i;
    while (off[i + 1]) i++;
    const a = x(from + 2);
    const b = x(i + 2);
    d += ` L${a - 72} 32 C${a - 40} 32 ${a - 42} 5 ${a - 10} 5 L${b + 10} 5 C${b + 42} 5 ${b + 40} 32 ${b + 72} 32`;
  }
  return `${d} L${x(7)} 32`;
}

type Props = { studio: Studio; active: boolean; onTeam: (team: string[]) => void; onWhen: (when: string) => void };

export function RunDiagram({ studio, active, onTeam, onWhen }: Props) {
  const on = (id: string) => studio.team.includes(id);
  return (
    <div className={`st-run${active ? "" : " st-run-off"}`}>
      <div className="st-track">
        <svg viewBox="0 0 800 64" preserveAspectRatio="none" aria-hidden="true">
          <path className="st-skipped" d={`M${x(0)} 32 L${x(7)} 32`} />
          <path d={path(ROLES.map(([id]) => !on(id)))} />
        </svg>
        <div className="st-stop st-fixed"><i><MessageIcon size={17} /></i><b>Your message</b></div>
        <div className="st-stop st-fixed">
          <i><BellIcon size={17} /></i><b>Pop-up</b>
          {active ? <SearchSelect className="sh-input st-when" label="When should the pop-up appear?" value={studio.when} options={ASK} onChange={onWhen} /> : <span className="sh-s sh-t3">Setup is off</span>}
        </div>
        {ROLES.map(([id, name, about]) => (
          <div key={id} className={`st-stop${on(id) ? "" : " st-skip"}`} title={about}>
            <i>{LOOK[id][0]}</i><b>{name}</b><span className="sh-s sh-t3">{LOOK[id][1]}</span>
            <label className="switch">
              <input type="checkbox" role="switch" aria-label={name} checked={on(id)} onChange={() => onTeam(on(id) ? studio.team.filter((r) => r !== id) : [...studio.team, id])} />
              <span />
            </label>
          </div>
        ))}
        <div className="st-stop st-fixed"><i><TackIcon size={17} /></i><b>Done</b></div>
      </div>
    </div>
  );
}
