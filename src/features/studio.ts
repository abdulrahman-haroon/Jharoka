import type { StudioTool } from "../api";

export const ROLES = [
  ["planner", "Planner", "Plans bigger tasks and asks before building"],
  ["architect", "Architect", "Writes a short design for large changes"],
  ["builder", "Builder", "Writes clean code, nothing half done"],
  ["tester", "Tester", "Tests what was changed"],
  ["reviewer", "Reviewer", "A fresh second pass over the changes"],
] as const;

export const RULE_IDEAS = [
  ["No sloppy code", "Do not write sloppy code: keep it small, clear and consistent with the code already there."],
  ["Research first", "Before building, research the current best way to do it and say what you found."],
  ["Best practices", "Follow current best practices for security, accessibility and performance."],
  ["Challenge my ideas", "Before building something new, tell me if it already exists in this project or as a product, and ask whether to go ahead."],
  ["Ask when unsure", "If something important is unclear, ask me before writing code."],
] as const;

export const ART: Record<string, [string, string]> = {
  design: ["#3b2a6b", "#c2559a"],
  development: ["#1b2440", "#3f63b5"],
  testing: ["#143524", "#2f8f57"],
  productivity: ["#3d2c12", "#a8741f"],
  database: ["#10313f", "#1f8a8a"],
  security: ["#3f1620", "#a93a52"],
  deployment: ["#22303a", "#4f7d9c"],
};

export function installsLabel(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M installs`;
  if (n >= 1000) return `${Math.round(n / 1000)}K installs`;
  return n > 0 ? `${n} installs` : "new";
}

export function costLabel(t: StudioTool) {
  return t.tokens == null ? "cost not measured" : `about ${t.tokens.toLocaleString("en-US")} tokens a chat`;
}

export function prettyName(name: string) {
  return name.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

export function runsCode(t: StudioTool) {
  return t.adds.filter((a) => a === "scripts that run by themselves" || a === "a tool server program");
}

export const STUDIO_EVENT = "jharoka-studio";
export const openStudio = () => window.dispatchEvent(new Event(STUDIO_EVENT));
