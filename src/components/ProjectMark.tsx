import { hue, initials } from "../features/projectMark";

export function ProjectMark({ project }: { project: string }) {
  return <span className="project-mark" style={{ background: `hsl(${hue(project)} 55% 34%)` }} title={project} aria-hidden="true">{initials(project)}</span>;
}
