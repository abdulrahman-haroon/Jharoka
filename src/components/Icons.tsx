// Small inline stroke icons (24×24 grid), so the app ships no icon library.
import { cloneElement } from "react";
type P = { size?: number };
const svg = (size: number, children: React.ReactNode) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const GlobeIcon = ({ size = 18 }: P) => svg(size, <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18" /></>);
export const MonitorIcon = ({ size = 18 }: P) => svg(size, <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>);
export const PhoneIcon = ({ size = 18 }: P) => svg(size, <><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 18h2" /></>);
export const BoxIcon = ({ size = 18 }: P) => svg(size, <><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" /><path d="M4 7.5l8 4.5 8-4.5M12 12v9" /></>);
export const HomeIcon = ({ size = 18 }: P) => svg(size, <><path d="M4 11l8-7 8 7" /><path d="M6 10v10h12V10" /><path d="M10 20v-6h4v6" /></>);
export const SidebarIcon = ({ size = 18 }: P) => svg(size, <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>);
export const PulseIcon = ({ size = 18 }: P) => svg(size, <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />);
export const MessageIcon = ({ size = 18 }: P) => svg(size, <><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /><path d="M8.5 11h7" /><path d="M8.5 14.5h4" /></>);
export const EditIcon = ({ size = 18 }: P) => svg(size, <><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></>);
export const InboxIcon = ({ size = 18 }: P) => svg(size, <><path d="M4 13l2.5-7h11L20 13" /><path d="M4 13v6h16v-6h-5l-1 2h-4l-1-2z" /></>);
export const ReportIcon = ({ size = 18 }: P) => svg(size, <><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5" /><path d="M9 13h7" /><path d="M9 17h5" /></>);
export const CompareIcon = ({ size = 18 }: P) => svg(size, <><rect x="3" y="4" width="7" height="16" rx="1.5" /><rect x="14" y="4" width="7" height="16" rx="1.5" /><path d="M6.5 9h0M17.5 9h0" /></>);
export const GridIcon = ({ size = 18 }: P) => svg(size, <><rect x="3" y="3" width="8" height="8" rx="1.5" /><rect x="13" y="3" width="8" height="8" rx="1.5" /><rect x="3" y="13" width="8" height="8" rx="1.5" /><rect x="13" y="13" width="8" height="8" rx="1.5" /></>);
export const PlusIcon = ({ size = 18 }: P) => svg(size, <><path d="M12 5v14" /><path d="M5 12h14" /></>);
export const SparkIcon = ({ size = 18 }: P) => svg(size, <path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z" />);
export const ChartIcon = ({ size = 18 }: P) => svg(size, <><path d="M4 20V10" /><path d="M10 20V4" /><path d="M16 20v-7" /><path d="M22 20H2" /></>);
export const ListIcon = ({ size = 18 }: P) => svg(size, <><path d="M9 6h11" /><path d="M9 12h11" /><path d="M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></>);
export const ArrowLeftIcon = ({ size = 14 }: P) => svg(size, <><path d="M19 12H5" /><path d="M11 6l-6 6 6 6" /></>);
export const LinkIcon = ({ size = 14 }: P) => svg(size, <><path d="M10 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10.5a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>);
export const FolderIcon = ({ size = 18 }: P) => svg(size, <path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />);
export const ChipIcon = ({ size = 14 }: P) => svg(size, <><rect x="6" y="6" width="12" height="12" rx="2" /><rect x="9" y="9" width="6" height="6" rx="1" /><path d="M9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3" /></>);
export const TerminalIcon = ({ size = 14 }: P) => svg(size, <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="m7 9 2.5 2L7 13m5 1h5" /></>);
export const ClockIcon = ({ size = 14 }: P) => svg(size, <><circle cx="12" cy="12" r="8" /><path d="M12 7v5l3 2" /></>);
export const GraphIcon = ({ size = 18 }: P) => svg(size, <><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="8" r="2.5" /><circle cx="10" cy="18" r="2.5" /><path d="M8.4 6.4l7.2 1.2M7 8.3l2.2 7.4M16.4 10l-4.8 6.2" /></>);
export const SearchIcon = ({ size = 16 }: P) => svg(size, <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>);
export const PlugIcon = ({ size = 18 }: P) => svg(size, <><path d="M9 7V3" /><path d="M15 7V3" /><path d="M6 7h12v4a6 6 0 0 1-12 0z" /><path d="M12 17v4" /></>);
export const PushPinIcon = ({ size = 18 }: P) => svg(size, <><path d="M9 4h6l-1 6 3 3v2H7v-2l3-3z" /><path d="M12 15v6" /></>);
export const PinIcon = ({ size = 18 }: P) => svg(size, <><rect x="3" y="5" width="18" height="12" rx="3" /><path d="M8 21h8" /></>);
export const CloseIcon = ({ size = 14 }: P) => svg(size, <><path d="M6 6l12 12" /><path d="M18 6L6 18" /></>);
export const CheckIcon = ({ size = 14 }: P) => svg(size, <path d="M5 12.5l4.5 4.5L19 7" />);
export const InfoIcon = ({ size = 14 }: P) => svg(size, <><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.5v.5" /></>);
export const PrIcon = ({ size = 14 }: P) => svg(size, <><circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="M6 8.5v7" /><path d="M18 15.5V9a3 3 0 0 0-3-3h-3" /><path d="M14 3l-2 3 2 3" /></>);
export const MicIcon = ({ size = 18 }: P) => svg(size, <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0" /><path d="M12 18v3" /></>);
export const SendIcon = ({ size = 14 }: P) => svg(size, <><path d="M12 19V5" /><path d="M6 11l6-6 6 6" /></>);
export const EyeIcon = ({ size = 16 }: P) => svg(size, <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>);
export const StopIcon = ({ size = 14 }: P) => svg(size, <rect x="6" y="6" width="12" height="12" rx="2" />);
export const AlertIcon = ({ size = 14 }: P) => svg(size, <><path d="M12 8v5" /><path d="M12 16.5v.5" /><circle cx="12" cy="12" r="9" /></>);
export const SpinIcon = ({ size = 14 }: P) => cloneElement(svg(size, <path d="M12 3a9 9 0 1 0 9 9" />), { className: "spin-icon" });
export const MoonIcon = ({ size = 14 }: P) => svg(size, <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />);
/** Sub-agents: one session branching into helpers. */
export const AgentsIcon = ({ size = 14 }: P) => svg(size, <><circle cx="12" cy="5" r="2.5" /><circle cx="5" cy="19" r="2.5" /><circle cx="19" cy="19" r="2.5" /><path d="M12 7.5v4M12 11.5l-5.5 5M12 11.5l5.5 5" /></>);
export const SlidersIcon = ({ size = 18 }: P) => svg(size, <><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="18" r="2" /></>);
export const VolumeIcon = ({ size = 14 }: P) => svg(size, <><path d="M11 5L6 9H3v6h3l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 5.5a9 9 0 0 1 0 13" /></>);
export const ExternalIcon = ({ size = 14 }: P) => svg(size, <><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></>);
export const ChevronIcon = ({ size = 14, up = false }: P & { up?: boolean }) => svg(size, <path d={up ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} />);
export const BellIcon = ({ size = 14 }: P) => svg(size, <><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>);
export const BellOffIcon = ({ size = 14 }: P) => svg(size, <><path d="M8.7 3.7A6 6 0 0 1 18 8c0 3.2.6 5.4 1.3 6.8" /><path d="M17 17H3s3-2 3-9c0-.6.1-1.2.3-1.8" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /><path d="M3 3l18 18" /></>);
export const FetchIcon = ({ size = 14 }: P) => svg(size, <><path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 8.5a4.8 4.8 0 0 1-.5 9.5" /><path d="M12 11v9" /><path d="M8.5 16.5 12 20l3.5-3.5" /></>);
export const PullIcon = ({ size = 14 }: P) => svg(size, <><path d="M12 4v11" /><path d="M7 10l5 5 5-5" /><path d="M5 20h14" /></>);
export const PushIcon = ({ size = 14 }: P) => svg(size, <><path d="M12 20V9" /><path d="M7 14l5-5 5 5" /><path d="M5 4h14" /></>);
export const PlayIcon =({ size = 12 }: P) => svg(size, <path d="M7 5l12 7-12 7z" />);
export const CodeIcon = ({ size = 16 }: P) => svg(size, <><path d="M9 7l-5 5 5 5" /><path d="M15 7l5 5-5 5" /></>);
export const TackIcon = ({ size = 14 }: P) => svg(size, <><path d="M9 4h6l-1 6 3 3H7l3-3z" /><path d="M12 13v7" /></>);
export const RefreshIcon = ({ size = 18 }: P) => svg(size, <><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" /><path d="M20 20v-4h-4" /></>);
export const GaugeIcon = ({ size = 14 }: P) => svg(size, <><path d="M4.5 17a8.5 8.5 0 1 1 15 0" /><path d="M12 13l4-4" /></>);
export const ClipIcon = ({ size = 16 }: P) => svg(size, <path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7-7L13 4.5a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4L14.5 7.6" />);
export const RemoteIcon = ({ size = 14 }: P) => svg(size, <><rect x="3" y="4" width="13" height="10" rx="2" /><path d="M7 19h4" /><rect x="15" y="10" width="6" height="11" rx="1.5" /></>);

export function EditorIcon({ name, size = 14 }: P & { name: string }) {
  const n = name.toLowerCase();
  if (n === "vs code" || n.includes("visual studio code")) return <svg className="edi edi-vscode" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.5 2 21 4.2v15.6L16.5 22 8 13.9 4.4 16.8 3 16V8l1.4-.8L8 10.1zM16.5 8l-5 4 5 4z" /></svg>;
  if (n.includes("visual studio")) return <svg className="edi edi-vs" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17 2.5 21 4.4v15.2l-4 1.9-7-7-4 3.2-3-1.5V7.8l3-1.5 4 3.2zM6 10v4l2-2zm11-1-4 3 4 3z" /></svg>;
  if (n.includes("terminal") || n.includes("powershell")) return <TerminalIcon size={size} />;
  if (n.includes("explorer")) return <FolderIcon size={size} />;
  return null;
}
