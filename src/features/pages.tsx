import type { ReactNode } from "react";
import { ChartIcon, CheckIcon, ClockIcon, CodeIcon, CompareIcon, FolderIcon, GraphIcon, InboxIcon, ListIcon, PlusIcon, PrIcon, PulseIcon, RefreshIcon, ReportIcon, SlidersIcon, SparkIcon, TerminalIcon } from "../components/Icons";

export type NavPage = { id: string; label: string; icon: ReactNode; subtitle: string };

export const PAGES = [
  { id: "home", label: "Home", icon: <PulseIcon size={16} />, subtitle: "Your projects and agents, live" },
  { id: "cockpit", label: "Workspace", icon: <TerminalIcon size={16} />, subtitle: "Give Claude a task and watch it work" },
  { id: "code", label: "Code", icon: <CodeIcon size={16} />, subtitle: "Read your projects' files, changes and history" },
  { id: "timeline", label: "Timeline", icon: <ClockIcon size={16} />, subtitle: "Every turn from every agent: what it changed, what it cost, whether it passed" },
  { id: "studio", label: "Studio", icon: <SparkIcon size={16} />, subtitle: "Set it up once; every new chat uses it" },
  { id: "overview", label: "Overview", icon: <ChartIcon size={16} />, subtitle: "Your agents and activity at a glance" },
  { id: "live", label: "Live", icon: <PulseIcon size={16} />, subtitle: "Every agent session and sub-agent, right now" },
  { id: "review", label: "Review", icon: <InboxIcon size={16} />, subtitle: "Look at what finished, one session at a time" },
  { id: "sessions", label: "Sessions", icon: <ListIcon size={16} />, subtitle: "Find, organize and hand off your conversations" },
  { id: "recap", label: "Recap", icon: <CheckIcon size={16} />, subtitle: "What got done on a day, and how long it waited for you" },
  { id: "start", label: "New project", icon: <PlusIcon size={16} />, subtitle: "Describe an idea; your agent researches, proposes and sets up the repo" },
  { id: "compare", label: "Compare", icon: <CompareIcon size={16} />, subtitle: "Give one task to several agents and keep the best result" },
  { id: "projects", label: "Projects", icon: <FolderIcon size={16} />, subtitle: "Every agent's work, grouped by project" },
  { id: "graph", label: "Graph", icon: <GraphIcon size={16} />, subtitle: "Projects, sessions and sub-agents, connected" },
  { id: "insights", label: "Insights", icon: <SparkIcon size={16} />, subtitle: "What today is costing, and where it goes" },
  { id: "github", label: "GitHub", icon: <PrIcon size={16} />, subtitle: "Pull requests and issues, and how many your agents made" },
  { id: "report", label: "Report", icon: <ReportIcon size={16} />, subtitle: "Hours and spend per project, for a client or an expense report" },
  { id: "history", label: "History", icon: <ChartIcon size={16} />, subtitle: "Trends, projects and your working hours" },
  { id: "local", label: "Local models", icon: <TerminalIcon size={16} />, subtitle: "Download models that run on this computer and use them in chats" },
  { id: "setup", label: "Settings", icon: <SlidersIcon size={16} />, subtitle: "Agents, hooks, alerts and startup" },
  { id: "updates", label: "Updates", icon: <RefreshIcon size={16} />, subtitle: "Your version of Jharoka and new releases" },
] as const;
export const HUBS = [
  { label: "Home", pages: ["home", "live", "review"] },
  { label: "Workspace", pages: ["cockpit", "code"] },
  { label: "Projects", pages: ["projects", "graph", "github", "start", "compare"] },
  { label: "Timeline", pages: ["timeline", "sessions", "recap"] },
  { label: "Usage", pages: ["overview", "insights", "history", "report"] },
  { label: "Studio", pages: ["studio"] },
  { label: "Settings", pages: ["setup", "local", "updates"] },
] as const;
export const hubOf = (id: string) => HUBS.find((h) => (h.pages as readonly string[]).includes(id));
export const TAB_LABELS: Record<string, string> = { timeline: "Turns", setup: "General" };
export type PageId = (typeof PAGES)[number]["id"];
