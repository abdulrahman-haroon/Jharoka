import { useEffect, useReducer, useRef, useState } from "react";
import type { Provider, SessionState } from "../api";
import { providerName } from "./Agents";
import { step, type Point } from "./graphLayout";
import { ProviderTag } from "./Agents";

export type GraphSession = {
  id: string;
  title: string;
  project: string;
  provider: Provider;
  state?: SessionState;
  agents?: { id: string; kind: string; description: string; running: boolean }[];
};

type Node = { id: string; kind: "project" | "session" | "agent"; label: string; tip: string; cls: string; r: number; session?: string; project: string };

const STATE: Record<SessionState, string> = { working: "working", needs_you: "needs you", done: "done", idle: "idle" };

/** Project hubs, their sessions (agent colour, state ring) and each session's sub-agents. */
function build(sessions: GraphSession[]) {
  const nodes = new Map<string, Node>();
  const links: [string, string][] = [];
  for (const s of sessions) {
    const project = s.project || "unknown project";
    const hub = `p:${project}`;
    const hubNode = nodes.get(hub) ?? { id: hub, kind: "project" as const, label: project, tip: project, cls: "g-project", r: 14, project: s.project };
    hubNode.r = Math.min(hubNode.r + 0.9, 24); // bigger with more sessions
    nodes.set(hub, hubNode);
    nodes.set(s.id, {
      id: s.id,
      kind: "session",
      label: s.title,
      tip: `${s.title}\n${providerName(s.provider)} · ${project}${s.state ? ` · ${STATE[s.state]}` : ""}`,
      cls: `g-session g-${s.provider} ${s.state ? `g-${s.state}` : ""}`,
      r: 9.5,
      session: s.id,
      project: s.project,
    });
    links.push([hub, s.id]);
    for (const a of s.agents ?? []) {
      const id = `a:${s.id}:${a.id}`;
      const label = a.description || a.kind || "sub-agent";
      nodes.set(id, { id, kind: "agent", label, tip: `${label}\nsub-agent · ${a.running ? "running" : "done"}`, cls: `g-agent ${a.running ? "g-running" : ""}`, r: 6, session: s.id, project: s.project });
      links.push([s.id, id]);
    }
  }
  return { nodes: [...nodes.values()], links };
}

function fitScale(points: Map<string, Point>, size: { w: number; h: number }) {
  const placed = [...points.values()];
  const reach = (axis: "x" | "y") => Math.max(60, ...placed.map((p) => Math.abs(p[axis]) + 40));
  return Math.min(1.6, size.w / 2 / reach("x"), size.h / 2 / reach("y"));
}

type Props = {
  sessions: GraphSession[];
  onSession: (id: string) => void;
  onProject?: (project: string) => void;
};

export function Graph({ sessions, onSession, onProject }: Props) {
  const { nodes, links } = build(sessions);
  const points = useRef(new Map<string, Point>());
  const alpha = useRef(1);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const box = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 600, h: 400 });
  const [ready, setReady] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  // null = fit everything; set once the user zooms or pans.
  const [view, setView] = useState<{ x: number; y: number; k: number } | null>(null);
  const drag = useRef<{ id: string | null; x: number; y: number; moved: boolean } | null>(null);
  const fitK = useRef<number | null>(null);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const graph = useRef({ nodes, links });
  graph.current = { nodes, links };

  // Keep positions across refreshes; new nodes start next to their parent, gone ones are dropped.
  const key = nodes.map((n) => n.id).join("|");
  useEffect(() => {
    const parent = new Map(graph.current.links.map(([from, to]) => [to, from]));
    const next = new Map<string, Point>();
    graph.current.nodes.forEach((n, i) => {
      const near = next.get(parent.get(n.id) ?? "");
      const angle = i * 2.4; // golden angle: an even starting spread without randomness
      const spread = near ? 25 : 12 * Math.sqrt(i + 1);
      next.set(n.id, points.current.get(n.id) ?? { x: (near?.x ?? 0) + spread * Math.cos(angle), y: (near?.y ?? 0) + spread * Math.sin(angle), vx: 0, vy: 0 });
    });
    const fresh = points.current.size === 0;
    points.current = next;
    if (fresh) {
      let a = 1;
      for (let i = 0; i < Math.min(300, 60000 / Math.max(1, next.size)); i++, a *= 0.98) step(next, graph.current.links, a);
      alpha.current = 0.02;
      fitK.current = null;
    } else {
      alpha.current = Math.max(alpha.current, 0.25);
    }
    draw();
  }, [key]);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const target = fitScale(points.current, sizeRef.current);
      const eased = fitK.current === null ? target : fitK.current + (target - fitK.current) * 0.08;
      const moved = fitK.current === null || Math.abs(eased - fitK.current) > 0.0005;
      fitK.current = eased;
      if (alpha.current > 0.01) {
        step(points.current, graph.current.links, alpha.current, drag.current?.id ?? undefined);
        alpha.current *= 0.985;
        draw();
      } else if (moved) {
        draw();
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => {
      setSize({ w: el.clientWidth || 1, h: el.clientHeight || 1 });
      setReady(true);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = { x: 0, y: 0, k: fitK.current ?? fitScale(points.current, size) };
  const v = view ?? fit;
  const current = useRef(v);
  current.current = v;

  // A native listener: React's wheel events are passive, so they couldn't stop the page scrolling.
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left - r.width / 2;
      const my = e.clientY - r.top - r.height / 2;
      const { x, y, k } = current.current;
      const nk = Math.min(5, Math.max(0.15, k * Math.exp(-e.deltaY * 0.0015)));
      setView({ k: nk, x: mx - ((mx - x) / k) * nk, y: my - ((my - y) / k) * nk }); // zoom around the pointer
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const zoom = (factor: number) => setView({ ...v, k: Math.min(5, Math.max(0.15, v.k * factor)), x: v.x * factor, y: v.y * factor });
  const select = (n: Node) => (n.session ? onSession(n.session) : onProject?.(n.project));
  const down = (e: React.PointerEvent, id: string | null) => {
    e.stopPropagation();
    box.current!.setPointerCapture(e.pointerId);
    drag.current = { id, x: e.clientX, y: e.clientY, moved: false };
    if (!view) setView(fit); // the picture must not rescale under the pointer
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return; // a click, not a drag
    d.moved = true;
    d.x = e.clientX;
    d.y = e.clientY;
    const p = d.id ? points.current.get(d.id) : null;
    if (p) {
      p.x += dx / v.k;
      p.y += dy / v.k;
      alpha.current = Math.max(alpha.current, 0.3);
    } else {
      setView({ ...v, x: v.x + dx, y: v.y + dy });
    }
    draw();
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    const n = d && !d.moved && d.id ? nodes.find((x) => x.id === d.id) : null;
    if (n) select(n);
  };

  // Hovering a node keeps it and its neighbours bright and fades the rest.
  const near = hover ? new Set([hover, ...links.filter((l) => l.includes(hover)).flat()]) : null;
  const names = v.k >= 1.4 || nodes.length <= 14;

  return (
    <div className={`graph ${ready ? "graph-ready" : ""}`}>
      <svg ref={box} onPointerDown={(e) => down(e, null)} onPointerMove={move} onPointerUp={up} onPointerCancel={() => (drag.current = null)} role="group" aria-label="Graph of projects, sessions and sub-agents">
        <g transform={`translate(${size.w / 2 + v.x} ${size.h / 2 + v.y}) scale(${v.k})`}>
          {links.map(([from, to]) => {
            const a = points.current.get(from);
            const b = points.current.get(to);
            return a && b && <line key={`${from}>${to}`} className={`g-link ${near ? (from === hover || to === hover ? "g-lit" : "g-dim") : ""}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
          })}
          {nodes.map((n) => {
            const p = points.current.get(n.id);
            if (!p) return null;
            const label = n.kind === "project" || names || near?.has(n.id);
            return (
              <g
                key={n.id}
                className={`g-node ${n.cls} ${near && !near.has(n.id) ? "g-dim" : ""}`}
                transform={`translate(${p.x} ${p.y})`}
                tabIndex={0}
                role="button"
                aria-label={n.tip}
                onPointerDown={(e) => down(e, n.id)}
                onPointerEnter={() => setHover(n.id)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(n.id)}
                onBlur={() => setHover(null)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), select(n))}
              >
                <title>{n.tip}</title>
                {(n.cls.includes("g-working") || n.cls.includes("g-needs_you")) && <circle className="g-pulse" r={n.r} />}
                <circle className="g-dot" r={n.r} />
                {label && <text y={n.r + 11 / v.k} fontSize={12 / v.k}>{n.label.length > 28 ? `${n.label.slice(0, 27)}…` : n.label}</text>}
              </g>
            );
          })}
        </g>
      </svg>
      <div className="graph-tools" role="group" aria-label="Zoom">
        <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.35)}>+</button>
        <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / 1.35)}>−</button>
        <button type="button" aria-label="Fit to view" title="Fit to view" onClick={() => setView(null)}>Fit</button>
      </div>
      <div className="graph-legend">
        {[...new Set(sessions.map((s) => s.provider))].map((p) => <ProviderTag key={p} provider={p} />)}
        {sessions.some((s) => s.state === "working") && <span className="g-key g-key-working">working</span>}
        {sessions.some((s) => s.state === "needs_you") && <span className="g-key g-key-needs">needs you</span>}
      </div>
    </div>
  );
}
