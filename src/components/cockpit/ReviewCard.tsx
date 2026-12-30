import { useContext, useState } from "react";
import { Markdown, OpenPath } from "../../features/Markdown";
import { fixMessage, type Finding, type Review } from "../../features/review";
import { CheckIcon, ChevronIcon, EyeIcon } from "../Icons";

type Props = { review: Review; passed: boolean; fresh: boolean; onFix?: (text: string) => Promise<unknown> };

export function ReviewCard({ review, passed, fresh, onFix }: Props) {
  const openPath = useContext(OpenPath);
  const [choice, setChoice] = useState<boolean | null>(null);
  const [sent, setSent] = useState<number[]>([]);
  const { findings, lead, clean, by } = review;
  const open = !clean && (choice ?? fresh);
  const left = findings.map((_, i) => i).filter((i) => !sent.includes(i));
  const fix = (which: number[]) => {
    setSent((done) => [...done, ...which]);
    onFix?.(fixMessage(which.map((i) => findings[i]))).catch(() => setSent((done) => done.filter((i) => !which.includes(i))));
  };
  const place = (f: Finding) => `${f.file}${f.line ? `:${f.line}` : ""}`;
  return (
    <section className="rv" aria-label="Fresh review of the change">
      <button type="button" className="rv-head" aria-expanded={open} disabled={clean} onClick={() => setChoice(!open)}>
        <EyeIcon size={16} />
        <b>Fresh review</b>
        {clean && <span className="rv-pill rv-ok"><CheckIcon size={12} />No problems found</span>}
        {findings.length > 0 && <span className="rv-pill rv-warn">{findings.length} to check</span>}
        {!clean && findings.length === 0 && <span className="rv-pill rv-warn">Read this</span>}
        {passed && !open && <span className="rv-pill rv-ok"><CheckIcon size={12} />Checks passed</span>}
        <span className="rv-by">{by}</span>
        {!clean && <ChevronIcon size={12} up={open} />}
      </button>
      {open && (
        <>
          {lead && <div className="rv-lead"><Markdown text={lead} /></div>}
          {findings.length > 0 && (
            <ol className="rv-list">
              {findings.map((f, i) => (
                <li key={i}>
                  <span className="rv-n" aria-hidden="true">{i + 1}</span>
                  <div className="rv-body">
                    {f.file && (openPath
                      ? <button type="button" className="ck-file sh-mono" onClick={() => openPath(f.file)}>{place(f)}</button>
                      : <span className="sh-mono">{place(f)}</span>)}
                    <Markdown text={f.text} />
                  </div>
                  {onFix && <button type="button" className="sh-btn" disabled={sent.includes(i)} title="Sends this finding to the agent as your next message" onClick={() => fix([i])}>{sent.includes(i) ? "Sent" : "Fix this"}</button>}
                </li>
              ))}
            </ol>
          )}
          <div className="rv-foot">
            {passed && <><CheckIcon size={13} /><span>Checks passed</span></>}
            <span className="sh-grow" />
            <button type="button" className="sh-btn" onClick={() => setChoice(false)}>Dismiss</button>
            {onFix && findings.length > 1 && <button type="button" className="sh-btn sh-pri" disabled={left.length === 0} title="Sends the findings to the agent as your next message" onClick={() => fix(left)}>{left.length === 0 ? "Sent" : left.length === findings.length ? (left.length === 2 ? "Fix both" : `Fix all ${left.length}`) : `Fix the other ${left.length}`}</button>}
          </div>
        </>
      )}
    </section>
  );
}
