import type { ReactNode } from "react";
import { CloseIcon, HomeIcon, MessageIcon, PlusIcon } from "../Icons";

export type ChatTab = { project: string; task: string | null; session: string | null; title: string };

export const tabKey = (t: { project: string; task: string | null; session: string | null }) => t.task ?? t.session ?? `new:${t.project}`;

type Props = {
  chats: ChatTab[];
  active: string;
  page: { label: string; icon: ReactNode } | null;
  onHome: () => void;
  onChat: (tab: ChatTab) => void;
  onClose: (tab: ChatTab) => void;
  onPageClose: () => void;
  children?: ReactNode;
};

export function Tabs({ chats, active, page, onHome, onChat, onClose, onPageClose, children }: Props) {
  return (
    <div className="ide-tabs">
      <div className="ide-tab-list" role="tablist" aria-label="Open tabs">
        <div className={`ide-tab ${active === "home" ? "ide-tab-on" : ""}`}>
          <button type="button" role="tab" aria-selected={active === "home"} onClick={onHome}><HomeIcon size={13} />Home</button>
        </div>
        {chats.map((t) => (
          <div key={tabKey(t)} className={`ide-tab ${active === tabKey(t) ? "ide-tab-on" : ""}`} onAuxClick={(e) => { if (e.button === 1) onClose(t); }}>
            <button type="button" role="tab" aria-selected={active === tabKey(t)} title={`${t.project}: ${t.title}`} onClick={() => onChat(t)}>{t.task || t.session ? <MessageIcon size={13} /> : <PlusIcon size={13} />}<span>{t.title}</span></button>
            <button type="button" className="ide-tab-close" aria-label={`Close ${t.title}`} onClick={() => onClose(t)}><CloseIcon size={11} /></button>
          </div>
        ))}
        {page && (
          <div className="ide-tab ide-tab-on">
            <button type="button" role="tab" aria-selected="true">{page.icon}<span>{page.label}</span></button>
            <button type="button" className="ide-tab-close" aria-label={`Close ${page.label}`} onClick={onPageClose}><CloseIcon size={11} /></button>
          </div>
        )}
      </div>
      <div className="ide-tab-extra">{children}</div>
    </div>
  );
}
