import type { ReactNode } from "react";
import { ChartIcon, CheckIcon, ClockIcon, CodeIcon, CompareIcon, FolderIcon, GraphIcon, InboxIcon, ListIcon, PlusIcon, PrIcon, PulseIcon, RefreshIcon, ReportIcon, SlidersIcon, SparkIcon, TerminalIcon } from "../components/Icons";

export type NavPage = { id: string; group: string; label: string; icon: ReactNode; subtitle: string };

export const PAGES = [
  { id: "home", group: "Main", label: "Home", icon: <PulseIcon size={16} />, subtitle: "Your projects and agents, live" },
  { id: "cockpit", group: "Main", label: "Workspace", icon: <TerminalIcon size={16} />, subtitle: "Give Claude a task and watch it work" },
  { id: "code", group: "Main", label: "Code", icon: <CodeIcon size={16} />, subtitle: "Read your projects' files, changes and history" },
  { id: "timeline", group: "Main", label: "Timeline", icon: <ClockIcon size={16} />, subtitle: "Every turn from every agent: what it changed, what it cost, whether it passed" },
  { id: "studio", group: "Main", label: "Studio", icon: <SparkIcon size={16} />, subtitle: "Set it up once; every new chat uses it" },
  { id: "overview", group: "Watch", label: "Overview", icon: <ChartIcon size={16} />, subtitle: "Your agents and activity at a glance" },
  { id: "live", group: "Watch", label: "Live", icon: <PulseIcon size={16} />, subtitle: "Every agent session and sub-agent, right now" },
  { id: "review", group: "Watch", label: "Review", icon: <InboxIcon size={16} />, subtitle: "Look at what finished, one session at a time" },
  { id: "sessions", group: "Watch", label: "Sessions", icon: <ListIcon size={16} />, subtitle: "Find, organize and hand off your conversations" },
  { id: "recap", group: "Watch", label: "Recap", icon: <CheckIcon size={16} />, subtitle: "What got done on a day, and how long it waited for you" },
  { id: "start", group: "Build", label: "New project", icon: <PlusIcon size={16} />, subtitle: "Describe an idea; your agent researches, proposes and sets up the repo" },
  { id: "compare", group: "Build", label: "Compare", icon: <CompareIcon size={16} />, subtitle: "Give one task to several agents and keep the best result" },
  { id: "projects", group: "Build", label: "Projects", icon: <FolderIcon size={16} />, subtitle: "Every agent's work, grouped by project" },
  { id: "graph", group: "Build", label: "Graph", icon: <GraphIcon size={16} />, subtitle: "Projects, sessions and sub-agents, connected" },
  { id: "insights", group: "Analyze", label: "Insights", icon: <SparkIcon size={16} />, subtitle: "What today is costing, and where it goes" },
  { id: "github", group: "Analyze", label: "GitHub", icon: <PrIcon size={16} />, subtitle: "Pull requests and issues, and how many your agents made" },
  { id: "report", group: "Analyze", label: "Report", icon: <ReportIcon size={16} />, subtitle: "Hours and spend per project, for a client or an expense report" },
  { id: "history", group: "Analyze", label: "History", icon: <ChartIcon size={16} />, subtitle: "Trends, projects and your working hours" },
  { id: "setup", group: "System", label: "Settings", icon: <SlidersIcon size={16} />, subtitle: "Agents, hooks, alerts and startup" },
  { id: "updates", group: "System", label: "Updates", icon: <RefreshIcon size={16} />, subtitle: "Your version of Jharoka and new releases" },
] as const;
export const GROUPS = ["Main", "Watch", "Build", "Analyze", "System"] as const;
export type PageId = (typeof PAGES)[number]["id"];
