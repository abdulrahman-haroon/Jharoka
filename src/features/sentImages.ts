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
  const all = store.get(key) ?? [];
  return ([...all].reverse().find((e) => e.text === wanted) ?? [...all].reverse().find((e) => wanted.startsWith(e.text)))?.images ?? [];
}

const PICTURES: [string, string][] = [["iVBOR", "png"], ["/9j/", "jpeg"], ["R0lGOD", "gif"], ["UklGR", "webp"]];

export function rememberSent(key: string, text: string, files: { name: string; data: string }[]) {
  rememberImages(key, text, files.flatMap(({ name, data }) => {
    const type = PICTURES.find(([start]) => data.startsWith(start))?.[1];
    return type ? [{ name, src: `data:image/${type};base64,${data}` }] : [];
  }));
}

// VS Code chats paste `[Pasted Image](file:///path/to/image.png)` into the text; the picture itself is shown, the path is noise.
const PASTED = /\[Pasted Image\]\(file:\/\/[^)]*\)\s*/gi;
export const withoutPastedPaths = (text: string) => text.replace(PASTED, "").trim();
