import type { ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { SearchIcon, SidebarIcon } from "../Icons";
import { Logo } from "../Logo";

const ownControls = navigator.userAgent.includes("Windows") && "__TAURI_INTERNALS__" in window;

const Glyph = ({ d }: { d: string }) => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true"><path d={d} /></svg>
);

export function TitleBar({ sideOff, onSide, onSearch, children }: { sideOff: boolean; onSide: () => void; onSearch: () => void; children?: ReactNode }) {
  const side = sideOff ? "Expand the sidebar (Ctrl+B)" : "Collapse the sidebar (Ctrl+B)";
  return (
    <header className="ide-title" data-tauri-drag-region>
      <div className="ide-title-left" data-tauri-drag-region>
        <Logo size={18} />
        <b data-tauri-drag-region>Jharoka</b>
      </div>
      <button type="button" className="ide-cmd" onClick={onSearch} aria-haspopup="dialog">
        <SearchIcon size={14} />
        <span>Search projects, chats, repositories and pages</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div className="ide-title-right" data-tauri-drag-region>
        {children}
        <button type="button" className="ide-tool" aria-pressed={!sideOff} aria-label={side} title={side} onClick={onSide}><SidebarIcon size={15} /></button>
        {ownControls && (
          <>
            <button type="button" className="ide-win" aria-label="Minimize" onClick={() => getCurrentWindow().minimize()}><Glyph d="M0 5.5h10" /></button>
            <button type="button" className="ide-win" aria-label="Maximize or restore" onClick={() => getCurrentWindow().toggleMaximize()}><Glyph d="M.5.5h9v9h-9z" /></button>
            <button type="button" className="ide-win ide-win-close" aria-label="Close" onClick={() => getCurrentWindow().close()}><Glyph d="M0 0l10 10M10 0L0 10" /></button>
          </>
        )}
      </div>
    </header>
  );
}
