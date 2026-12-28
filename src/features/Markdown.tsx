import { createContext, Fragment, useContext, type ReactNode } from "react";
import { filePath, parseMarkdown, type Block, type Inline, type ListBlock } from "./markdownParse";

export const OpenPath = createContext<((path: string) => void) | null>(null);

function PathLink({ path, children }: { path: string | null | undefined; children: ReactNode }) {
  const open = useContext(OpenPath);
  if (!path || !open) return <>{children}</>;
  return <button type="button" className="md-path" title={`Open ${path}`} onClick={() => open(path)}>{children}</button>;
}

function inline(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    switch (n.kind) {
      case "text": return <Fragment key={i}>{n.text}</Fragment>;
      case "code": return <PathLink key={i} path={/[\\/]|\.(md|png|jpe?g|gif|webp|mp4|webm|mp3|wav|pdf)\b/i.test(n.text) ? filePath(n.text) : null}><code className="md-code">{n.text}</code></PathLink>;
      case "strong": return <strong key={i}>{inline(n.children)}</strong>;
      case "em": return <em key={i}>{inline(n.children)}</em>;
      case "link": return <PathLink key={i} path={n.path}><span className="md-link" title={n.url || undefined}>{n.text}</span></PathLink>;
    }
  });
}

function List({ list }: { list: ListBlock }) {
  const items = list.items.map((it, i) => (
    <li key={i}>
      {inline(it.children)}
      {it.sub && <List list={it.sub} />}
    </li>
  ));
  return list.ordered ? <ol start={list.start}>{items}</ol> : <ul>{items}</ul>;
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "p": return <p key={i}>{inline(b.children)}</p>;
          case "h": return <p key={i} className={`md-h md-h${Math.min(b.level, 4)}`} role="heading" aria-level={b.level}>{inline(b.children)}</p>;
          case "code": return <pre key={i} className="ck-code" data-lang={b.lang || undefined}>{b.text}</pre>;
          case "quote": return <blockquote key={i} className="md-quote"><Blocks blocks={b.blocks} /></blockquote>;
          case "list": return <List key={i} list={b.list} />;
          case "hr": return <hr key={i} className="md-hr" />;
          case "table": return (
            <div key={i} className="md-table-wrap">
              <table className="md-table">
                <thead><tr>{b.head.map((c, n) => <th key={n}>{inline(c)}</th>)}</tr></thead>
                <tbody>{b.rows.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{inline(c)}</td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
      })}
    </>
  );
}

export function Markdown({ text }: { text: string }) {
  return <div className="ck-prose md"><Blocks blocks={parseMarkdown(text)} /></div>;
}
