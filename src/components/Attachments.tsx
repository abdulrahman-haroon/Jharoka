import { useCallback, useRef, useState } from "react";
import type { Attachment } from "../api";
import { CloseIcon } from "./Icons";
import { useLightbox } from "./Lightbox";

const MAX_FILES = 10;
const MAX_PICTURES = 4;
const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const DOCUMENT_EXTENSIONS = [".pdf", ".docx", ".txt", ".md", ".json", ".csv", ".log", ".xml", ".yml", ".yaml", ".toml", ".html", ".css", ".sql", ".ts", ".tsx", ".js", ".jsx", ".py", ".rs", ".go", ".java", ".cs", ".sh", ".ps1"];
const TYPES = [...PICTURES, ...DOCUMENT_EXTENSIONS];

const isPicture = (f: File) => PICTURES.includes(f.type);
const isDocument = (f: File) => f.type === "application/pdf" || f.type.startsWith("text/") || DOCUMENT_EXTENSIONS.some((e) => f.name.toLowerCase().endsWith(e));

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
    const accepted = files.filter((f) => isPicture(f) || isDocument(f));
    if (accepted.length < files.length) setProblem("Pictures (PNG, JPEG, GIF, WebP), PDF, Word (.docx) and text files can be attached.");
    const tooBig = accepted.find((f) => f.size > (isPicture(f) ? MAX_PICTURE_BYTES : MAX_FILE_BYTES));
    if (tooBig) return setProblem(`${tooBig.name || "That file"} is larger than ${isPicture(tooBig) ? "5" : "32"} MB.`);
    try {
      const read_ = await Promise.all(accepted.map(read));
      setItems((current) => {
        const next = [...current, ...read_];
        if (next.length > MAX_FILES) {
          setProblem(`Attach at most ${MAX_FILES} files.`);
          return current;
        }
        if (next.filter((i) => i.preview.startsWith("data:image/")).length > MAX_PICTURES) {
          setProblem(`Attach at most ${MAX_PICTURES} pictures.`);
          return current;
        }
        return next;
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
        <button type="button" className="ghost" disabled={disabled || items.length >= MAX_FILES} onClick={() => input.current?.click()}>Attach a file</button>
        <span className="field-hint">Or paste or drop files into the box. Pictures (up to 5 MB), PDF, Word and text files (up to 32 MB).</span>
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
              {item.preview.startsWith("data:image/") ? (
                <button type="button" className="attach-open" onClick={() => lightbox.open(item.preview, item.name)} aria-label={`View ${item.name} full size`} title="Click to enlarge">
                  <img src={item.preview} alt={item.name} />
                </button>
              ) : (
                <span className="attach-file" title={item.name}>
                  <b>{item.name.split(".").pop()?.slice(0, 4).toUpperCase() || "FILE"}</b>
                  <span>{item.name}</span>
                </span>
              )}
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
export const MAX_ATTACHMENTS = MAX_FILES;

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
