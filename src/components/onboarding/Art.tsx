import type { ReactNode } from "react";

function Scene({ label, children }: { label: string; children: ReactNode }) {
  return (
    <svg className="ob-art" viewBox="0 0 360 200" role="img" aria-label={label}>
      <defs>
        <radialGradient id="ob-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--sh-accent)" stopOpacity="0.38" />
          <stop offset="100%" stopColor="var(--sh-accent)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ob-card" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--sh-raise)" />
          <stop offset="100%" stopColor="var(--sh-pane)" />
        </linearGradient>
      </defs>
      <rect width="360" height="200" rx="16" fill="var(--sh-pane)" />
      <ellipse cx="180" cy="104" rx="150" ry="84" fill="url(#ob-glow)" />
      {children}
    </svg>
  );
}

const line = { fill: "none", stroke: "var(--sh-accent)", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const faint = { fill: "none", stroke: "var(--sh-hair2)", strokeWidth: 1.4, strokeLinecap: "round" } as const;

function Mark({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s * 0.105}) translate(-512 -512)`} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M392 252H376A84 84 0 0 0 292 336V432A80 80 0 0 1 212 512A80 80 0 0 1 292 592V688A84 84 0 0 0 376 772H392M632 252H648A84 84 0 0 1 732 336V432A80 80 0 0 0 812 512A80 80 0 0 0 732 592V688A84 84 0 0 1 648 772H632" stroke="var(--sh-t1)" strokeWidth="80" />
      <path d="M462 390L584 512L462 634" strokeWidth="88" style={{ stroke: "var(--logo-prompt)" }} />
    </g>
  );
}

function Card({ x, y, w = 96, h = 54, title, tone = "var(--sh-accent)" }: { x: number; y: number; w?: number; h?: number; title: string; tone?: string }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="10" fill="url(#ob-card)" stroke="var(--sh-hair2)" />
      <circle cx={x + 14} cy={y + 15} r="4" fill={tone} />
      <text x={x + 24} y={y + 19} fontSize="11" fontWeight="600" fill="var(--sh-t1)">{title}</text>
      <rect x={x + 12} y={y + 30} width={w - 24} height="5" rx="2.5" fill="var(--sh-hair2)" />
      <rect x={x + 12} y={y + 40} width={(w - 24) * 0.6} height="5" rx="2.5" fill="var(--sh-hair)" />
    </g>
  );
}

export function WelcomeArt() {
  return (
    <Scene label="Jharoka watches your coding agents">
      <circle cx="180" cy="100" r="86" {...faint} strokeDasharray="2 6" />
      <circle cx="180" cy="100" r="58" {...faint} />
      <circle cx="262" cy="70" r="6" fill="var(--sh-work)" />
      <circle cx="96" cy="128" r="6" fill="var(--sh-need)" />
      <circle cx="214" cy="170" r="5" fill="var(--sh-done)" />
      <circle cx="122" cy="50" r="4" fill="var(--sh-accent)" />
      <Mark x={180} y={100} s={1.5} />
    </Scene>
  );
}

export function AgentsArt() {
  return (
    <Scene label="Claude Code, Codex and GitHub Copilot connected to Jharoka">
      <path d="M96 62 L156 92 M264 62 L204 92 M180 150 L180 126" {...line} strokeDasharray="1 7" />
      <Card x={34} y={34} title="Claude" tone="#d97757" />
      <Card x={230} y={34} title="Codex" tone="var(--sh-t2)" />
      <Card x={132} y={140} w={96} title="Copilot" tone="#8b7bff" />
      <circle cx="180" cy="100" r="30" fill="var(--sh-pane)" stroke="var(--sh-accent)" strokeWidth="2" />
      <Mark x={180} y={100} s={0.62} />
    </Scene>
  );
}

export function ConnectArt() {
  return (
    <Scene label="A hook tells Jharoka when Claude Code changes state">
      <rect x="28" y="42" width="140" height="116" rx="12" fill="url(#ob-card)" stroke="var(--sh-hair2)" />
      <circle cx="44" cy="56" r="3.5" fill="var(--sh-need)" />
      <circle cx="56" cy="56" r="3.5" fill="var(--sh-done)" />
      <circle cx="68" cy="56" r="3.5" fill="var(--sh-work)" />
      <text x="42" y="86" fontSize="11" fill="var(--sh-accent)" fontFamily="monospace">&gt; claude</text>
      <rect x="42" y="98" width="96" height="5" rx="2.5" fill="var(--sh-hair2)" />
      <rect x="42" y="110" width="70" height="5" rx="2.5" fill="var(--sh-hair2)" />
      <rect x="42" y="122" width="84" height="5" rx="2.5" fill="var(--sh-hair)" />
      <path d="M168 100 C 196 100, 196 100, 214 100" {...line} />
      <path d="M206 92 L216 100 L206 108" {...line} />
      <circle cx="262" cy="100" r="44" fill="var(--sh-pane)" stroke="var(--sh-accent)" strokeWidth="2" />
      <Mark x={262} y={100} s={0.9} />
      <g transform="translate(176 66)">
        <rect width="30" height="16" rx="8" fill="var(--sh-accent)" />
        <text x="15" y="12" fontSize="9" fontWeight="700" fill="var(--sh-accent-ink)" textAnchor="middle">hook</text>
      </g>
    </Scene>
  );
}

export function NotifyArt() {
  return (
    <Scene label="A desktop alert says an agent finished">
      <rect x="64" y="52" width="232" height="70" rx="14" fill="url(#ob-card)" stroke="var(--sh-hair2)" />
      <circle cx="96" cy="87" r="16" fill="var(--sh-accent)" />
      <path d="M96 77 a8 8 0 0 1 8 8 v6 l3 4 h-22 l3 -4 v-6 a8 8 0 0 1 8 -8 Z M93 99 a3 3 0 0 0 6 0" fill="none" stroke="var(--sh-accent-ink)" strokeWidth="1.8" strokeLinejoin="round" />
      <text x="124" y="80" fontSize="12" fontWeight="700" fill="var(--sh-t1)">api-server finished</text>
      <rect x="124" y="90" width="132" height="6" rx="3" fill="var(--sh-hair2)" />
      <rect x="124" y="102" width="92" height="6" rx="3" fill="var(--sh-hair)" />
      <g transform="translate(250 138)">
        <path d="M0 -8 h6 l8 -7 v30 l-8 -7 h-6 Z" fill="var(--sh-accent)" />
        <path d="M20 -6 q7 7 0 14 M26 -12 q12 12 0 26" {...line} />
      </g>
      <circle cx="80" cy="150" r="5" fill="var(--sh-need)" />
      <circle cx="98" cy="150" r="5" fill="var(--sh-work)" />
      <circle cx="116" cy="150" r="5" fill="var(--sh-done)" />
    </Scene>
  );
}

export function VoiceArt() {
  const bars = [14, 28, 44, 30, 54, 36, 22, 40, 18];
  return (
    <Scene label="Press the talk key, say what you want, then click Done">
      <rect x="40" y="38" width="128" height="46" rx="10" fill="url(#ob-card)" stroke="var(--sh-hair2)" />
      <text x="104" y="67" fontSize="15" fontWeight="700" fill="var(--sh-t1)" textAnchor="middle" fontFamily="monospace">Talk key</text>
      <path d="M104 86 v14" {...line} strokeDasharray="1 6" />
      <circle cx="104" cy="132" r="28" fill="var(--sh-accent)" />
      <rect x="97" y="116" width="14" height="24" rx="7" fill="none" stroke="var(--sh-accent-ink)" strokeWidth="2.4" />
      <path d="M92 134 a12 12 0 0 0 24 0 M104 148 v6" fill="none" stroke="var(--sh-accent-ink)" strokeWidth="2.4" strokeLinecap="round" />
      <rect x="196" y="36" width="130" height="82" rx="14" fill="url(#ob-card)" stroke="var(--sh-hair2)" />
      <g transform="translate(211 77)">
        {bars.map((h, i) => <rect key={i} x={i * 11} y={-h / 2} width="5" height={h} rx="2.5" fill="var(--sh-accent)" opacity={0.55 + (i % 3) * 0.2} />)}
      </g>
      <rect x="222" y="138" width="78" height="26" rx="13" fill="var(--sh-accent)" />
      <text x="261" y="155" fontSize="12" fontWeight="700" fill="var(--sh-accent-ink)" textAnchor="middle">Done</text>
    </Scene>
  );
}

export function SpeakArt() {
  return (
    <Scene label="Jharoka says out loud when an agent finishes">
      <rect x="72" y="46" width="216" height="62" rx="14" fill="url(#ob-card)" stroke="var(--sh-hair2)" />
      <text x="92" y="72" fontSize="12" fontWeight="700" fill="var(--sh-t1)">api-server finished.</text>
      <rect x="92" y="82" width="140" height="6" rx="3" fill="var(--sh-hair2)" />
      <path d="M150 108 l-8 16 l22 -16" fill="url(#ob-card)" stroke="var(--sh-hair2)" />
      <g transform="translate(150 150)">
        <path d="M0 -10 h8 l12 -10 v40 l-12 -10 h-8 Z" fill="var(--sh-accent)" />
        <path d="M28 -8 q9 8 0 16 M36 -16 q16 16 0 32 M44 -24 q22 24 0 48" {...line} />
      </g>
    </Scene>
  );
}

export function PluginsArt() {
  return (
    <Scene label="Plugins from Claude Code load in Jharoka chats">
      {[[54, 62, "var(--sh-accent)"], [150, 40, "var(--sh-work)"], [246, 62, "var(--sh-need)"]].map(([x, y, c], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          <rect width="64" height="64" rx="14" fill="url(#ob-card)" stroke={String(c)} strokeWidth="2" />
          <circle cx="32" cy="-2" r="7" fill="var(--sh-pane)" stroke={String(c)} strokeWidth="2" />
          <rect x="14" y="22" width="36" height="6" rx="3" fill={String(c)} opacity="0.8" />
          <rect x="14" y="36" width="24" height="6" rx="3" fill="var(--sh-hair2)" />
        </g>
      ))}
      <path d="M118 94 h32 M214 72 h32" {...line} strokeDasharray="1 6" />
      <rect x="86" y="144" width="188" height="28" rx="14" fill="url(#ob-card)" stroke="var(--sh-hair2)" />
      <circle cx="104" cy="158" r="5" fill="var(--sh-done)" />
      <text x="118" y="162" fontSize="11" fill="var(--sh-t1)">Same settings as Claude Code</text>
    </Scene>
  );
}

export function DoneArt() {
  return (
    <Scene label="Setup complete">
      <circle cx="180" cy="100" r="56" fill="var(--sh-pane)" stroke="var(--sh-accent)" strokeWidth="2.4" />
      <path d="M154 102 l18 18 l36 -40" {...line} strokeWidth="6" />
      {[[92, 54], [268, 62], [84, 142], [280, 140], [180, 28]].map(([x, y], i) => (
        <path key={i} d={`M${x} ${Number(y) - 8} v16 M${Number(x) - 8} ${y} h16`} {...line} strokeWidth="2" opacity="0.7" />
      ))}
    </Scene>
  );
}
