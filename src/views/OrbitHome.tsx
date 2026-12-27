import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { projectLink, projectLinks, decidePermission, taskDecide, taskWorktreeAccept, taskWorktreeDiscard, voiceSubmitText, voiceSurface, type AgentTask, type Approval, type Dashboard, type Session } from "../api";
import { ApprovalCard } from "../components/ApprovalCard";
import { GroupTabs } from "../components/GroupTabs";
import type { GroupInfo } from "../features/groups";
import { providerName } from "../components/Agents";
import { PlusIcon, MessageIcon } from "../components/Icons";
import { useSharedDraft } from "../features/draft";
import { useWaitingFiles } from "../features/useWaitingFiles";
import { VoicePics } from "../components/VoicePics";
import { VoiceStatus } from "../components/VoiceStatus";
import { busyText, clock, initials, isBusy, limitLabel, limitLevel, sameProject, taskActivity, taskTitle, taskTone, type ProjectInfo, type Tone } from "../features/projects";
import { MicButton, type VoiceInfo } from "../features/voice";
import { baseProject, bigChats, buckets, lastReply, layout, moonsOf, reviewKey, reviewQueue } from "../features/workspace";
import { useReviewed } from "../features/reviewed";
import { ReviewPanel } from "../components/orbit/ReviewPanel";
import { Moons, moonSummary } from "../components/orbit/Moons";
import { QuietChip } from "../components/orbit/QuietChip";
import { InfoTip } from "../components/InfoTip";
import { useZoom } from "../components/orbit/useZoom";
import { NodeCard, type Related } from "../components/orbit/NodeCard";
import { edgesOf, families, neighbours } from "../features/links";
import { useRemote } from "../features/useRemote";
import { money, since, staleNote, tokens } from "../format";
import "../orbit-core.css";
import { AgentIcon } from "../components/Agents";

type Props = {
  data: Dashboard | null;
  tasks: AgentTask[];
  projects: ProjectInfo[];
  groups: GroupInfo[];
  group: string;
  onGroup: (key: string) => void;
  voice: VoiceInfo;
  onProject: (name: string) => void;
  onTask: (t: AgentTask) => void;
  onChat: (project: string, session: string) => void;
  onAdd: () => void;
  onChange: () => void;
};

const LABEL_ROOM = 84;
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function Ring({ tone, size }: { tone: Tone; size: number }) {
  const r = size / 2 - 1;
  const c = 2 * Math.PI * r;
  return (
    <svg className={`orbit-ring orbit-ring-${tone}`} width={size} height={size} aria-hidden="true">
      <circle className="orbit-ring-track" cx={size / 2} cy={size / 2} r={r} />
      <circle className="orbit-ring-arc" cx={size / 2} cy={size / 2} r={r} strokeDasharray={tone === "work" ? `${c * 0.62} ${c * 0.38}` : undefined} />
    </svg>
  );
}

function Core({ level }: { level: number }) {
  const layer = (name: string, d: string) => (
    <svg className={`ocore-layer ${name}`} viewBox="0 0 100 100"><path d={d} /></svg>
  );
  const chevron = "M44 38L56 50L44 62";
  return (
    <span className="ocore-face" style={{ "--lvl": Math.min(1, level * 4) } as CSSProperties} aria-hidden="true">
      <span className="ocore-halo" />
      <svg className="ocore-layer ocore-track" viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" /></svg>
      <svg className="ocore-layer ocore-spin" viewBox="0 0 100 100"><circle className="ocore-arc" cx="50" cy="50" r="48" pathLength="100" /><circle className="ocore-moon" cx="98" cy="50" r="2" /></svg>
      <span className="ocore-ripple" />
      <span className="ocore-ripple ocore-ripple-2" />
      <span className="ocore-disc">
        <span className="ocore-hinge ocore-hinge-l">{layer("ocore-brace", "M40 27H38Q31 27 31 34V43Q31 50 24 50Q31 50 31 57V66Q31 73 38 73H40")}</span>
        <span className="ocore-hinge ocore-hinge-r">{layer("ocore-brace", "M60 27H62Q69 27 69 34V43Q69 50 76 50Q69 50 69 57V66Q69 73 62 73H60")}</span>
        {layer("ocore-prompt ocore-prompt-1", chevron)}
        {layer("ocore-prompt ocore-prompt-2", chevron)}
        <span className="ocore-bars"><i /><i /><i /></span>
      </span>
    </span>
  );
}

function NeedTask({ t, onOpen, onError, onDone }: { t: AgentTask; onOpen: () => void; onError: (m: string) => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <>
      {t.pending.map((r) => {
        const decide = (allow: boolean) => { setBusy(true); taskDecide(t.id, r.request_id, allow).then(onDone).catch((e) => onError(String(e))).finally(() => setBusy(false)); };
        return (
          <div key={r.request_id} className="orbit-need">
            <div className="orbit-row-top"><span className="orbit-name">{t.project}</span><span className="sh-s sh-t3">{since(t.started)}</span></div>
            {r.kind === "question" ? (
              <>
                <div className="sh-s sh-t2">{providerName(t.agent)} has a question</div>
                {r.questions[0] && <div className="orbit-quote">{r.questions[0].question}</div>}
                <div className="orbit-actions"><button type="button" className="sh-btn sh-pri" onClick={onOpen}>Answer</button></div>
              </>
            ) : (
              <>
                <div className="sh-s sh-t2">{providerName(t.agent)} wants to {lower(r.summary)}{r.destructive && <span className="orbit-danger"> · can delete files</span>}</div>
                <pre className="orbit-cmd sh-mono">{r.detail.split("\n").slice(0, 4).join("\n")}</pre>
                <div className="orbit-actions">
                  <button type="button" className="sh-btn sh-pri" disabled={busy} onClick={() => decide(true)}>Allow once</button>
                  <button type="button" className="sh-btn" disabled={busy} onClick={() => decide(false)}>Deny</button>
                  <span className="sh-grow" />
                  <button type="button" className="sh-btn sh-ghost" onClick={onOpen}><MessageIcon size={14} />Open</button>
                </div>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}

function NeedApproval({ a, now, onError }: { a: Approval; now: number; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const left = Math.max(0, Math.round((Date.parse(a.expires_at) - now) / 1000));
  const decide = (allow: boolean) => { setBusy(true); decidePermission(a.request_id, allow, "").catch((e) => { onError(String(e)); setBusy(false); }); };
  return (
    <div className="orbit-need">
      <div className="orbit-row-top"><span className="orbit-name">{a.project}</span><span className="sh-s sh-t3">{left > 0 ? `${left}s left` : "expired"}</span></div>
      <div className="sh-s sh-t2">Claude wants to use {a.tool_name} · {a.session_title}</div>
      {(a.summary || a.detail) && <pre className="orbit-cmd sh-mono">{(a.summary || a.detail).split("\n").slice(0, 4).join("\n")}</pre>}
      <div className="orbit-actions">
        <button type="button" className="sh-btn sh-pri" disabled={busy || left === 0} onClick={() => decide(true)}>Allow once</button>
        <button type="button" className="sh-btn" disabled={busy || left === 0} onClick={() => decide(false)}>Deny</button>
      </div>
    </div>
  );
}

type Event = { at: number; project: string; text: string };

function activity(tasks: AgentTask[], sessions: Session[]): Event[] {
  const out: Event[] = [];
  for (const t of tasks) {
    const at = Date.parse(t.started);
    out.push({ at, project: "You", text: `asked Claude in ${t.project}: “${taskTitle(t)}”` });
    if (t.status === "waiting") out.push({ at: Date.now(), project: t.project, text: t.pending[0]?.kind === "question" ? "has a question for you" : `wants to ${lower(t.pending[0]?.summary ?? "continue")}` });
    if (t.status === "error") out.push({ at: at + 1, project: t.project, text: "task failed" });
  }
  for (const s of sessions) {
    const at = Date.parse(s.state_since ?? s.last_active);
    const who = providerName(s.provider);
    const title = s.title ? ` “${s.title}”` : "";
    if (s.state === "needs_you") out.push({ at, project: baseProject(s.project), text: `${who} needs you${title ? ` in${title}` : ""}` });
    else if (s.state === "working") out.push({ at: Date.parse(s.state_since ?? s.started), project: baseProject(s.project), text: `${who} started working${title ? ` on${title}` : ""}` });
    else if (s.state === "done") out.push({ at, project: baseProject(s.project), text: `finished${title}` });
    else out.push({ at: Date.parse(s.last_active), project: baseProject(s.project), text: s.closed ? "session closed" : "went quiet" });
  }
  return out.filter((e) => Number.isFinite(e.at)).sort((a, b) => b.at - a.at).slice(0, 14);
}

function CostBars({ days }: { days: { date: string; cost: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (days.length < 2) return null;
  const w = 256;
  const h = 56;
  const gap = 4;
  const bw = (w - gap * (days.length - 1)) / days.length;
  const max = Math.max(...days.map((d) => d.cost), 0.0001);
  const earlier = days.slice(0, -1);
  const avg = earlier.reduce((s, d) => s + d.cost, 0) / earlier.length;
  const avgY = h - 2 - (avg / max) * (h - 8);
  return (
    <figure className="cost-chart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Cost per day over the last ${days.length} days; the dashed line is the average of the earlier days, ${money(avg)}`}>
        <line x1="0" x2={w} y1={avgY} y2={avgY} className="cost-avg" />
        {days.map((d, i) => {
          const bh = Math.max(2, (d.cost / max) * (h - 8));
          const x = i * (bw + gap);
          return (
            <g key={d.date} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={x - gap / 2} y="0" width={bw + gap} height={h} className="cost-hit" />
              <rect x={x} y={h - 2 - bh} width={bw} height={bh} rx="2" className={`${i === days.length - 1 ? "cost-now" : "cost-bar"} ${hover === i ? "cost-on" : ""}`} />
            </g>
          );
        })}
      </svg>
      <figcaption className="sh-s sh-t3" aria-live="off">
        {hover === null
          ? <><span>{days.length} days</span><span>avg {money(avg)} a day</span></>
          : <><span>{new Date(`${days[hover].date}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span><span className="sh-t1">{money(days[hover].cost)}</span></>}
      </figcaption>
    </figure>
  );
}

export function OrbitHome({ data, tasks, projects: everyProject, groups, group, onGroup, voice, onProject, onTask, onChat, onAdd, onChange }: Props) {
  const projects = group ? everyProject.filter((p) => p.group === group) : everyProject;
  const [fieldRef, size] = useSize<HTMLDivElement>();
  const zoom = useZoom(fieldRef, size);
  const [openChip, setOpenChip] = useState<string | null>(null);
  const [reviewed, markReviewed] = useReviewed();
  const [picked, setPicked] = useState<string | null>(null);
  const [manual, setManual] = useState<[string, string][]>([]);
  const [hot, setHot] = useState<string | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const leaving = useRef<number>(0);
  const remote = useRemote();
  useEffect(() => { projectLinks().then(setManual).catch(() => {}); }, []);
  useEffect(() => {
    if (!linking) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setLinking(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [linking]);
  const [peek, setPeek] = useState<string | null>(null);
  const enter = (name: string) => {
    window.clearTimeout(leaving.current);
    setHot(name);
    leaving.current = window.setTimeout(() => setPeek(name), 260);
  };
  const leave = () => { window.clearTimeout(leaving.current); setHot(null); setPeek(null); };
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyNote, setCopyNote] = useState("");
  const [text, setText] = useSharedDraft();
  useEffect(() => { voiceSurface(true).catch(() => {}); return () => { voiceSurface(false).catch(() => {}); }; }, []);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const { pics, setPics, take } = useWaitingFiles(setError);
  const input = useRef<HTMLInputElement>(null);
  const now = useNow(1000);
  const sessions = data?.sessions ?? [];
  const taskSessions = new Set(tasks.map((t) => t.session_id).filter(Boolean));
  const outsideSessions = sessions.filter((s) => !taskSessions.has(s.id));
  const needTasks = tasks.filter((t) => t.pending.length > 0);
  const approvals = data?.approvals ?? [];
  const needSessions = outsideSessions.filter((s) => s.state === "needs_you" && !approvals.some((a) => sameProject(a.project, s.project)));
  const view = voice.view;
  const phase = view?.phase ?? "idle";
  const target = projects[0]?.name ?? "a project";
  const working = projects.some((p) => p.tone === "work");
  const needing = projects.some((p) => p.tone === "need") || approvals.length > 0;

  const running = [
    ...tasks.filter((t) => t.status === "working" || t.status === "idle").map((t) => ({ key: t.id, tone: taskTone(t.status), name: t.project, time: since(t.started), sub: `${providerName(t.agent)} · ${taskActivity(t)}`, open: () => onTask(t), working: t.status === "working" })),
    ...outsideSessions.filter((s) => isBusy(s) || s.state === "done").map((s) => ({ key: s.id, tone: (isBusy(s) ? "work" : "done") as Tone, name: s.project, time: isBusy(s) ? since(s.state_since ?? s.started) : `${since(s.last_active)} ago`, sub: `${providerName(s.provider)} · ${s.state === "working" ? (s.message || s.title || "working") : s.agents_running > 0 ? busyText(s) : s.title ? `done: ${s.title}` : "done"}`, open: () => onChat(s.project, s.id), working: isBusy(s) })),
  ];
  const runList: [string, string, typeof running, string][] = [
    ["orbit-running", "Running", running.filter((r) => r.working), "No agent is working right now."],
    ["orbit-recent", "Recently finished", running.filter((r) => !r.working).slice(0, 8), "Nothing finished yet."],
  ];

  const queue = useMemo(() => reviewQueue(tasks, reviewed), [tasks, reviewed]);
  const finished = queue.slice(0, 5);
  const current = queue.find((t) => t.id === picked) ?? null;
  useEffect(() => setCopyNote(""), [picked]);
  const currentIndex = current ? queue.indexOf(current) : -1;
  const step = (from: number) => queue[(from + 1) % queue.length]?.id ?? null;
  const finishCopy = (work: Promise<unknown>) => {
    setCopyBusy(true);
    setCopyNote("");
    work
      .then(() => { setPicked(null); onChange(); })
      .catch((e) => setCopyNote(String(e)))
      .finally(() => setCopyBusy(false));
  };
  const events = useMemo(() => activity(tasks, sessions), [tasks, sessions]);

  const { w, h } = size;
  const cx = w / 2;
  const cy = h / 2;
  const reach = Math.max(Math.min(w / 2 - 90, h / 2 - LABEL_ROOM), 120);
  const orb = Math.round(Math.max(60, Math.min(104, reach * 0.28)));
  const rIn = Math.max(reach * 0.62, orb / 2 + 64);
  const R = Math.max(rIn + 72, reach);
  const moons = useMemo(() => moonsOf(tasks, sessions, Date.now(), reviewed), [tasks, sessions, reviewed]);
  const everyName = useMemo(() => everyProject.map((p) => p.name), [everyProject]);
  const family = useMemo(() => families(everyName), [everyName]);
  const edges = useMemo(() => edgesOf(everyName, manual), [everyName, manual]);
  const arranged = useMemo(
    () => (w > 0 ? layout(buckets(projects, moons), { cx, cy, rIn, rOut: R, spacing: 128 }, family) : { placed: [], chips: [] }),
    [projects, moons, w, cx, cy, rIn, R, family],
  );
  const heavy = useMemo(() => bigChats(moons), [moons]);
  const infoOf = new Map(projects.map((p) => [p.name, p]));
  const nodes = arranged.placed.flatMap((n) => {
    const p = infoOf.get(n.name);
    return p ? [{ ...n, p }] : [];
  });
  const hidden = arranged.chips.reduce((n, c) => n + c.names.length, 0);
  const at = new Map(nodes.map((n) => [n.p.name, n]));
  const linked = hot ? neighbours(edges, hot) : [];
  const related = hot && linked.length > 0 ? new Set([hot, ...linked]) : null;
  const threads = edges.flatMap((e) => {
    const a = at.get(e.a);
    const b = at.get(e.b);
    if (!a || !b) return [];
    const sameCapsule = e.kind === "family" && a.ring === b.ring;
    const on = hot !== null && (e.a === hot || e.b === hot);
    if (sameCapsule && !on) return [];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const bend = 0.5;
    return [{ key: `${e.a}|${e.b}`, d: `M ${a.x} ${a.y} Q ${cx + (mx - cx) * bend} ${cy + (my - cy) * bend} ${b.x} ${b.y}`, kind: e.kind, on }];
  });
  const peekNode = peek && peek === hot ? at.get(peek) : undefined;
  const cardWidth = Math.min(280, Math.max(200, w - 24));
  const cardStyle = (() => {
    if (!peekNode) return {};
    const sx = peekNode.x * zoom.view.scale + zoom.view.x;
    const sy = peekNode.y * zoom.view.scale + zoom.view.y;
    if (w < 560) return { left: 8, top: 8, width: cardWidth };
    const toward = { x: cx * zoom.view.scale + zoom.view.x - sx, y: cy * zoom.view.scale + zoom.view.y - sy };
    const len = Math.hypot(toward.x, toward.y) || 1;
    const ux = toward.x / len;
    const uy = toward.y / len;
    const edge = Math.max(8, Math.min(w - cardWidth - 8, sx - cardWidth / 2));
    if (Math.abs(uy) >= Math.abs(ux)) {
      return uy < 0 ? { left: edge, bottom: Math.max(8, h - (sy - 46)), width: cardWidth } : { left: edge, top: Math.min(h - 120, sy + 68), width: cardWidth };
    }
    const top = Math.max(8, Math.min(h - 170, sy - 40));
    return ux > 0 ? { left: Math.min(w - cardWidth - 8, sx + 52), top, width: cardWidth } : { left: Math.max(8, sx - 52 - cardWidth), top, width: cardWidth };
  })();
  const relatedOf = (name: string): Related[] => edges.flatMap((e) => {
    const other = e.a === name ? e.b : e.b === name ? e.a : null;
    const info = other ? infoOf.get(other) ?? everyProject.find((p) => p.name === other) : null;
    return other && info ? [{ name: other, tone: info.tone, sub: info.sub, kind: e.kind }] : [];
  });
  const toggleLink = (a: string, b: string) => {
    const yours = edges.some((e) => e.kind === "yours" && ((e.a === a && e.b === b) || (e.a === b && e.b === a)));
    projectLink(a, b, !yours).then(setManual).catch((e) => setError(String(e)));
  };

  const submit = () => {
    const words = text.trim();
    if (!words) return;
    setSending(true);
    setError("");
    voiceSubmitText(words).then(() => setText("")).catch((e) => setError(String(e))).finally(() => setSending(false));
  };
  const agents = new Set(sessions.map((s) => s.provider)).size + (tasks.length && !sessions.some((s) => s.provider === "claude") ? 1 : 0);

  return (
    <div className="orbit">
      <aside className="orbit-side orbit-left" aria-label="What needs you and what is running">
        <section className="orbit-sec" aria-labelledby="orbit-needs">
          <h2 id="orbit-needs" className="sh-cap">Needs you</h2>
          {needTasks.length + approvals.length + needSessions.length === 0 && <p className="sh-s sh-t3 orbit-empty">Nothing is waiting for you.</p>}
          {needTasks.map((t) => <NeedTask key={t.id} t={t} onOpen={() => onTask(t)} onError={setError} onDone={onChange} />)}
          {approvals.map((a) => a.tool_name === "AskUserQuestion" ? <ApprovalCard key={a.request_id} a={a} compact /> : <NeedApproval key={a.request_id} a={a} now={now} onError={setError} />)}
          {needSessions.map((s) => (
            <div key={s.id} className="orbit-need">
              <div className="orbit-row-top"><span className="orbit-name">{s.project}</span><span className="sh-s sh-t3">{since(s.state_since ?? s.last_active)}</span></div>
              <div className="sh-s sh-t2">{providerName(s.provider)} · {s.message || "waiting for you"}</div>
              <div className="orbit-actions"><button type="button" className="sh-btn" onClick={() => onChat(s.project, s.id)}><MessageIcon size={14} />Open</button></div>
            </div>
          ))}
        </section>
        {finished.length > 0 && (
          <section className="orbit-sec" aria-labelledby="orbit-finished">
            <h2 id="orbit-finished" className="sh-cap">Ready for review</h2>
            {finished.map((t) => {
              const reply = lastReply(t).replace(/\s+/g, " ");
              return (
                <button key={t.id} type="button" className={`orbit-run ${t.id === picked ? "orbit-run-on" : ""}`} aria-pressed={t.id === picked} onClick={() => setPicked(t.id === picked ? null : t.id)}>
                  <span className="sh-dot sh-done" aria-hidden="true" />
                  <span className="orbit-run-body">
                    <span className="orbit-row-top"><span className="orbit-name">{t.project}</span><span className="sh-s sh-t3">{t.files.length ? `${t.files.length} file${t.files.length === 1 ? "" : "s"} changed` : "no files changed"}</span></span>
                    <span className="sh-s sh-t3 orbit-summary">{reply.length > 160 ? `${reply.slice(0, 160)}…` : reply}</span>
                  </span>
                </button>
              );
            })}
            <p className="sh-s sh-t3 orbit-empty">Pick one to review it here, or open it to carry on in the same chat.</p>
          </section>
        )}
        {runList.map(([id, title, rows, empty]) => (
          <section key={id} className="orbit-sec" aria-labelledby={id}>
            <h2 id={id} className="sh-cap">{title}</h2>
            {rows.length === 0 && <p className="sh-s sh-t3 orbit-empty">{empty}</p>}
            {rows.map((r) => (
              <button key={r.key} type="button" className="orbit-run" onClick={r.open}>
                <span className={`sh-dot sh-${r.tone}`} aria-hidden="true" />
                <span className="orbit-run-body">
                  <span className="orbit-row-top"><span className="orbit-name">{r.name}</span><span className="sh-s sh-t3">{r.time}</span></span>
                  <span className="sh-s sh-t3 orbit-clip">{r.sub}</span>
                </span>
              </button>
            ))}
          </section>
        ))}
        {heavy.length > 0 && (
          <section className="orbit-sec" aria-labelledby="orbit-heavy">
            <h2 id="orbit-heavy" className="sh-cap">Getting expensive</h2>
            {heavy.map((m) => (
              <button key={m.id} type="button" className="orbit-run" onClick={() => (m.session ? onChat(m.project, m.session) : onProject(m.project))}>
                <span className="sh-dot sh-need" aria-hidden="true" />
                <span className="orbit-run-body">
                  <span className="orbit-row-top"><span className="orbit-name">{m.project}</span><span className="sh-s sh-t3">{m.contextPct}% full</span></span>
                  <span className="sh-s sh-t3 orbit-summary">Every turn re-reads all of it. A new chat with a summary costs less.</span>
                </span>
              </button>
            ))}
          </section>
        )}
        <section className="orbit-sec orbit-try" aria-labelledby="orbit-try">
          <h2 id="orbit-try" className="sh-cap">Try saying</h2>
          {[
            [`Ask Claude in ${target} to `, `“Ask Claude in ${target} to …”`],
            [`Open ${target}`, `“Open ${target}”`],
            ["What's running?", "“What's running?”"],
            [`Compare agents in ${target}, `, `“Compare agents in ${target}, …”`],
          ].map(([fill, shown]) => (
            <button key={shown} type="button" className="orbit-say" onClick={() => { setText(fill); input.current?.focus(); }}>{shown}</button>
          ))}
        </section>
        <div className="sh-grow" />
        {data && (
          <section className="orbit-today" aria-labelledby="orbit-today">
            <h2 id="orbit-today" className="sh-cap">Today</h2>
            <div className="orbit-money"><span>{money(data.today_cost)}</span><span className="sh-s sh-t3">at API prices</span></div>
            <CostBars days={data.daily.slice(-14)} />
            <div className="sh-s sh-t3">{data.today_requests} requests · {data.today_sessions} sessions · {tokens(data.today_tokens)} tokens</div>
          </section>
        )}
      </aside>

      <main className="orbit-stage" aria-label="Projects">
        <div className="orbit-top">
          <GroupTabs groups={groups} value={group} total={everyProject.length} onChange={onGroup} />
          <div className="orbit-tools" role="group" aria-label="Add a project and zoom">
            <button type="button" className="orbit-tool" onClick={onAdd} aria-label="Add or clone a project"><PlusIcon size={14} /><span>Add</span></button>
            <QuietChip groups={arranged.chips.map((c) => ({ label: groups.find((g) => g.key === c.group)?.label ?? c.group, names: c.names }))} open={openChip === "quiet"} onToggle={() => setOpenChip(openChip === "quiet" ? null : "quiet")} onClose={() => setOpenChip(null)} onPick={onProject} />
            <InfoTip label="How to read the orbit" align="right">
              Each small circle around a project is one chat. Its colour is its state: amber needs you, blue is running, green is a finished chat waiting for your review, grey is idle. The arc around it shows how full its context is, and a red arc means it is nearly full (75% or more), so a new chat or /compact would be cheaper. Hover a project for a quick look, click it to open it, and right-click it to link it with another project.
            </InfoTip>
            <span className="orbit-tools-sep" aria-hidden="true" />
            <button type="button" className="orbit-tool" onClick={zoom.zoomOut} aria-label="Zoom out">−</button>
            <button type="button" className="orbit-tool orbit-tool-pct" onClick={zoom.reset} aria-label="Reset zoom">{Math.round(zoom.view.scale * 100)}%</button>
            <button type="button" className="orbit-tool" onClick={zoom.zoomIn} aria-label="Zoom in">+</button>
          </div>
        </div>
        <div className={`orbit-field ${working ? "orbit-field-work" : ""} ${zoom.dragging ? "orbit-field-drag" : ""}`} ref={fieldRef} {...zoom.bind}>
          {w > 0 && (
            <div className="orbit-world" style={{ transform: `translate(${zoom.view.x}px, ${zoom.view.y}px) scale(${zoom.view.scale})` }}>
              <svg className="orbit-svg" width={w} height={h} aria-hidden="true">
                <circle className="orbit-line" cx={cx} cy={cy} r={R * 0.36} />
                <circle className="orbit-line orbit-line-2" cx={cx} cy={cy} r={rIn} />
                <circle className="orbit-line orbit-line-3" cx={cx} cy={cy} r={R} />
                <g className="orbit-sweep orbit-sweep-a" style={{ transformOrigin: `${cx}px ${cy}px` }}>
                  <circle cx={cx} cy={cy} r={rIn} strokeDasharray={`${rIn * 0.7} ${rIn * 10}`} />
                </g>
                <g className="orbit-sweep orbit-sweep-b" style={{ transformOrigin: `${cx}px ${cy}px` }}>
                  <circle cx={cx} cy={cy} r={R} strokeDasharray={`${R * 0.4} ${R * 10}`} />
                </g>
                {threads.map((t) => <path key={t.key} className={`orbit-thread orbit-thread-${t.kind} ${t.on ? "orbit-thread-on" : hot ? "orbit-thread-dim" : ""}`} d={t.d} />)}
                {nodes.filter((n) => n.p.tone === "need").map((n) => {
                  const dx = n.x - cx;
                  const dy = n.y - cy;
                  const d = Math.hypot(dx, dy) || 1;
                  const from = orb / 2 + 10;
                  return <line key={n.p.name} className="orbit-link" x1={cx + (dx / d) * from} y1={cy + (dy / d) * from} x2={n.x - (dx / d) * 26} y2={n.y - (dy / d) * 26} />;
                })}
              </svg>
              <div className={`ocore ocore-${phase} ${needing ? "ocore-need" : working ? "ocore-busy" : ""}`} style={{ left: cx, top: cy, width: orb + 32, height: orb + 32 }}>
                <Core level={phase === "listening" ? view?.level ?? 0 : 0} />
                <span className="sr-only" role="status">{phase === "listening" ? "Listening" : phase === "working" ? "Understanding what you said" : needing ? "Something needs you" : working ? "Agents are working" : "All quiet"}</span>
              </div>
              {threads.map((t) => <span key={`s${t.key}`} className={`orbit-spark orbit-spark-${t.kind} ${t.on ? "orbit-spark-on" : hot ? "orbit-spark-dim" : ""}`} style={{ offsetPath: `path("${t.d}")` }} aria-hidden="true" />)}
              {nodes.map(({ p, x, y, moons: own }) => (
                <button key={p.name} type="button" className={`orbit-node orbit-node-${p.tone} ${related && !related.has(p.name) ? "orbit-node-dim" : ""} ${linking === p.name ? "orbit-node-linking" : ""}`} style={{ left: x, top: y }} onMouseEnter={() => enter(p.name)} onMouseLeave={leave} onFocus={() => enter(p.name)} onBlur={leave} onContextMenu={(e) => { e.preventDefault(); setLinking(p.name); leave(); }} onClick={() => (linking && linking !== p.name ? (toggleLink(linking, p.name), setLinking(null)) : linking ? setLinking(null) : onProject(p.name))} aria-label={linking && linking !== p.name ? `Link ${linking} with ${p.name}` : `${p.name}: ${p.sub}, ${moonSummary(own)}. Open in Workspace`}>
                  <span className="orbit-disc">
                    {initials(p.name)}
                    <Ring tone={p.tone} size={48} />
                    <Moons moons={own} />
                    {p.pending > 0 && <span className="orbit-badge">{p.pending}</span>}
                  </span>
                  <span className="orbit-label">{p.name}</span>
                  <span className={`orbit-sub ${p.tone === "need" ? "orbit-sub-need" : ""}`}>{p.sub}</span>
                </button>
              ))}
              {projects.length === 0 && <p className="orbit-hint-empty sh-s sh-t3" style={{ top: cy + orb / 2 + 28 }}>Add a folder or clone a repository to see it here.</p>}
            </div>
          )}
          {peekNode && !linking && !zoom.dragging && (
            <NodeCard
              name={peekNode.p.name}
              sub={peekNode.p.sub}
              tone={peekNode.p.tone}
              moons={peekNode.moons}
              related={relatedOf(peekNode.p.name)}
              remote={remote}
              style={cardStyle}
            />
          )}
          {linking && (
            <div className="orbit-linkbar" data-no-zoom role="status">
              <span>Pick the project to link with <b>{linking}</b>. Pick a linked one again to remove the link.</span>
              <button type="button" className="sh-btn" onClick={() => setLinking(null)}>Cancel</button>
            </div>
          )}
        </div>

        {current && (
          <ReviewPanel
            task={current}
            index={currentIndex}
            total={queue.length}
            busy={copyBusy}
            note={copyNote}
            onOpen={() => onTask(current)}
            onAsk={() => { setText(`Ask Claude in ${current.project} to `); input.current?.focus(); }}
            onReviewed={() => { markReviewed(reviewKey(current)); setPicked(queue.length > 1 ? step(currentIndex) : null); }}
            onNext={() => setPicked(step(currentIndex))}
            onClose={() => setPicked(null)}
            onAccept={() => finishCopy(taskWorktreeAccept(current.id))}
            onDiscard={() => finishCopy(taskWorktreeDiscard(current.id))}
          />
        )}
        <div className="orbit-dock">
          <VoiceStatus voice={voice} onError={setError} />
          <form className="orbit-bar" onDragOver={(e) => e.preventDefault()} onDrop={(e) => take(e.dataTransfer.files, e)} onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <input
              ref={input}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={`Ask Claude in ${target} to …`}
              aria-label="Tell Jharoka what to do"
             
              onPaste={(e) => take(e.clipboardData.files, e)}
              spellCheck
            />
            <MicButton voice={voice} onError={setError} />
            <button type="submit" className="sh-btn sh-pri" disabled={sending || !text.trim()}>Send</button>
          </form>
          <VoicePics pics={pics} onPics={setPics} onError={setError} />
          {error && <p className="sh-error orbit-error" role="alert">{error}<button type="button" className="sh-link" onClick={() => setError("")}>Dismiss</button></p>}
        </div>
        <div className="orbit-foot sh-s sh-t3">
          <span>Say a project name, or click a node to open it. Scroll to zoom, drag to move</span>
          <span>{projects.length} project{projects.length === 1 ? "" : "s"}{hidden > 0 ? `, ${hidden} quiet` : ""} · {agents} agent{agents === 1 ? "" : "s"}</span>
        </div>
      </main>

      <aside className="orbit-side orbit-right" aria-label="Plan usage and activity">
        <section className="orbit-sec" aria-labelledby="orbit-plan">
          <h2 id="orbit-plan" className="sh-cap">Plan usage</h2>
          {(data?.limits ?? []).length === 0 && <p className="sh-s sh-t3 orbit-empty">No plan usage reported yet.</p>}
          {(data?.limits ?? []).map((l) => (
            <div key={`${l.provider}-${l.window}`} className="orbit-meter" title={l.estimate ? "Estimate from the logs on this PC" : l.detail ?? undefined}>
              <span><AgentIcon provider={l.provider} size={11} />{providerName(l.provider)} · {l.window}</span>
              <span className={`sh-s sh-t2 ${limitLevel(l.used_percent)}`}>{limitLabel(l)}{l.estimate ? " est." : ""}{l.resets_at ? ` · resets ${clock(l.resets_at)}` : ""}{!l.estimate && staleNote(l.as_of, now) ? ` · ${staleNote(l.as_of, now)}` : ""}</span>
              <span className={`orbit-track orbit-track-${l.provider} ${limitLevel(l.used_percent)}`}><i style={{ width: `${Math.max(0, Math.min(100, l.used_percent))}%` }} /></span>
            </div>
          ))}
        </section>
        <section className="orbit-feed-sec" aria-labelledby="orbit-activity">
          <h2 id="orbit-activity" className="sh-cap">Activity</h2>
          {events.length === 0 && <p className="sh-s sh-t3 orbit-empty">Nothing yet today.</p>}
          <ol className="orbit-feed">
            {events.map((e, i) => (
              <li key={i}>
                <time className="sh-mono sh-t3" dateTime={new Date(e.at).toISOString()}>{new Date(e.at).toDateString() === new Date(now).toDateString() ? clock(e.at) : new Date(e.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</time>
                <span><b>{e.project}</b> <span className="sh-t2">{e.text}</span></span>
              </li>
            ))}
          </ol>
        </section>
      </aside>
    </div>
  );
}
