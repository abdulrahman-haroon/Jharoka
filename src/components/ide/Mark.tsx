import type { Tone } from "../../features/projects";
import { AlertIcon, CheckIcon, MessageIcon, SpinIcon } from "../Icons";

export const Mark = ({ tone }: { tone: Tone }) => (
  <span className={`ide-mark ide-mark-${tone}`} aria-hidden="true">
    {tone === "need" ? <AlertIcon size={13} /> : tone === "work" ? <SpinIcon size={13} /> : tone === "done" ? <CheckIcon size={13} /> : <MessageIcon size={13} />}
  </span>
);
