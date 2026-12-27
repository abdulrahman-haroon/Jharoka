import { useState } from "react";
import { packsChange, packsChoose, packsDraft, packsInstall, packsStarter, type InstalledPack, type PackPreview } from "../../api";

const STARTERS = [["bug-fix", "Fix bugs with a test"], ["changelog", "Changelog entries"], ["review", "Careful review"]] as const;

export function PackList({ installed, onChange }: { installed: InstalledPack[]; onChange: () => void }) {
  const [offer, setOffer] = useState<PackPreview | null>(null);
  const [description, setDescription] = useState("");
  const [trusted, setTrusted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    work().catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  const show = (preview: PackPreview | null) => {
    setOffer(preview);
    setTrusted(false);
  };
  const serious = offer?.findings.some((f) => f.serious) ?? false;

  return (
    <section className="ck-workflow-group">
      <span className="sh-cap">Add-ons</span>
      {installed.length === 0 && <p className="ck-plug-note sh-s">None installed. An add-on is a set of instructions the agent reads only when a task calls for it.</p>}
      {installed.map((p) => (
        <div key={p.id} className="ck-pack">
          <label>
            <input type="checkbox" checked={p.enabled} disabled={busy} onChange={(e) => run(() => packsChange(p.id, e.target.checked ? "enable" : "disable").then(onChange))} />
            <span><b>{p.name}</b> {p.version}</span>
          </label>
          <span className="sh-s sh-t3">{p.description}</span>
          <div className="ck-pack-actions">
            {p.previous.length > 0 && <button type="button" className="sh-btn" disabled={busy} onClick={() => run(() => packsChange(p.id, "rollback").then(onChange))}>Roll back</button>}
            <button type="button" className="sh-btn" disabled={busy} onClick={() => run(() => packsChange(p.id, "remove").then(onChange))}>Remove</button>
          </div>
        </div>
      ))}
      {!offer && (
        <>
          {STARTERS.filter(([id]) => !installed.some((p) => p.id === id)).map(([id, label]) => (
            <button key={id} type="button" className="sh-btn" disabled={busy} onClick={() => run(() => packsStarter(id).then(show))}>Add “{label}”</button>
          ))}
          <button type="button" className="sh-btn" disabled={busy} onClick={() => run(() => packsChoose().then(show))}>Add from a folder</button>
          <textarea className="sh-input" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Or describe one, e.g. how we write release notes" aria-label="Describe an add-on" />
          <button type="button" className="sh-btn" disabled={busy || !description.trim()} onClick={() => run(() => packsDraft(description).then(show))}>{busy ? "Working…" : "Draft it (uses a few Claude tokens)"}</button>
        </>
      )}
      {offer && (
        <div className="ck-pack-offer" role="dialog" aria-label={`Install ${offer.name}`}>
          <b>{offer.name} {offer.version}</b>
          <span className="sh-s">{offer.description}</span>
          <span className="sh-s sh-t3">By {offer.publisher}. Not reviewed by Jharoka.</span>
          <span className="sh-s">{offer.permissions.length ? offer.permissions.join(" · ") : "Asks for no permissions."}</span>
          <span className="sh-s sh-t3">Files: {offer.files.join(", ")}</span>
          {offer.findings.length > 0 && <ul className="ck-workflow-results sh-s">{offer.findings.map((f) => <li key={f.file + f.what}>{f.serious ? "Warning: " : ""}{f.file} {f.what}</li>)}</ul>}
          {serious && (
            <label>
              <input type="checkbox" checked={trusted} onChange={(e) => setTrusted(e.target.checked)} />
              <span>I read the warnings and trust this add-on</span>
            </label>
          )}
          <div className="ck-pack-actions">
            <button type="button" className="sh-btn sh-pri" disabled={busy || (serious && !trusted)} onClick={() => run(() => packsInstall(offer.hash).then(() => { setOffer(null); setDescription(""); onChange(); }))}>{offer.updates ? "Update" : "Install"}</button>
            <button type="button" className="sh-btn" disabled={busy} onClick={() => setOffer(null)}>Not now</button>
          </div>
        </div>
      )}
      {error && <p className="ck-plug-note sh-s" role="alert">{error}</p>}
    </section>
  );
}
