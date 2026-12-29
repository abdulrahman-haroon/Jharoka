import { useEffect, useState, type ReactNode } from "react";
import { sessionHistory, voiceSurface, type AgentTask, type Dashboard, type DayActivity, type SessionRow } from "../api";
import { CheckIcon, ChevronIcon, CloseIcon } from "../components/Icons";
import { Mark } from "../components/ide/Mark";
import { providerName } from "../components/Agents";
import { DayStrip, spanTotal } from "../components/worklist/DayStrip";
import { ProjectMark } from "../components/ProjectMark";
import { NO_PROJECT } from "../features/projectOptions";
import { DecisionPanel } from "../components/worklist/DecisionPanel";
import { TaskBox } from "../components/worklist/TaskBox";
import { askOf, isCommand, wants } from "../features/ask";
import { busyText, clock, taskActivity, type ProjectInfo, type Tone } from "../features/projects";
import { useStored } from "../features/useStored";
import { useResize } from "../features/useResize";
import { useDayActivity } from "../features/useDayActivity";
import { useReviewed } from "../features/reviewed";
import type { VoiceInfo } from "../features/voice";
import { hourTicks, lastActive, past, selected, stripStart, workingSince, worklist, type Entry, type Item, type Pick, type Section } from "../features/worklist";
import { duration } from "../format";
import { AgentIcon } from "../components/Agents";

type Props = {
  data: Dashboard | null;
  tasks: AgentTask[];
  projects: ProjectInfo[];
  voice: VoiceInfo;
  onTask: (t: AgentTask) => void;
  onChat: (project: string, session: string) => void;
  onProject: (name: string) => void;
  onAdd: () => void;
  onAllSessions: () => void; onTimeline: () => void;
  onChange: () => void;
};

const EARLIER_SHOWN = 8;
const PAST_STEP = 25;
const ORDER = ["need", "review", "work", "earlier"] as const;
const LABEL: Record<Section, string> = { need: "Needs you", review: "Ready to review", work: "Working", earlier: "Earlier today" };
const TONE: Record<Section, Tone> = { need: "need", review: "done", work: "work", earlier: "idle" };

const dayOf = (at: string, label: string) => label === "Earlier today" || label === "Yesterday" ? clock(Date.parse(at)) : new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function activity(item: Item, section: Section) {
  if (section === "need") {
    const ask = askOf(item.source);
    const text = ask?.questions[0]?.question ?? ask?.detail.split("\n")[0] ?? (item.source.kind === "session" ? item.source.session.message : "");
    return { text: text || (ask ? wants(ask) : "Waiting for you"), mono: !!ask && ask.questions.length === 0 && isCommand(ask.tool) };
  }
  return { text: plainActivity(item, section), mono: false };
}

function plainActivity(item: Item, section: Section) {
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
  const expires = section === "need" ? askOf(item.source)?.expires : null;
  if (expires) return `${duration(expires - now)} left`;
  const at = lastActive(item, days) ?? item.since;
  return section === "earlier" ? clock(at) : duration(now - at);
}

function Timeline({ entries, days, start, now, selected, onPick, onOpen, onClose }: { entries: Entry[]; days: DayActivity; start: number; now: number; selected?: string; onPick: (e: Entry) => void; onOpen: (item: Item) => void; onClose: () => void }) {
  const rows = entries.filter((e) => e.item.session && days[e.item.session]?.length);
  const spans = rows.flatMap((e) => days[e.item.session!]);
  const ticks = hourTicks(start, now);
  return (
    <section className="wl-timeline" aria-label="Timeline">
      <header>
        <b>Today</b>
        {rows.length > 0 && <span className="wl-totals">Agents worked <b>{duration(spanTotal(spans, "work"))}</b> and waited <b>{duration(spanTotal(spans, "wait"))}</b> for you</span>}
        <span className="wl-legend">
          <span><i className="wl-bar-work" />Agent working</span>
          <span><i className="wl-bar-wait" />Replied, waiting for you</span>
        </span>
        <button type="button" className="ide-tool" aria-label="Hide the timeline" title="Hide the timeline" onClick={onClose}><CloseIcon size={13} /></button>
      </header>
      {rows.length === 0 ? <p className="wl-dim">No agent activity yet today.</p> : (
        <>
          <div className="wl-axis" aria-hidden="true">
            <span>Chat</span>
            <span className="wl-hours">
              {ticks.filter((t) => t.left < 93).map((t) => <span key={t.at} style={{ left: `${t.left}%` }}>{clock(t.at)}</span>)}
              <span className="wl-now">Now</span>
            </span>
            <span>Worked</span>
          </div>
          <ul>
            {rows.map((e) => {
              const mine = days[e.item.session!];
              const worked = duration(spanTotal(mine, "work"));
              const waited = duration(spanTotal(mine, "wait"));
              return (
                <li key={e.item.id}>
                  <button type="button" aria-pressed={e.item.id === selected} aria-label={`${e.item.title}, ${e.item.project}: worked ${worked}, waited for you ${waited}`} onClick={() => onPick(e)} onDoubleClick={() => onOpen(e.item)}>
                    <span className="wl-tl-name" title={`${e.item.project}: ${e.item.title}`}><ProjectMark project={e.item.project} /><span>{e.item.title}</span></span>
                    <DayStrip spans={mine} start={start} now={now} ticks={ticks} />
                    <span className="wl-tl-total" title={`Worked ${worked}, waited for you ${waited}`}>{worked}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

export function WorklistHome({ data, tasks, projects, voice, onTask, onChat, onProject, onAdd, onAllSessions, onTimeline, onChange }: Props) {
  const [reviewed, markReviewed] = useReviewed();
  const [pick, setPick] = useState<Pick | null>(null);
  const [timeline, setTimeline] = useStored("agentpulse.timeline", "on");
  const [panel, panelHandle] = useResize("agentpulse.panelWidth", 364, 290, 900, "right");
  const [wide, setWide] = useStored("agentpulse.panelWide", "");
  const loaded = useDayActivity();
  const [history, setHistory] = useState<SessionRow[]>([]);
  const [limit, setLimit] = useState(PAST_STEP);
  const changes = `${tasks.map((t) => t.status).join()}|${data?.sessions.map((s) => s.state).join()}`;
  useEffect(() => {
    const load = () => { sessionHistory().then(setHistory).catch(() => {}); };
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [changes]);
  const days = loaded ?? {};
  useEffect(() => { voiceSurface(true).catch(() => {}); return () => { voiceSurface(false).catch(() => {}); }; }, []);

  const now = Date.now();
  const lists = worklist({ tasks, sessions: data?.sessions ?? [], approvals: data?.approvals ?? [], unchecked: data?.unchecked ?? [], days }, reviewed, now);
  const shown = { ...lists, earlier: lists.earlier.slice(0, EARLIER_SHOWN) };
  const start = stripStart(days, now);
  const listed = new Set([...Object.values(lists).flat().map((i) => i.session), ...tasks.map((t) => t.session_id), ...(data?.sessions ?? []).filter((s) => s.background.length > 0).map((s) => s.id)].filter((id): id is string => !!id));
  const known = new Set([NO_PROJECT, ...projects.map((p) => p.name)]);
  const older = past(history.filter((r) => known.has(r.project)), listed, limit, now);
  const background = (data?.sessions ?? []).flatMap((s) => s.background.map((c) => ({ s, c })));
  const entries: Entry[] = ORDER.flatMap((section) => shown[section].map((item) => ({ item, section })));
  const current = selected(entries, pick);
  const currentId = current?.item.id;
  const currentSection = current?.section;
  const starting = pick?.section === "work" && !entries.some((e) => e.item.id === pick.id);
  const settled = !!loaded && !starting;
  // Holds on to what is shown, so a new request never replaces the one you are reading.
  useEffect(() => {
    if (currentId && currentSection && settled) setPick({ id: currentId, section: currentSection });
  }, [currentId, currentSection, settled]);
  const today = older.periods.find((p) => p.label === "Earlier today")?.rows ?? [];
  const visible = ORDER.filter((section) => shown[section].length > 0 || (section === "earlier" && today.length > 0));
  const position = entries.findIndex((e) => e.item.id === currentId);
  const choose = (e: Entry) => setPick({ id: e.item.id, section: e.section });

  const openChat = (item: Item) => {
    if (item.source.kind === "task") onTask(item.source.task);
    else if (item.session) onChat(item.project, item.session);
    else onProject(item.project);
  };
  const row = (item: Item, section: Section): ReactNode => {
    const what = activity(item, section);
    return (
      <button key={item.id} type="button" className="wl-row" aria-pressed={item.id === currentId} onClick={() => choose({ item, section })} onDoubleClick={() => openChat(item)} title="Double-click to open the chat">
        <Mark tone={TONE[section]} />
        <span className="wl-what"><b>{item.title}</b><span className={what.mono ? "sh-mono" : ""}>{what.text}</span></span>
        <span className="wl-project">{item.project}</span>
        <span className="wl-agent"><AgentIcon provider={item.provider} size={12} />{providerName(item.provider)}</span>
        <span className="wl-time">{rowTime(item, section, days, now)}</span>
      </button>
    );
  };

  const pastRow = (r: SessionRow, period: string) => (
    <button key={r.id} type="button" className="wl-row" onClick={() => onChat(r.project, r.id)}>
      <Mark tone="idle" />
      <span className="wl-what"><b>{r.marks.name || r.title}</b><span>{r.last_prompt}</span></span>
      <span className="wl-project">{r.project}</span>
      <span className="wl-agent"><AgentIcon provider={r.provider} size={12} />{providerName(r.provider)}</span>
      <span className="wl-time">{dayOf(r.last_active, period)}</span>
    </button>
  );

  return (
    <div className={`wl ${current ? "" : "wl-solo"}`} style={{ "--wl-panel": wide ? "58%" : `${panel}px` } as React.CSSProperties}>
      {current && !wide && <div className="wl-resize" aria-label="Resize the panel" {...panelHandle} />}
      <main className="wl-main">
        <h1 className="sr-only">Home</h1>
        <div className="wl-scroll">
          <TaskBox projects={projects} voice={voice} onStarted={(id) => { setPick({ id: `task:${id}`, section: "work" }); onChange(); }} onAdd={onAdd} />
          {projects.length === 0 && tasks.length === 0 && (
            <ol className="wl-start" aria-label="Get started">
              <li><div><b>Add a project folder</b><span>Or just use your agent once in any folder and it appears by itself.</span></div><button type="button" className="sh-btn sh-pri" onClick={onAdd}>Add a project</button></li>
              <li><div><b>Give an agent a task</b><span>Type it above, or keep working in your terminal or VS Code. Both show up here.</span></div></li>
              <li><div><b>See what changed, and undo it</b><span>Every turn lands on the Timeline with its files, cost and checks.</span></div><button type="button" className="sh-btn" onClick={onTimeline}>Open Timeline</button></li>
            </ol>
          )}
          {lists.need.length === 0 && (projects.length > 0 || tasks.length > 0) && (
            <p className="wl-calm">
              <CheckIcon size={15} />
              <span><b>Nothing needs you.</b> {lists.work.length === 0 ? "No agent is working right now." : `${plural(lists.work.length, "agent")} working.`}</span>
            </p>
          )}
          {background.length > 0 && (
            <details className="wl-section" open>
              <summary><ChevronIcon size={13} /><h2>Running in the background</h2><span>{background.length}</span></summary>
              <div className="wl-list">
                {background.map(({ s, c }, i) => (
                  <button key={`${s.id}:${i}`} type="button" className="wl-row" onClick={() => onChat(s.project, s.id)}>
                    <Mark tone="work" />
                    <span className="wl-what"><b>{c.label}</b><span>{s.title}</span></span>
                    <span className="wl-project">{s.project}</span>
                    <span className="wl-agent"><AgentIcon provider={s.provider} size={12} />{providerName(s.provider)}</span>
                    <span className="wl-time">{duration(now - Date.parse(c.started))}</span>
                  </button>
                ))}
              </div>
            </details>
          )}
          {visible.map((section) => (
            <details key={section} className="wl-section" open>
              <summary><ChevronIcon size={13} /><h2>{LABEL[section]}</h2><span>{lists[section].length + (section === "earlier" ? today.length : 0)}</span></summary>
              <div className="wl-list">{shown[section].map((item) => row(item, section))}{section === "earlier" && today.map((r) => pastRow(r, "Earlier today"))}</div>
              {section === "earlier" && lists.earlier.length > EARLIER_SHOWN && <button type="button" className="sh-link" onClick={onAllSessions}>{lists.earlier.length - EARLIER_SHOWN} more in Sessions</button>}
            </details>
          ))}
          {older.periods.filter((p) => p.label !== "Earlier today").map((period) => (
            <details key={period.label} className="wl-section" open>
              <summary><ChevronIcon size={13} /><h2>{period.label}</h2><span>{period.rows.length}</span></summary>
              <div className="wl-list">
                {period.rows.map((r) => pastRow(r, period.label))}
              </div>
            </details>
          ))}
          {older.left > 0 && <button type="button" className="sh-link wl-older" onClick={() => setLimit(limit + PAST_STEP)}>Show older chats ({older.left})</button>}
        </div>
        {timeline === "on"
          ? <Timeline entries={entries} days={days} start={start} now={now} selected={currentId} onPick={choose} onOpen={openChat} onClose={() => setTimeline("off")} />
          : <button type="button" className="wl-show-timeline" onClick={() => setTimeline("on")}>Show timeline</button>}
      </main>
      {current && <DecisionPanel key={current.item.id} item={current.item} section={current.section} position={`${position + 1} of ${entries.length}`} onPrev={entries.length > 1 ? () => choose(entries[(position + entries.length - 1) % entries.length]) : undefined} onNext={entries.length > 1 ? () => choose(entries[(position + 1) % entries.length]) : undefined} wide={!!wide} onWide={() => setWide(wide ? "" : "1")} onChat={openChat} onReviewed={markReviewed} onChange={onChange} />}
    </div>
  );
}
