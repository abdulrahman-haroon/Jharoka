import { useEffect, useRef, useState } from "react";
import { saveMarks } from "../../api";
import { useMarks } from "../../features/marks";
import { EditIcon, PushPinIcon } from "../Icons";

export function ChatTitle({ id, title, onError }: { id: string | null; title: string; onError: (message: string) => void }) {
  const marks = useMarks();
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  useEffect(() => setDraft(null), [id]);
  const save = (patch: { name?: string; pinned?: boolean }) => { if (id) saveMarks(id, patch).catch((e) => onError(String(e))); };
  const mine = id ? marks[id] : undefined;
  const edit = () => { cancelled.current = false; setDraft(mine?.name || title); };
  const done = () => {
    const name = draft?.trim() ?? "";
    setDraft(null);
    if (!cancelled.current && name !== (mine?.name || title)) save({ name });
  };
  if (draft !== null) {
    return (
      <input
        className="sh-input ck-rename" autoFocus value={draft} maxLength={80} aria-label="Chat name" placeholder="Empty brings back the original title"
        onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)} onBlur={done}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          cancelled.current = e.key === "Escape";
          done();
        }}
      />
    );
  }
  return (
    <>
      <h2 className="ck-title" title={title} onDoubleClick={id ? edit : undefined}>{title}</h2>
      {id && <span className="ck-marks">
        <button type="button" className="sh-icon-btn" title="Rename this chat" aria-label="Rename this chat" onClick={edit}><EditIcon size={13} /></button>
        <button type="button" className="sh-icon-btn" aria-pressed={!!mine?.pinned} title={mine?.pinned ? "Unpin this chat" : "Pin this chat to the top of its project"} aria-label={mine?.pinned ? "Unpin chat" : "Pin chat"} onClick={() => save({ pinned: !mine?.pinned })}><PushPinIcon size={13} /></button>
      </span>}
    </>
  );
}
