import { useEffect, useState } from "react";
import { voiceAttachClipboard, voiceAttachFile, voiceAttachScreen, voiceDetach, voicePicPreview, type Pic, type PicPreview } from "../api";
import { CloseIcon } from "./Icons";

type Props = { pics: Pic[]; onPics: (p: Pic[]) => void; onError: (m: string) => void; compact?: boolean };

const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function VoicePics({ pics, onPics, onError, compact }: Props) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [views, setViews] = useState<(PicPreview | null)[]>([]);
  const key = pics.map((p) => `${p.kind}:${p.name}`).join("|");
  useEffect(() => {
    let live = true;
    Promise.all(pics.map((_, i) => voicePicPreview(i).catch(() => null))).then((v) => { if (live) setViews(v); });
    if (open !== null && open >= pics.length) setOpen(null);
    return () => { live = false; };
  }, [key]);
  const run = (p: Promise<Pic[]>) => { setBusy(true); onError(""); p.then(onPics).catch((e) => onError(String(e))).finally(() => setBusy(false)); };
  const shown = open !== null ? views[open] : null;
  return (
    <div className="vpics">
      {pics.length > 0 && (
        <div className="vpics-list">
          {pics.map((p, i) => (
            <span key={`${p.name}${i}`} className={`vpics-chip ${p.kind === "screen" ? "vpics-screen" : ""} ${open === i ? "vpics-open" : ""}`}>
              <button type="button" className="vpics-main" title={`Preview ${p.name}`} aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                {views[i]?.image ? <img className="vpics-thumb" src={views[i]!.image!} alt="" /> : <span className="vpics-doc" aria-hidden="true">{p.name.split(".").pop()?.slice(0, 4).toUpperCase()}</span>}
                <span className="vpics-name">{p.name}</span>
              </button>
              <button type="button" className="vpics-x" aria-label={`Remove ${p.name}`} onClick={() => voiceDetach(i).then(onPics).catch((e) => onError(String(e)))}><CloseIcon size={10} /></button>
            </span>
          ))}
        </div>
      )}
      {shown && (
        <div className="vpics-view">
          {shown.image ? <img src={shown.image} alt={shown.name} /> : shown.text ? <pre>{shown.text}{shown.text.length >= 2000 ? "\n…" : ""}</pre> : <p className="vcard-dim">{shown.name} · {size(shown.size)}. Claude reads this file itself.</p>}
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
