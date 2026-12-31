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

const BLOCK = /<attached_file name="([^"]*)">[\s\S]*?<\/attached_file>/g;
const LINE = /^\[file: (.*)\]$/gm;

export function splitFiles(text: string): { body: string; names: string[] } {
  const names: string[] = [];
  const take = (_: string, name: string) => { if (name) names.push(name); return ""; };
  const body = text.replace(BLOCK, take).replace(LINE, take);
  return { body: body === text ? text : body.replace(/\n{3,}/g, "\n\n").trim(), names };
}

const documents = new Map<string, string>();
const fileKey = (key: string, name: string) => `${key}\n${name.replace(/\p{Cc}/gu, "").slice(0, 80).replace(/"/g, "'")}`;

export function fileFor(key: string, name: string): { data: ArrayBuffer; type: string } | null {
  const data = documents.get(fileKey(key, name));
  if (data === undefined || /\.docx$/i.test(name)) return null;
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return { data: bytes.buffer, type: data.startsWith("JVBER") ? "application/pdf" : "text/plain;charset=utf-8" };
}

export function rememberSent(key: string, text: string, files: { name: string; data: string }[]) {
  for (const { name, data } of files) if (!PICTURES.some(([start]) => data.startsWith(start))) documents.set(fileKey(key, name), data);
  rememberImages(key, text, files.flatMap(({ name, data }) => {
    const type = PICTURES.find(([start]) => data.startsWith(start))?.[1];
    return type ? [{ name, src: `data:image/${type};base64,${data}` }] : [];
  }));
}

// VS Code chats paste `[Pasted Image](file:///path/to/image.png)` into the text; the picture itself is shown, the path is noise.
const PASTED = /\[Pasted Image\]\(file:\/\/[^)]*\)\s*/gi;
export const withoutPastedPaths = (text: string) => text.replace(PASTED, "").trim();
