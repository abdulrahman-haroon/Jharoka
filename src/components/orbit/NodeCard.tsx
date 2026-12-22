import type { CSSProperties } from "react";
import { providerName } from "../Agents";
import type { Tone } from "../../features/projects";
import type { LinkKind } from "../../features/links";
import type { Lane, Moon } from "../../features/workspace";

export type Related = { name: string; tone: Tone; sub: string; kind: LinkKind };

type Props = {
  name: string;
  sub: string;
  tone: Tone;
  moons: Moon[];
  related: Related[];
  remote: ReadonlySet<string>;
  style: CSSProperties;
  onOpen: () => void;
  onLink: () => void;
  onUnlink: (other: string) => void;
  onEnter: () => void;
  onLeave: () => void;
};

const LANE: Record<Lane, string> = { need: "needs you", work: "running", review: "ready to look at", idle: "idle" };
const ORDER: Lane[] = ["need", "review", "work", "idle"];
const SHOWN = 4;

export function NodeCard({ name, sub, tone, moons, related, remote, style, onOpen, onLink, onUnlink, onEnter, onLeave }: Props) {
  const chats = [...moons].sort((a, b) => ORDER.indexOf(a.lane) - ORDER.indexOf(b.lane));
  return (
    <div className="orbit-card" style={style} data-no-zoom role="group" aria-label={`${name} details`} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <div className="orbit-card-head">
        <span className={`sh-dot sh-${tone === "need" ? "need" : tone === "work" ? "work" : tone === "done" ? "done" : "idle"}`} aria-hidden="true" />
        <b>{name}</b>
        <span className="sh-s sh-t3">{sub}</span>
      </div>
      {chats.length === 0 && <p className="sh-s sh-t3 orbit-card-none">No recent chats.</p>}
      {chats.slice(0, SHOWN).map((m) => (
        <div key={m.id} className="orbit-card-chat">
          <span className={`orbit-card-dot orbit-card-dot-${m.lane}`} aria-hidden="true" />
          <span className="orbit-card-title">{m.title || "Conversation"}</span>
          <span className="sh-s sh-t3 orbit-card-meta">
            <span className={`ck-ag ck-ag-${m.provider}`}>{providerName(m.provider)}</span> · {LANE[m.lane]}{m.contextPct != null ? ` · ${m.contextPct}%` : ""}
            {m.session && remote.has(m.session) && <span className="orbit-card-phone"> · Phone ready</span>}
          </span>
        </div>
      ))}
      {chats.length > SHOWN && <p className="sh-s sh-t3 orbit-card-none">+{chats.length - SHOWN} more</p>}
      {related.length > 0 && (
        <div className="orbit-card-links">
          <span className="sh-cap">Linked</span>
          {related.map((r) => (
            <div key={r.name} className="orbit-card-rel">
              <span className={`sh-dot sh-${r.tone === "need" ? "need" : r.tone === "work" ? "work" : r.tone === "done" ? "done" : "idle"}`} aria-hidden="true" />
              <span className="orbit-card-relname">{r.name}</span>
              <span className="sh-s sh-t3">{r.kind === "yours" ? "you linked" : "same product"} · {r.sub}</span>
              {r.kind === "yours" && <button type="button" className="sh-link" onClick={() => onUnlink(r.name)} aria-label={`Remove the link to ${r.name}`}>Remove</button>}
            </div>
          ))}
        </div>
      )}
      <div className="orbit-card-actions">
        <button type="button" className="sh-btn sh-pri" onClick={onOpen}>Open</button>
        <button type="button" className="sh-btn" onClick={onLink}>Link to…</button>
      </div>
    </div>
  );
}
