import { useEffect, useState, type SyntheticEvent } from "react";
import { voiceAttach, voicePics, type Pic } from "../api";

const readFile = (file: File) => new Promise<{ name: string; data: string }>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve({ name: file.name || "Pasted image", data: String(reader.result).split(",")[1] ?? "" });
  reader.onerror = () => reject(new Error("That file could not be read."));
  reader.readAsDataURL(file);
});

/** The files waiting for the next task. They live in the backend, shared with the voice card. */
export function useWaitingFiles(onError: (message: string) => void) {
  const [pics, setPics] = useState<Pic[]>([]);
  useEffect(() => {
    const tick = () => voicePics().then(setPics).catch(() => {});
    tick();
    const t = setInterval(tick, 1500);
    return () => clearInterval(t);
  }, []);
  /** Takes pasted or dropped files; anything else keeps the browser's own handling. */
  const take = (list: FileList, e: SyntheticEvent) => {
    const files = [...list];
    if (files.length === 0) return;
    e.preventDefault();
    Promise.all(files.map(readFile)).then(voiceAttach).then(setPics).catch((err) => onError(String(err)));
  };
  return { pics, setPics, take };
}
