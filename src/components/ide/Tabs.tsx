import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { CloseIcon, TackIcon } from "../Icons";
import type { Provider } from "../../api";

export type ChatTab = { project: string; task: string | null; session: string | null; title: string; agent?: Provider };

export const tabKey = (t: { project: string; task: string | null; session: string | null }) => t.task ?? t.session ?? `new:${t.project}`;

export type TabItem = { id: string; label: string; title: string; icon: ReactNode; fixed?: boolean; drop?: boolean; draggableInto?: boolean };
export type TabAction = { label: string; run: () => void };

type Props = {
  items: TabItem[];
  pinned: string[];
  active: string;
  onOpen: (id: string) => void;
  onClose: (id: string) => void;
  onCloseMany: (ids: string[], keep: string) => void;
  onPin: (id: string) => void;
  onMove: (id: string, target: string) => void;
  keepOne?: boolean;
  actions?: (id: string) => TabAction[];
  onDrop?: (id: string, target: string) => void;
  children?: ReactNode;
};

type Menu = { id: string; x: number; y: number };

export function Tabs({ items, pinned, active, onOpen, onClose, onCloseMany, onPin, onMove, keepOne, actions, onDrop, children }: Props) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [dragging, setDragging] = useState("");
  const dragged = useRef(false);
  const move = useRef(onMove);
  move.current = onMove;

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => { if (!(e.target as HTMLElement).closest?.(".ide-tab-menu")) setMenu(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", close, true); window.removeEventListener("keydown", key); };
  }, [menu]);

  const drag = (id: string) => (down: ReactPointerEvent) => {
    if (down.button !== 0 || (down.target as HTMLElement).closest(".ide-tab-close")) return;
    dragged.current = false;
    const from = down.clientX;
    const fromY = down.clientY;
    const carry = items.find((t) => t.id === id)?.draggableInto;
    let into = "";
    const onPointerMove = (e: PointerEvent) => {
      if (!dragged.current && Math.hypot(e.clientX - from, e.clientY - fromY) < 6) return;
      dragged.current = true;
      setDragging(id);
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-tab]")?.dataset.tab;
      const target = items.find((t) => t.id === over);
      into = carry && target?.drop ? target.id : "";
      if (over && over !== id && !into) move.current(id, over);
    };
    const stop = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      setDragging("");
      if (into) onDrop?.(id, into);
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  const step = (id: string, by: number) => {
    const next = items[items.findIndex((t) => t.id === id) + by];
    if (next) onMove(id, next.id);
  };
  const act = (run: () => void) => () => { setMenu(null); run(); };
  const loose = (list: TabItem[]) => list.filter((t) => !t.fixed).map((t) => t.id).filter((id) => id !== menu?.id && !pinned.includes(id));
  const right = menu ? loose(items.slice(items.findIndex((t) => t.id === menu.id) + 1)) : [];
  const others = menu ? loose(items) : [];

  return (
    <div className="ide-tabs">
      <div className="ide-tab-list" role="tablist" aria-label="Open tabs">
        {items.map((t) => {
          const pin = pinned.includes(t.id);
          return (
            <div
              key={t.id}
              data-tab={t.id}
              className={`ide-tab ${active === t.id ? "ide-tab-on" : ""} ${dragging === t.id ? "ide-tab-drag" : ""}`}
              onPointerDown={drag(t.id)}
              onClickCapture={(e) => { if (dragged.current) { e.preventDefault(); e.stopPropagation(); dragged.current = false; } }}
              onAuxClick={(e) => { if (e.button === 1 && !pin && !t.fixed) onClose(t.id); }}
              onContextMenu={(e) => { e.preventDefault(); const box = e.currentTarget.getBoundingClientRect(); setMenu({ id: t.id, x: e.clientX || box.left, y: e.clientY || box.bottom }); }}
              onKeyDown={(e) => { if (e.ctrlKey && e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); step(t.id, e.key === "ArrowLeft" ? -1 : 1); } }}
            >
              <button type="button" role="tab" aria-selected={active === t.id} title={t.title} onClick={() => onOpen(t.id)}>{t.icon}<span>{t.label}</span></button>
              {pin
                ? <button type="button" className="ide-tab-close" aria-label={`Unpin ${t.label}`} title="Unpin" onClick={() => onPin(t.id)}><TackIcon size={11} /></button>
                : !t.fixed && (!keepOne || items.length > 1) && <button type="button" className="ide-tab-close" aria-label={`Close ${t.label}`} onClick={() => onClose(t.id)}><CloseIcon size={11} /></button>}
            </div>
          );
        })}
      </div>
      {children}
      {menu && (
        <div className="ide-tab-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          <button type="button" role="menuitem" autoFocus onClick={act(() => onPin(menu.id))}>{pinned.includes(menu.id) ? "Unpin" : "Pin"}</button>
          <button type="button" role="menuitem" onClick={act(() => step(menu.id, -1))}>Move left</button>
          <button type="button" role="menuitem" onClick={act(() => step(menu.id, 1))}>Move right</button>
          {actions?.(menu.id).map((a) => <button key={a.label} type="button" role="menuitem" onClick={act(a.run)}>{a.label}</button>)}
          {!items.find((t) => t.id === menu.id)?.fixed && <button type="button" role="menuitem" onClick={act(() => onClose(menu.id))}>Close</button>}
          <button type="button" role="menuitem" disabled={!others.length} onClick={act(() => onCloseMany(others, menu.id))}>Close others</button>
          <button type="button" role="menuitem" disabled={!right.length} onClick={act(() => onCloseMany(right, menu.id))}>Close to the right</button>
        </div>
      )}
    </div>
  );
}
