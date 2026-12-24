import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { agentClis, taskStartWithFiles, type AgentTask } from "../../api";
import { useSharedDraft } from "../../features/draft";
import type { ProjectInfo } from "../../features/projects";
import { useStored } from "../../features/useStored";
import { useWaitingFiles } from "../../features/useWaitingFiles";
import { MicButton, type VoiceInfo } from "../../features/voice";
import { ChevronIcon, ClipIcon, PlusIcon } from "../Icons";
import { VoicePics } from "../VoicePics";
import { VoiceStatus } from "../VoiceStatus";

type Agent = AgentTask["agent"];
type Props = { projects: ProjectInfo[]; voice: VoiceInfo; onStarted: (taskId: string) => void; onAdd: () => void };

function Select({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <span className="wl-select">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
      <ChevronIcon size={12} />
    </span>
  );
}

export function TaskBox({ projects, voice, onStarted, onAdd }: Props) {
  const [text, setText] = useSharedDraft();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { pics, setPics, take } = useWaitingFiles(setError);
  const [filesOpen, setFilesOpen] = useState(false);
  const [project, setProject] = useStored("agentpulse.homeProject", "");
  const [agent, setAgent] = useState<Agent>("claude");
  const [hasCopilot, setHasCopilot] = useState(false);
  const known = projects.some((p) => p.name === project);

  useEffect(() => { agentClis().then((all) => setHasCopilot(all.some((c) => c.id === "copilot" && c.installed))).catch(() => {}); }, []);
  // Settles on one project: following the latest activity would swap the target while you type.
  useEffect(() => {
    if (known || projects.length === 0) return;
    setProject(projects.reduce((a, b) => (b.last > a.last ? b : a)).name);
  }, [known, projects, setProject]);

  const ready = known && !busy && text.trim() !== "";
  const start = () => {
    if (!ready) return;
    setBusy(true);
    setError("");
    const model = agent === "copilot" ? localStorage.getItem("agentpulse.copilotModel") || "fusion" : null;
    taskStartWithFiles(project, text.trim(), model, agent)
      .then((id) => { setText(""); setPics([]); setFilesOpen(false); onStarted(id); })
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    start();
  };

  return (
    <form className="wl-ask" aria-label="Start a task" onSubmit={(e: FormEvent) => { e.preventDefault(); start(); }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => take(e.dataTransfer.files, e)}>
      <textarea rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} onPaste={(e) => take(e.clipboardData.files, e)} placeholder="What should an agent work on?" aria-label="Describe a task" spellCheck />
      <div className="wl-ask-row">
        {projects.length === 0 ? (
          <button type="button" className="sh-btn" onClick={onAdd}><PlusIcon size={13} />Add a project</button>
        ) : (
          <Select label="Project" value={known ? project : ""} onChange={setProject}>
            {[...projects].sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.name}>{p.name}</option>)}
          </Select>
        )}
        <Select label="Agent" value={agent} onChange={(v) => setAgent(v as Agent)}>
          <option value="claude">Claude</option>
          {hasCopilot && <option value="copilot">Copilot</option>}
        </Select>
        <span className="sh-grow" />
        <button type="button" className="sh-icon-btn wl-attach" aria-label="Attach files" title="Attach files" aria-expanded={filesOpen || pics.length > 0} onClick={() => setFilesOpen((open) => !open)}><ClipIcon size={16} /></button>
        <MicButton voice={voice} onError={setError} size={16} />
        <button type="submit" className="sh-btn sh-pri" disabled={!ready}>{busy ? "Starting…" : "Start"}</button>
      </div>
      {(filesOpen || pics.length > 0) && <VoicePics pics={pics} onPics={setPics} onError={setError} />}
      {voice.view && voice.view.phase !== "idle" && <VoiceStatus voice={voice} onError={setError} />}
      {error && <p className="sh-error" role="alert">{error}<button type="button" className="sh-link" onClick={() => setError("")}>Dismiss</button></p>}
    </form>
  );
}
