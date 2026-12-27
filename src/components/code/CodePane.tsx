import { useEffect, useRef } from "react";
import { EditorState, type Extension } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { standardKeymap } from "@codemirror/commands";
import { MergeView, unifiedMergeView } from "@codemirror/merge";
import { languages } from "@codemirror/language-data";
import { tags as t } from "@lezer/highlight";

const colors = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.bool, t.null, t.self], color: "var(--code-keyword)" },
  { tag: [t.controlKeyword, t.moduleKeyword], color: "var(--code-control)" },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], color: "var(--code-string)" },
  { tag: [t.number, t.unit], color: "var(--code-number)" },
  { tag: [t.comment, t.meta], color: "var(--code-comment)", fontStyle: "italic" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--code-type)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: "var(--code-function)" },
  { tag: [t.propertyName, t.attributeName, t.variableName], color: "var(--code-variable)" },
  { tag: [t.tagName, t.heading], color: "var(--code-keyword)", fontWeight: "600" },
  { tag: [t.link, t.url], color: "var(--code-string)", textDecoration: "underline" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "700" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", color: "var(--sh-t1)", backgroundColor: "var(--sh-pane)", fontSize: "13px" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--sh-mono)", lineHeight: "20px", scrollbarColor: "var(--sh-hair2) transparent" },
  ".cm-gutters": { backgroundColor: "var(--sh-pane)", color: "var(--sh-t3)", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { minWidth: "44px", padding: "0 8px 0 12px" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--sh-t1) 5%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--sh-t1)" },
  ".cm-cursor": { borderLeftColor: "var(--sh-t1)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "color-mix(in srgb, var(--sh-work) 28%, transparent)" },
  ".cm-selectionMatch, .cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--sh-need) 26%, transparent)" },
  ".cm-searchMatch-selected": { backgroundColor: "color-mix(in srgb, var(--sh-need) 52%, transparent)" },
  ".cm-panels": { backgroundColor: "var(--sh-bg)", color: "var(--sh-t1)" },
  ".cm-panels-top": { borderBottom: "1px solid var(--sh-hair)" },
  ".cm-panel.cm-search input, .cm-panel.cm-search button": { border: "1px solid var(--sh-hair2)", borderRadius: "4px", background: "var(--sh-pane)", color: "var(--sh-t1)" },
  ".cm-panel.cm-search label": { color: "var(--sh-t2)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--sh-raise)", border: "none", color: "var(--sh-t2)" },
  ".cm-changedLine, .cm-insertedLine": { backgroundColor: "var(--sh-add) !important" },
  ".cm-deletedChunk, &.cm-merge-a .cm-changedLine": { backgroundColor: "var(--sh-del) !important" },
  ".cm-changedText": { background: "color-mix(in srgb, var(--sh-done) 24%, transparent) !important" },
  "&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText": { background: "color-mix(in srgb, var(--sh-danger) 26%, transparent) !important" },
  ".cm-collapsedLines": { background: "var(--sh-bg)", color: "var(--sh-t2)", padding: "4px 12px" },
});

export type Cursor = { line: number; column: number; selected: number };

type Props = {
  path: string;
  text: string;
  original?: string;
  sideBySide?: boolean;
  wrap: boolean;
  line?: number;
  onCursor: (cursor: Cursor) => void;
  onLanguage: (name: string) => void;
};

export function CodePane({ path, text, original, sideBySide, wrap, line, onCursor, onLanguage }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scrolls = useRef(new Map<string, number>());

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const root = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    const mount = document.createElement("div");
    mount.style.cssText = "height:100%;overflow:hidden";
    root.appendChild(mount);
    let gone = false;
    let destroy = () => {};
    const description = LanguageDescription.matchFilename(languages, path.split("/").pop() ?? path);
    onLanguage(description?.name ?? "Plain text");
    onCursor({ line: line ?? 1, column: 1, selected: 0 });

    void Promise.resolve(description?.load()).catch(() => undefined).then((language) => {
      if (gone) return;
      const shared: Extension[] = [
        lineNumbers(), highlightSpecialChars(), foldGutter(), drawSelection(), bracketMatching(),
        highlightActiveLine(), highlightActiveLineGutter(), highlightSelectionMatches(), search({ top: true }),
        keymap.of([...searchKeymap, ...foldKeymap, ...standardKeymap]),
        syntaxHighlighting(colors), theme, EditorState.readOnly.of(true),
        ...(language ? [language] : []),
        ...(wrap ? [EditorView.lineWrapping] : []),
        EditorView.updateListener.of((u) => {
          if (!u.selectionSet) return;
          const { from, to, head } = u.state.selection.main;
          const at = u.state.doc.lineAt(head);
          onCursor({ line: at.number, column: head - at.from + 1, selected: to - from });
        }),
      ];
      const collapse = { margin: 3, minSize: 6 };
      let view: EditorView;
      if (original !== undefined && sideBySide) {
        const merge = new MergeView({ a: { doc: original, extensions: shared }, b: { doc: text, extensions: shared }, parent: mount, root, collapseUnchanged: collapse, gutter: false });
        merge.dom.style.cssText = "height:100%;overflow:auto";
        view = merge.b;
        destroy = () => merge.destroy();
      } else {
        const diff = original === undefined ? [] : [unifiedMergeView({ original, mergeControls: false, gutter: false, collapseUnchanged: collapse })];
        view = new EditorView({ doc: text, extensions: [...shared, ...diff], parent: mount, root });
        destroy = () => view.destroy();
      }
      const scroller = original !== undefined && sideBySide ? (mount.firstElementChild as HTMLElement) : view.scrollDOM;
      if (line && line <= view.state.doc.lines) {
        const at = view.state.doc.line(line);
        view.dispatch({ selection: { anchor: at.from, head: at.to }, effects: EditorView.scrollIntoView(at.from, { y: "center" }) });
      } else {
        const top = scrolls.current.get(path) ?? 0;
        requestAnimationFrame(() => { scroller.scrollTop = top; });
      }
      scroller.addEventListener("scroll", () => scrolls.current.set(path, scroller.scrollTop), { passive: true });
    });

    return () => {
      gone = true;
      destroy();
      mount.remove();
    };
  }, [path, text, original, sideBySide, wrap, line, onCursor, onLanguage]);

  return <div className="code-pane" ref={host} />;
}
