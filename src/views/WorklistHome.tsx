import { useEffect, useState, type ReactNode } from "react";
import { voiceSurface, type AgentTask, type Dashboard, type DayActivity } from "../api";
import { CheckIcon } from "../components/Icons";
import { DayStrip } from "../components/worklist/DayStrip";
import { DecisionPanel } from "../components/worklist/DecisionPanel";
import { TaskBox } from "../components/worklist/TaskBox";
import { Tile } from "../components/worklist/Tile";
import { askOf, isCommand, wants } from "../features/ask";
import { busyText, clock, taskActivity, type ProjectInfo } from "../features/projects";
import { useDayActivity } from "../features/useDayActivity";
import { useReviewed } from "../features/reviewed";
import type { VoiceInfo } from "../features/voice";
import { lastActive, selected, stripStart, workingSince, worklist, type Entry, type Item, type Pick, type Section } from "../features/worklist";
import { duration } from "../format";

type Props = {
  data: Dashboard | null;
  tasks: AgentTask[];
  projects: ProjectInfo[];
  voice: VoiceInfo;
  onTask: (t: AgentTask) => void;
  onChat: (project: string, session: string) => void;
  onProject: (name: string) => void;
  onAdd: () => void;
  onAllSessions: () => void;
  onChange: () => void;
};

const EARLIER_SHOWN = 8;
const LISTS: { section: Exclude<Section, "need">; label: string }[] = [
  { section: "review", label: "Ready to review" },
  { section: "work", label: "Working" },
  { section: "earlier", label: "Earlier today" },
];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function activity(item: Item, section: Section) {
  if (item.big && section === "earlier") return "long chat, a new one costs less";
  if (item.source.kind === "task") {
    const { task } = item.source;
    return section === "review" ? (task.files.length ? `${plural(task.files.length, "file")} changed` : "no files changed") : taskActivity(task);
  }
  if (item.source.kind === "session" && section === "work") return item.source.session.message || busyText(item.source.session);
  return "finished";
}

function rowTime(item: Item, section: Section, days: DayActivity, now: number) {
  if (section === "work") return duration(now - workingSince(item, days));
  const at = lastActive(item, days) ?? item.since;
  return section === "earlier" ? clock(at) : duration(now - at);
}

function NeedCard({ item, days, now, selected, onPick }: { item: Item; days: DayActivity; now: number; selected: boolean; onPick: () => void }) {
  const ask = askOf(item.source);
  const at = lastActive(item, days);
  const text = ask?.questions[0]?.question ?? ask?.detail.split("\n")[0] ?? (item.source.kind === "session" ? item.source.session.message : "");
  const wait = ask?.expires ? `${duration(ask.expires - now)} left to answer` : at && duration(now - at);
  return (
    <button type="button" className="wl-card" aria-pressed={selected} onClick={onPick}>
      <span className="wl-card-top">
        <Tile project={item.project} />
        <span className="wl-names"><b>{item.title}</b><span>{item.project}</span></span>
      </span>
      {text && <span className={`wl-preview ${ask && isCommand(ask.tool) ? "sh-mono" : ""}`}>{text}</span>}
      <span className="wl-wait">{ask ? wants(ask) : "Waiting for you"}{wait && `, ${wait}`}</span>
    </button>
  );
}

function Legend({ start }: { start: number }) {
  return (
    <span className="wl-legend">
      <span><i className="wl-bar-work" />Agent worked</span>
      <span><i className="wl-bar-wait" />Waited for you</span>
      <span>Since {clock(start)}</span>
    </span>
  );
}

export function WorklistHome({ data, tasks, projects, voice, onTask, onChat, onProject, onAdd, onAllSessions, onChange }: Props) {
  const [reviewed, markReviewed] = useReviewed();
  const [pick, setPick] = useState<Pick | null>(null);
  const loaded = useDayActivity();
  const days = loaded ?? {};
  useEffect(() => { voiceSurface(true).catch(() => {}); return () => { voiceSurface(false).catch(() => {}); }; }, []);

  const now = Date.now();
  const lists = worklist({ tasks, sessions: data?.sessions ?? [], approvals: data?.approvals ?? [], unchecked: data?.unchecked ?? [], days }, reviewed, now);
  const shown = { ...lists, earlier: lists.earlier.slice(0, EARLIER_SHOWN) };
  const start = stripStart(days, now);
  const entries: Entry[] = (["need", "review", "work", "earlier"] as const).flatMap((section) => shown[section].map((item) => ({ item, section })));
  const current = selected(entries, pick);
  const currentId = current?.item.id;
  const currentSection = current?.section;
  const starting = pick?.section === "work" && !entries.some((e) => e.item.id === pick.id);
  const settled = !!loaded && !starting;
  // Holds on to what is shown, so a new request never replaces the one you are reading.
  useEffect(() => {
    if (currentId && currentSection && settled) setPick({ id: currentId, section: currentSection });
  }, [currentId, currentSection, settled]);
  const visible = LISTS.filter((l) => shown[l.section].length > 0);

  const openChat = (item: Item) => {
    if (item.source.kind === "task") onTask(item.source.task);
    else if (item.session) onChat(item.project, item.session);
    else onProject(item.project);
  };
  const row = (item: Item, section: Section): ReactNode => (
    <button key={item.id} type="button" className="wl-row" aria-pressed={item.id === currentId} onClick={() => setPick({ id: item.id, section })}>
      <Tile project={item.project} />
      <span className="wl-names"><b>{item.title}</b><span>{item.project}, {activity(item, section)}</span></span>
      <DayStrip spans={(item.session && days[item.session]) || []} start={start} now={now} />
      <span className="wl-time">{rowTime(item, section, days, now)}</span>
    </button>
  );

  return (
    <div className={`wl ${current ? "" : "wl-solo"}`}>
      <main className="wl-main">
        <div className="wl-column">
          <h1 className="sr-only">Home</h1>
          <TaskBox projects={projects} voice={voice} onStarted={(id) => { setPick({ id: `task:${id}`, section: "work" }); onChange(); }} onAdd={onAdd} />
          {lists.need.length === 0 ? (
            <p className="wl-calm">
              <CheckIcon size={16} />
              <span><b>Nothing needs you.</b> {lists.work.length === 0 ? "No agent is working right now." : `${plural(lists.work.length, "agent")} working.`}</span>
            </p>
          ) : (
            <section className="wl-section" aria-labelledby="wl-need">
              <h2 id="wl-need">Needs you</h2>
              <div className="wl-cards">
                {lists.need.map((item) => <NeedCard key={item.id} item={item} days={days} now={now} selected={item.id === currentId} onPick={() => setPick({ id: item.id, section: "need" })} />)}
              </div>
            </section>
          )}
          {visible.map(({ section, label }, i) => (
            <section key={section} className="wl-section" aria-labelledby={`wl-${section}`}>
              <div className="wl-section-head">
                <h2 id={`wl-${section}`}>{label}</h2>
                {i === 0 && <Legend start={start} />}
              </div>
              <div className="wl-list">{shown[section].map((item) => row(item, section))}</div>
              {section === "earlier" && lists.earlier.length > EARLIER_SHOWN && <button type="button" className="sh-link" onClick={onAllSessions}>{lists.earlier.length - EARLIER_SHOWN} more in Sessions</button>}
            </section>
          ))}
        </div>
      </main>
      {current && <DecisionPanel key={current.item.id} item={current.item} section={current.section} onChat={openChat} onReviewed={markReviewed} onChange={onChange} />}
    </div>
  );
}
