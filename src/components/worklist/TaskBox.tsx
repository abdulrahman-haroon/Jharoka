import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { agentClis, taskStartWithFiles, type AgentTask } from "../../api";
import { useSharedDraft } from "../../features/draft";
import type { ProjectInfo } from "../../features/projects";
import { useStored } from "../../features/useStored";
import { useWaitingFiles } from "../../features/useWaitingFiles";
import { MicButton, type VoiceInfo } from "../../features/voice";
import { ClipIcon, PlusIcon } from "../Icons";
import { SearchSelect } from "../SearchSelect";
import { AgentModel } from "../AgentModel";
import { NO_PROJECT, useChatOptions } from "../../features/projectOptions";
import { VoicePics } from "../VoicePics";
import { VoiceStatus } from "../VoiceStatus";
import { AgentIcon, providerName } from "../Agents";
import { useStudioAsk } from "../studio/useStudioAsk";
import { localChoice, useLocalModels } from "../../features/localModels";
import { LocalMissing } from "../LocalMissing";
import { useReferences } from "../References";

type Agent = Exclude<AgentTask["agent"], "local">;
type Props = { projects: ProjectInfo[]; voice: VoiceInfo; onStarted: (taskId: string) => void; onAdd: () => void };

export function TaskBox({ projects, voice, onStarted, onAdd }: Props) {
  const [text, setText] = useSharedDraft();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { pics, setPics, take } = useWaitingFiles(setError);
  const [filesOpen, setFilesOpen] = useState(false);
  const [project, setProject] = useStored("agentpulse.homeProject", "");
  const [agent, setAgent] = useState<Agent>("claude");
  const [others, setOthers] = useState<Agent[]>([]);
  const [claudeModel, setClaudeModel] = useState("");
  const [copilotModel, setCopilotModel] = useStored("agentpulse.copilotModel", "fusion");
  const [codexModel, setCodexModel] = useStored("agentpulse.codexModel", "");
  const [effort, setEffort] = useState("");
  const [needModel, setNeedModel] = useState(false);
  const references = useReferences(`home:${project}`, projects.some((p) => p.name === project) ? project : "", [], setError);
  const known = project === NO_PROJECT || projects.some((p) => p.name === project);
  const options = useChatOptions(projects.map((p) => p.name));
  const studio = useStudioAsk();
  const local = localChoice(agent, claudeModel, useLocalModels());
  const picked = useRef({ agent, model: "", effort });
  picked.current = { agent, model: agent === "copilot" ? copilotModel : agent === "claude" ? claudeModel : codexModel, effort };

  useEffect(() => { agentClis().then((all) => setOthers(all.filter((c) => c.installed && c.id !== "claude").map((c) => c.id))).catch(() => {}); }, []);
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
    const refs = text.trim().startsWith("/") ? [] : references.keys;
    const go = (tools: string[] | null, plain = false, better?: string) => {
      const { agent, model, effort } = picked.current;
      return taskStartWithFiles(project, better ?? text.trim(), model || null, agent, effort || null, agent === "claude" ? tools : null, plain, refs);
    };
    studio.ask({ project, text: text.trim(), go })
      .then((id) => { references.clear(); setText(""); setPics([]); setFilesOpen(false); onStarted(id); })
      .catch((e) => setError(e ? String(e) : ""))
      .finally(() => setBusy(false));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    start();
  };

  const agentPick = <SearchSelect className="wl-select" label="Agent" value={local.value} onChange={(v) => { setNeedModel(v === "local" && local.empty); setAgent(local.pick(v, setClaudeModel) as Agent); setEffort(""); }} options={(["claude", ...others, ...local.ids] as (Agent | "local")[]).map((id) => ({ value: id, label: providerName(id), icon: <AgentIcon provider={id} /> }))} />;
  const modelPick = <AgentModel agent={agent} claude={claudeModel} onClaude={setClaudeModel} copilot={copilotModel} onCopilot={setCopilotModel} codex={codexModel} onCodex={setCodexModel} effort={effort} onEffort={setEffort} />;

  return (
    <form className="wl-ask" aria-label="Start a task" onSubmit={(e: FormEvent) => { e.preventDefault(); start(); }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => take(e.dataTransfer.files, e)}>
      {references.chips}
      <textarea rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} onPaste={(e) => take(e.clipboardData.files, e)} placeholder="What should an agent work on?" aria-label="Describe a task" spellCheck />
      {studio.card(<><span className="sh-cap">Agent</span>{agentPick}<span className="sh-cap">Model and effort</span>{modelPick}</>, local.name ? "local" : agent, agent === "claude" && !local.name ? () => setClaudeModel("sonnet") : undefined)}
      <div className="wl-ask-row">
        <SearchSelect className="wl-select" label="Project" value={known ? project : ""} onChange={setProject} options={options} />
        {projects.length === 0 && <button type="button" className="sh-btn" onClick={onAdd}><PlusIcon size={13} />Add a project</button>}
        {agentPick}
        {modelPick}
        <span className="sh-grow" />
        {references.button}
        <button type="button" className="sh-icon-btn wl-attach" aria-label="Attach files" title="Attach files" aria-expanded={filesOpen || pics.length > 0} onClick={() => setFilesOpen((open) => !open)}><ClipIcon size={16} /></button>
        <MicButton voice={voice} onError={setError} size={16} />
        <button type="submit" className="sh-btn sh-pri" disabled={!ready}>{busy && !studio.choosing ? "Starting…" : "Start"}</button>
      </div>
      {needModel && local.empty && <LocalMissing />}
      {(filesOpen || pics.length > 0) && <VoicePics pics={pics} onPics={setPics} onError={setError} />}
      {voice.view && voice.view.phase !== "idle" && <VoiceStatus voice={voice} onError={setError} />}
      {error && <p className="sh-error" role="alert">{error}<button type="button" className="sh-link" onClick={() => setError("")}>Dismiss</button></p>}
    </form>
  );
}
