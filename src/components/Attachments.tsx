import { useCallback, useRef, useState } from "react";
import type { Attachment } from "../api";
import { CloseIcon } from "./Icons";
import { useLightbox } from "./Lightbox";

const MAX_IMAGES = 4;
const MAX_BYTES = 5 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

export type Picked = Attachment & { preview: string };

function read(file: File): Promise<Picked> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Couldn't read ${file.name || "that image"}.`));
    reader.onload = () => {
      const url = String(reader.result);
      resolve({ name: file.name || "pasted image", data: url.slice(url.indexOf(",") + 1), preview: url });
    };
    reader.readAsDataURL(file);
  });
}

export function useAttachments() {
  const [items, setItems] = useState<Picked[]>([]);
  const [problem, setProblem] = useState("");

  const add = useCallback(async (files: File[]) => {
    setProblem("");
    const images = files.filter((f) => TYPES.includes(f.type));
    if (images.length < files.length) setProblem("Only PNG, JPEG, GIF and WebP images can be attached.");
    const tooBig = images.find((f) => f.size > MAX_BYTES);
    if (tooBig) return setProblem(`${tooBig.name || "That image"} is larger than 5 MB.`);
    try {
      const read_ = await Promise.all(images.map(read));
      setItems((current) => {
        if (current.length + read_.length > MAX_IMAGES) {
          setProblem(`Attach at most ${MAX_IMAGES} images.`);
          return current;
        }
        return [...current, ...read_];
      });
    } catch (e) {
      setProblem(String(e));
    }
  }, []);

  const remove = (index: number) => setItems((current) => current.filter((_, i) => i !== index));
  const clear = () => { setItems([]); setProblem(""); };
  return { items, problem, add, remove, clear, payload: items.map(({ name, data }) => ({ name, data })) };
}

type Props = { attachments: ReturnType<typeof useAttachments>; disabled?: boolean };

export function AttachmentBar({ attachments, disabled }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const { items, add } = attachments;
  return (
    <div className="attach">
      <div className="attach-row">
        <button type="button" className="ghost" disabled={disabled || items.length >= MAX_IMAGES} onClick={() => input.current?.click()}>Attach an image</button>
        <span className="field-hint">Or paste or drop one into the box. PNG, JPEG, GIF or WebP, up to 5 MB.</span>
        <input ref={input} type="file" accept={TYPES.join(",")} multiple hidden onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ""; }} />
      </div>
      <AttachmentList attachments={attachments} />
    </div>
  );
}

export function AttachmentList({ attachments }: { attachments: ReturnType<typeof useAttachments> }) {
  const { items, problem, remove } = attachments;
  const lightbox = useLightbox();
  return (
    <>
      {lightbox.node}
      {items.length > 0 && (
        <ul className="attach-list">
          {items.map((item, i) => (
            <li key={i}>
              <button type="button" className="attach-open" onClick={() => lightbox.open(item.preview, item.name)} aria-label={`View ${item.name} full size`} title="Click to enlarge">
                <img src={item.preview} alt={item.name} />
              </button>
              <button type="button" className="attach-remove" aria-label={`Remove ${item.name}`} onClick={() => remove(i)}><CloseIcon size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      {problem && <p className="reply-error" role="alert">{problem}</p>}
    </>
  );
}

export const IMAGE_TYPES = TYPES.join(",");
export const MAX_ATTACHMENTS = MAX_IMAGES;

export function useImageDrop(add: (files: File[]) => Promise<void>) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onPaste: (e: React.ClipboardEvent) => {
        const files = [...e.clipboardData.files];
        if (files.length) { e.preventDefault(); void add(files); }
      },
      onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => {
        setOver(false);
        if (e.dataTransfer.files.length) { e.preventDefault(); void add([...e.dataTransfer.files]); }
      },
    },
  };
}
