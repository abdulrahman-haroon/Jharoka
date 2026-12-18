export function Diff({ patch }: { patch: string }) {
  return (
    <pre className="diff" aria-label="Changes">
      {patch.split("\n").map((line, i) => <span key={i} className={line.startsWith("+") && !line.startsWith("+++") ? "d-add" : line.startsWith("-") && !line.startsWith("---") ? "d-del" : line.startsWith("@@") || line.startsWith("diff ") ? "d-hunk" : ""}>{line + "\n"}</span>)}
    </pre>
  );
}
