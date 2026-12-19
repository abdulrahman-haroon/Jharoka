import { useCallback, useEffect, useState } from "react";
import { agentClis, getSettings, saveSettings, voiceStatus, type AgentCli, type HookStatus, type Settings, type Source, type VoiceStatus } from "../../api";

export type ItemId = "agent" | "hooks" | "notify" | "voice" | "spoken";
export type SetupItem = { id: ItemId; title: string; detail: string; required: boolean; state: "done" | "todo" | "declined"; step: number };
type Decisions = Partial<Record<ItemId, "yes" | "no">>;

const KEY = "agentpulse.setup";
const LATER = "agentpulse.setup.later";
const LATER_DAYS = 7;

function postponed(): boolean {
  try { return Number(localStorage.getItem(LATER) ?? 0) > Date.now(); } catch { return false; }
}

function load(): { onboarded: boolean; decided: Decisions } {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { onboarded: raw.onboarded === true, decided: typeof raw.decided === "object" && raw.decided ? raw.decided : {} };
  } catch {
    return { onboarded: false, decided: {} };
  }
}

export const STEPS = ["welcome", "agents", "connect", "notify", "voice", "spoken", "plugins", "done"] as const;

export function useSetup(hooks: HookStatus | null, sources: Source[]) {
  const [saved, setSaved] = useState(load);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [voice, setVoice] = useState<VoiceStatus | null>(null);
  const [clis, setClis] = useState<AgentCli[]>([]);
  const [later, setLater] = useState(postponed);

  const refresh = useCallback(() => {
    getSettings().then(setSettings).catch(() => {});
    voiceStatus().then(setVoice).catch(() => {});
    agentClis().then(setClis).catch(() => {});
  }, []);
  useEffect(refresh, [refresh]);

  const persist = (next: { onboarded: boolean; decided: Decisions }) => {
    setSaved(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  };
  const decide = (id: ItemId, answer: "yes" | "no") => persist({ ...saved, decided: { ...saved.decided, [id]: answer } });
  const finish = () => persist({ ...saved, onboarded: true });
  const postpone = () => { try { localStorage.setItem(LATER, String(Date.now() + LATER_DAYS * 86_400_000)); } catch { return; } setLater(true); };

  const claudeHere = clis.some((c) => c.id === "claude" && c.installed) || sources.some((s) => s.provider === "claude" && s.found);
  const agentHere = clis.some((c) => c.installed) || sources.some((s) => s.found);
  const eventHooks = !!hooks && hooks.missing.every((m) => m === "StatusLine");
  const modelReady = !!voice?.engine && !!voice.models.find((m) => m.id === settings?.voice.model)?.installed;
  const ready = settings !== null && voice !== null && clis.length > 0;

  const items: SetupItem[] = ready ? [
    { id: "agent", required: true, step: 1, title: "Install a coding agent", detail: "Jharoka watches Claude Code, Codex and GitHub Copilot. None was found on this computer yet.", state: agentHere ? "done" : "todo" },
    ...(claudeHere ? [{ id: "hooks" as const, required: true, step: 2, title: "Connect Claude Code", detail: "Without the hooks Jharoka can't tell the moment Claude finishes or needs you.", state: eventHooks ? "done" as const : "todo" as const }] : []),
    { id: "notify", required: false, step: 3, title: "Choose notifications", detail: "Say whether you want a sound and an alert when an agent finishes or needs you.", state: saved.decided.notify === "yes" ? "done" : saved.decided.notify === "no" ? "declined" : "todo" },
    { id: "voice", required: false, step: 4, title: "Set up voice", detail: "Talk to your agents from anywhere in Windows. Needs a one-time speech download.", state: settings.voice.enabled && modelReady ? "done" : saved.decided.voice === "no" ? "declined" : "todo" },
    { id: "spoken", required: false, step: 5, title: "Hear replies out loud", detail: "Jharoka can say when an agent finishes, or asks you something.", state: settings.speak.enabled ? "done" : saved.decided.spoken === "no" ? "declined" : "todo" },
  ] : [];

  const required = items.filter((i) => i.required && i.state === "todo");
  const optional = items.filter((i) => !i.required && i.state === "todo");
  return { ready, items, required, optional, settings, voice, clis, onboarded: saved.onboarded, later, decide, finish, postpone, refresh, save: async (patch: Partial<Settings>) => { setSettings(await saveSettings({ ...(await getSettings()), ...patch })); }, claudeHere };
}
export type Setup = ReturnType<typeof useSetup>;
