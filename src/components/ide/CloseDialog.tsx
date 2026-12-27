import { useEffect, useRef } from "react";

export function CloseDialog({ title, onClose, onKeep }: { title: string; onClose: () => void; onKeep: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="ide-confirm" aria-labelledby="ide-confirm-title" onCancel={(e) => { e.preventDefault(); onKeep(); }}>
      <h2 id="ide-confirm-title">Close this tab?</h2>
      <p>You have an unsent message in “{title}”. Closing the tab discards it.</p>
      <div>
        <button type="button" className="sh-btn" autoFocus onClick={onKeep}>Keep editing</button>
        <button type="button" className="sh-btn sh-pri" onClick={onClose}>Discard and close</button>
      </div>
    </dialog>
  );
}
