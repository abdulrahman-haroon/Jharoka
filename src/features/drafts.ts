import { useEffect, useState } from "react";

const drafts = new Map<string, string>();

export const hasDraft = (key: string) => !!drafts.get(key)?.trim();
export const dropDraft = (key: string) => void drafts.delete(key);

export function useDraft(key: string) {
  const [text, setText] = useState(() => drafts.get(key) ?? "");
  useEffect(() => {
    if (text) drafts.set(key, text);
    else drafts.delete(key);
  }, [key, text]);
  return [text, setText] as const;
}
