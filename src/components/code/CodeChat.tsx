import { useEffect, type ComponentProps } from "react";
import { CockpitView, type CockpitTarget } from "../../views/CockpitView";
import { EditIcon } from "../Icons";

type Props = Omit<ComponentProps<typeof CockpitView>, "side"> & { project: string };

const last = new Map<string, CockpitTarget>();

export function CodeChat({ project, ...view }: Props) {
  const { target, onChat, data } = view;
  useEffect(() => {
    if (target.project === project) { last.set(project, target); return; }
    const kept = last.get(project);
    if (kept) return onChat(project, { task: kept.task ?? undefined, session: kept.session ?? undefined, fresh: kept.fresh });
    const recent = (data?.sessions ?? []).filter((s) => s.project === project).sort((a, b) => b.last_active.localeCompare(a.last_active))[0];
    onChat(project, recent ? { session: recent.id } : { fresh: true });
  }, [project, target, !!data]);
  if (target.project !== project) return null;
  return (
    <CockpitView
      {...view}
      side={<button type="button" className="sh-icon-btn" aria-label={`New chat in ${project}`} title={`New chat in ${project}`} onClick={() => onChat(project, { fresh: true })}><EditIcon size={16} /></button>}
    />
  );
}
