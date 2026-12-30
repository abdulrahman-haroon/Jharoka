import type { ReactNode } from "react";
import type { StudioTool } from "../../api";
import { ART, installsLabel, prettyName, runsCode } from "../../features/studio";
import { AlertIcon, BoxIcon, CheckIcon, CodeIcon, EyeIcon, ListIcon, PlugIcon, PushIcon } from "../Icons";

const ICON: Record<string, ReactNode> = { design: <EyeIcon size={17} />, development: <CodeIcon size={17} />, testing: <CheckIcon size={17} />, productivity: <ListIcon size={17} />, database: <BoxIcon size={17} />, security: <AlertIcon size={17} />, deployment: <PushIcon size={17} /> };

const lines = (rows: [number, number, number, number?][]) => rows.map(([px, y, w, o = 0.35]) => <rect key={`${px}-${y}-${w}`} x={px} y={y} width={w} height="6" rx="3" fill="#fff" opacity={o} />);
const panel = { fill: "#000", fillOpacity: 0.35, stroke: "#fff", strokeOpacity: 0.45 };
const stroke = { fill: "none", stroke: "#fff", strokeWidth: 3, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const PICTURE: Record<string, ReactNode> = {
  design: <><g {...panel}><rect x="52" y="26" width="116" height="60" rx="9" /><rect x="180" y="26" width="70" height="60" rx="9" /><rect x="262" y="26" width="50" height="60" rx="9" /><rect x="52" y="98" width="260" height="60" rx="9" /></g><rect x="68" y="46" width="84" height="20" rx="10" fill="#fff" /><rect x="196" y="46" width="38" height="20" rx="10" fill="#ffc1e4" /><circle cx="224" cy="56" r="7.5" fill="#4a2a70" /><circle cx="287" cy="56" r="13" {...stroke} strokeDasharray="58 30" />{lines([[70, 124, 222], [70, 124, 130, 1]])}<circle cx="200" cy="127" r="8" fill="#fff" /></>,
  database: <><path d="M142 66C176 66 176 48 210 48M142 84C176 84 176 122 210 122" {...stroke} stroke="#a5f0ec" strokeWidth={2} /><g {...panel}><rect x="46" y="32" width="96" height="88" rx="8" /><rect x="210" y="20" width="104" height="56" rx="8" /><rect x="210" y="94" width="104" height="70" rx="8" /></g>{lines([[58, 43, 42, 1], [222, 31, 50, 1], [222, 105, 38, 1], [58, 62, 66], [58, 78, 54], [58, 94, 62], [222, 46, 72], [222, 121, 70]])}<circle cx="142" cy="66" r="4" fill="#a5f0ec" /><circle cx="142" cy="84" r="4" fill="#a5f0ec" /></>,
  development: <><rect x="62" y="28" width="236" height="150" rx="9" {...panel} />{lines([[80, 46, 44, 0.85], [132, 46, 70], [96, 64, 58], [96, 82, 86], [80, 118, 60]])}<path d="M162 76q3-4 6 0t6 0 6 0 6 0 6 0 6 0 6 0 6 0" {...stroke} stroke="#ff8f86" strokeWidth={2} /><rect x="190" y="84" width="124" height="38" rx="8" fill="#dfe7ff" /><circle cx="208" cy="103" r="8" fill="#3f63b5" /><path d="M204.5 103l2.5 2.5 4.5-5" {...stroke} strokeWidth={2} /></>,
  testing: <><rect x="76" y="24" width="208" height="150" rx="9" {...panel} />{[50, 82, 114].map((y) => <g key={y}><circle cx="102" cy={y} r="10" fill="#fff" fillOpacity="0.9" /><path d={`M97 ${y}l4 4 7-8`} {...stroke} stroke="#14472b" strokeWidth={2.5} />{lines([[124, y - 3, 90, 0.8], [228, y - 3, 34]])}</g>)}</>,
  security: <><path d="M180 22l66 24v36c0 30-28 46-66 56-38-10-66-26-66-56V46z" {...panel} /><path d="M154 80l18 18 36-38" {...stroke} strokeWidth={7} />{lines([[46, 56, 50], [46, 74, 36], [264, 56, 50], [264, 74, 36]])}</>,
  deployment: <><path d="M62 112C120 112 120 46 180 46s60 66 118 66" {...stroke} strokeDasharray="2 9" /><g {...panel}><rect x="30" y="94" width="66" height="36" rx="9" /><rect x="147" y="28" width="66" height="36" rx="9" /><rect x="264" y="94" width="66" height="36" rx="9" /></g>{lines([[44, 109, 38, 0.9], [161, 43, 38, 0.9], [278, 109, 38, 0.9]])}</>,
  productivity: <><g {...panel}><rect x="48" y="30" width="80" height="130" rx="9" /><rect x="140" y="30" width="80" height="130" rx="9" /><rect x="232" y="30" width="80" height="130" rx="9" /></g>{lines([[60, 44, 40, 0.9], [152, 44, 40, 0.9], [244, 44, 40, 0.9], [60, 66, 56], [60, 84, 48], [152, 66, 56], [244, 66, 50], [244, 84, 56], [244, 102, 36]])}</>,
};

const gradient = (category: string) => {
  const [from, to] = ART[category] ?? ["#26272b", "#55585f"];
  return `linear-gradient(135deg, ${from}, ${to})`;
};

type Props = { tool: StudioTool; on: boolean; busy: boolean; onToggle: () => void; onGet: () => void };

function Action({ tool, on, busy, onToggle, onGet }: Props) {
  if (tool.always) return <span className="sh-s sh-t3" title="It is switched on in Claude itself, so every chat already has it.">Always on</span>;
  if (!tool.ready) return <button type="button" className="sh-btn" disabled={busy} onClick={onGet} title="Claude Code downloads it and leaves it switched off outside Jharoka.">Download</button>;
  return <button type="button" className={`sh-btn${on ? "" : " sh-pri"}`} aria-pressed={on} disabled={busy} onClick={onToggle}>{on ? "✓ Added" : "Add"}</button>;
}

function About({ tool }: { tool: StudioTool }) {
  const code = runsCode(tool);
  return (
    <div className="st-about-tool" title={`${tool.description}\n${installsLabel(tool.installs)}`}>
      <b>{prettyName(tool.name)}</b>
      <span className="sh-s sh-t3">{tool.description}</span>
      {code.length > 0 && <span className="sh-s st-warn">Adds {code.join(" and ")} on your computer.</span>}
    </div>
  );
}

const cost = (t: StudioTool) => (t.tokens == null ? "cost unknown" : `${t.tokens.toLocaleString("en-US")} tokens`);

export function Feature(props: Props) {
  const { category } = props.tool;
  return (
    <article className="st-feature">
      <div className="st-picture" style={{ background: gradient(category) }} aria-hidden="true">
        <svg viewBox="0 0 360 150" preserveAspectRatio="xMidYMid slice">{PICTURE[category] ?? PICTURE.productivity}</svg>
      </div>
      <div className="st-line">
        <About tool={props.tool} />
        <span className="sh-s sh-t3">{cost(props.tool)}</span>
        <Action {...props} />
      </div>
    </article>
  );
}

export function Tile({ category }: { category: string }) {
  return <i className="st-tile" style={{ background: gradient(category) }} aria-hidden="true">{ICON[category] ?? <PlugIcon size={17} />}</i>;
}

export function Row(props: Props) {
  return (
    <article className="st-line st-row">
      <Tile category={props.tool.category} />
      <About tool={props.tool} />
      <span className="sh-s sh-t3">{props.tool.tokens?.toLocaleString("en-US") ?? "?"}</span>
      <Action {...props} />
    </article>
  );
}
