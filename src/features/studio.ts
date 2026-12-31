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
  ["Small functions", "Keep each function to one job and split it when it needs explaining."],
  ["Clear names", "Use names that say what a thing is; no vague names like data2, temp or helper."],
  ["Match the project", "Follow the naming, structure and libraries already used in the files you touch."],
  ["No dead code", "Remove unused code, imports and debug output that your change creates."],
  ["No placeholders", "Never leave TODOs, stubs or fake data; finish it or say what is missing."],
  ["No duplicates", "Search for an existing helper before writing a new one."],
  ["No extra features", "Build only what I asked for; suggest extras in one line instead."],
  ["Handle errors", "Handle failures where they happen and never swallow an error silently."],
  ["No new packages", "Ask before adding a dependency."],
  ["Strict types", "Do not use any, unsafe casts or ignore directives to silence the type checker."],
  ["Keep tests honest", "Never delete, skip or loosen a test to make it pass."],
  ["Stay in scope", "Do not reformat or refactor code the task does not touch."],
  ["Prove it works", "Run the relevant check before saying it is done, and say what you did not check."],
] as const;

export const NAME_DROPS = [
  ["higgsfield", "Higgsfield style", "Visual quality: aim for a Higgsfield-style result (cinematic, polished, high-end imagery and motion). This is only a style reference: do not call, install or sign up to Higgsfield."],
  ["polish", "Premium UI", "Make the interface feel like a polished product such as Linear or Stripe: clear hierarchy, consistent spacing, purposeful motion, good empty and loading states."],
  ["a11y", "Accessibility", "Meet WCAG 2.2 AA: keyboard use, visible focus, enough contrast and clear labels."],
  ["owasp", "OWASP check", "Check the change against the OWASP Top 10: validate input, keep secrets out of code, use safe defaults."],
  ["tdd", "Tests first", "Work test first: write a failing test, make it pass, then run the whole suite."],
  ["docs", "Current docs", "Check the current official documentation of each library before writing against it."],
  ["browser", "Browser check", "Verify the result in a real browser the way Playwright would: click through it and look at what renders."],
  ["plan", "Plan first", "Show a short plan and wait for my OK before editing."],
  ["small", "Small change", "Make the smallest change that fully does the job and reuse what is already in the code."],
  ["root", "Root cause", "Find the root cause and fix it once instead of patching the symptom."],
  ["speed", "Performance", "Keep it fast: measure before and after, and avoid needless work and dependencies."],
  ["reuse", "Already exists?", "Before building, check whether the project or a library already does this, and say so."],
  ["mobile", "Mobile first", "Design for a 360px screen first, then widen."],
  ["dark", "Dark mode", "Check every state in both light and dark themes."],
  ["states", "All states", "Cover the loading, empty, error and long-content states."],
  ["motion", "Motion", "Use short, purposeful motion and respect reduced-motion settings."],
  ["vitals", "Web vitals", "Meet Google's good thresholds for LCP, INP and CLS."],
  ["copy", "Plain copy", "Write interface text in short, plain words."],
  ["seo", "SEO basics", "Add correct titles, descriptions, headings and structured data."],
  ["i18n", "Translation ready", "Keep user text out of the code and handle long words and right-to-left."],
  ["edges", "Edge cases", "List the edge cases first, then handle and test each one."],
  ["migrate", "Safe migration", "Make data changes reversible and compatible with the running version."],
  ["api", "Clean API", "Use consistent names, status codes and error shapes, and validate every input."],
  ["logs", "Useful logs", "Log failures with enough context to debug, and never log secrets."],
  ["refactor", "Safe refactor", "Keep behaviour identical and prove it with tests before and after."],
  ["options", "Two options", "Show two approaches with their trade-offs and recommend one before building."],
  ["threat", "Threat model", "Name who could abuse this and how, then close those gaps."],
  ["explain", "Explain simply", "Finish with a short explanation a non-developer can follow."],
] as const;

export const SUB_AGENTS = ["", "auto", "2", "3", "4", "5", "6"] as const;

export function subAgentLine(choice: string) {
  if (!choice) return "";
  const many = choice === "auto" ? "Split the work across sub-agents running in parallel" : `Use ${choice} sub-agents running in parallel`;
  return `${many} for the parts that don't depend on each other, then check and combine their results yourself.`;
}

export const setupChoices = () => [
  `techniques: ${NAME_DROPS.map(([id, name]) => `${id} (${name})`).join(", ")}`,
  `rules: ${RULE_IDEAS.map(([name]) => name).join(", ")}`,
  `roles: ${ROLES.map(([id, , hint]) => `${id} (${hint})`).join(", ")}`,
].join("\n");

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
