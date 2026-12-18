import { Fragment, type ReactNode } from "react";
import { parseMarkdown, type Block, type Inline, type ListBlock } from "./markdownParse";

function inline(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    switch (n.kind) {
      case "text": return <Fragment key={i}>{n.text}</Fragment>;
      case "code": return <code key={i} className="md-code">{n.text}</code>;
      case "strong": return <strong key={i}>{inline(n.children)}</strong>;
      case "em": return <em key={i}>{inline(n.children)}</em>;
      case "link": return <span key={i} className="md-link" title={n.url || undefined}>{n.text}</span>;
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
