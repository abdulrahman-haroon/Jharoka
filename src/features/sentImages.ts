export type SentImage = { src: string; name: string };

const store = new Map<string, { text: string; images: SentImage[] }[]>();
const SUFFIX = /\n\[(\d+) images? attached\]$/;

export function splitAttached(text: string): { body: string; count: number } {
  const m = SUFFIX.exec(text);
  return m ? { body: text.slice(0, m.index), count: Number(m[1]) } : { body: text, count: 0 };
}

export function rememberImages(key: string, text: string, images: SentImage[]) {
  if (images.length === 0) return;
  store.set(key, [...(store.get(key) ?? []), { text: text.trim(), images }]);
}

export function imagesFor(key: string, body: string): SentImage[] {
  const wanted = body.trim();
  return (store.get(key) ?? []).find((e) => e.text === wanted)?.images ?? [];
}
