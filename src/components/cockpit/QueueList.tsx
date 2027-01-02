import { useLayoutEffect, useRef, useState } from "react";
import { imagesFor, type SentImage } from "../../features/sentImages";
import type { Open } from "../Lightbox";

type Queued = { text: string; files: string[] };

const TILE = 72;
const GAP = 8;

function QueueItem({ q, n, images, onOpen, onRemove }: { q: Queued; n: number; images: SentImage[]; onOpen: Open; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const [room, setRoom] = useState(1);
  const words = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const many = images.length > 1;

  useLayoutEffect(() => {
    const text = words.current!;
    const measure = () => {
      if (!open) setLong(text.scrollHeight > text.clientHeight + 1);
      if (row.current) setRoom(Math.max(1, Math.floor((row.current.clientWidth + GAP) / (TILE + GAP))));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(text);
    if (row.current) watch.observe(row.current);
    return () => watch.disconnect();
  }, [open, many]);

  const fits = images.length <= room ? images.length : room - 1;
  const tile = (img: SentImage, i: number) => (
    <button key={i} type="button" className="attach-open ck-queue-pic" onClick={() => onOpen(img.src, img.name, undefined, images)} aria-label={`View ${img.name}`} title="Click to enlarge"><img src={img.src} alt={img.name} /></button>
  );

  return (
    <li className="ck-queue-card">
      <div className="ck-queue-head">
        <span className="ck-queue-n sh-t3">{n}</span>
        {images.length === 1 && tile(images[0], 0)}
        <div className="ck-queue-body">
          <div ref={words} className={`ck-queue-text ${open ? "" : "ck-queue-clamp"}`} title={q.text}>{q.text}</div>
          {long && <button type="button" className="ck-queue-more sh-accent-t" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show more"}</button>}
        </div>
        {q.files.length > 0 && images.length === 0 && <span className="ck-queue-files sh-s sh-t3" title={q.files.join(", ")}>{q.files.length === 1 ? q.files[0] : `${q.files.length} files`}</span>}
        <button type="button" className="ck-queue-x" aria-label={`Take message ${n} out of the queue`} onClick={onRemove}>×</button>
      </div>
      {many && (
        <div ref={row} className="ck-queue-pics">
          {images.slice(0, fits).map(tile)}
          {fits < images.length && <button type="button" className="ck-queue-rest" onClick={() => onOpen(images[fits].src, images[fits].name, undefined, images)} aria-label={`View ${images.length - fits} more pictures`}>+{images.length - fits}</button>}
        </div>
      )}
    </li>
  );
}

export function QueueList({ queued, imageKey, onOpen, onUnqueue }: { queued: Queued[]; imageKey: string; onOpen: Open; onUnqueue?: (index: number) => void }) {
  return (
    <ul className="ck-queue" aria-label="Messages waiting to be sent">
      {queued.map((q, i) => <QueueItem key={`${i}-${q.text}`} q={q} n={i + 1} images={imagesFor(imageKey, q.text)} onOpen={onOpen} onRemove={() => onUnqueue?.(i)} />)}
      <li className="ck-queue-note sh-s sh-t3">They are sent one by one as soon as the chat is ready.</li>
    </ul>
  );
}
