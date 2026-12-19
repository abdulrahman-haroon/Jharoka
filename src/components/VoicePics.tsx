import { useState } from "react";
import { voiceAttachClipboard, voiceAttachFile, voiceAttachScreen, voiceDetach, type Pic } from "../api";
import { CloseIcon } from "./Icons";

type Props = { pics: Pic[]; onPics: (p: Pic[]) => void; onError: (m: string) => void; compact?: boolean };

export function VoicePics({ pics, onPics, onError, compact }: Props) {
  const [busy, setBusy] = useState(false);
  const run = (p: Promise<Pic[]>) => { setBusy(true); onError(""); p.then(onPics).catch((e) => onError(String(e))).finally(() => setBusy(false)); };
  return (
    <div className="vpics">
      {pics.length > 0 && (
        <div className="vpics-list">
          {pics.map((p, i) => (
            <span key={`${p.name}${i}`} className={`vpics-chip ${p.kind === "screen" ? "vpics-screen" : ""}`} title={p.name}>
              <span className="vpics-name">{p.name}</span>
              <button type="button" aria-label={`Remove ${p.name}`} onClick={() => voiceDetach(i).then(onPics).catch((e) => onError(String(e)))}><CloseIcon size={10} /></button>
            </span>
          ))}
        </div>
      )}
      <div className="vpics-add">
        <span className="vcard-dim">{compact ? "Add" : "Add pictures or files"}</span>
        <button type="button" className="vcard-chip" disabled={busy} title="Use the image you copied" onClick={() => run(voiceAttachClipboard())}>Paste</button>
        <button type="button" className="vcard-chip" disabled={busy} title="Choose files: pictures, PDF, Word or text" onClick={() => run(voiceAttachFile())}>Choose files</button>
        <button type="button" className="vcard-chip" disabled={busy} title="Take a picture of the window in front, without this card" onClick={() => run(voiceAttachScreen(false))}>Screenshot</button>
      </div>
    </div>
  );
}
