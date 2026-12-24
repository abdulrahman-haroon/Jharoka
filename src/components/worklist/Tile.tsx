import { hueOf } from "../../features/groups";
import { initials } from "../../features/projects";

export function Tile({ project }: { project: string }) {
  return <span className="wl-tile" style={{ ["--h" as string]: hueOf(project) }} aria-hidden="true">{initials(project)}</span>;
}
