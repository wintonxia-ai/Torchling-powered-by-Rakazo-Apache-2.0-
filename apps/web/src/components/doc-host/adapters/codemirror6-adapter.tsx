import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  undo,
} from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { sql } from "@codemirror/lang-sql";
import { unifiedMergeView } from "@codemirror/merge";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import type { Range } from "@codemirror/state";
import { Compartment, EditorState } from "@codemirror/state";
import type { ViewUpdate } from "@codemirror/view";
import {
  Decoration,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
  ViewPlugin,
} from "@codemirror/view";
import { Button } from "@rakazo/ui-web";
import { FileDiff, Redo2, Search, Undo2 } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { EditorProps } from "../types";
import { base } from "../types";

function syntax(ext: string) {
  const lang =
    ext === "json"
      ? json()
      : ext === "sql"
        ? sql()
        : /^[cm]?[jt]sx?$/.test(ext)
          ? javascript({ typescript: ext.startsWith("ts"), jsx: ext.endsWith("x") })
          : null;
  // Use the installed grammar and the workspace palette. Only decorate the visible lines.
  function spans(view: EditorView) {
    const doc = view.state.doc;
    const marks: Range<Decoration>[] = [];
    for (const { from, to } of view.visibleRanges) {
      const part = doc.sliceString(from, to);
      const mark = (start: number, end: number, cls: string) => {
        if (start < end)
          marks.push(Decoration.mark({ class: cls }).range(from + start, from + end));
      };
      if (lang)
        lang.language.parser.parse(part).iterate({
          enter(node) {
            if (node.node.firstChild) return;
            const n = node.name;
            if (/String|Number|Boolean|Literal|Null/.test(n))
              mark(node.from, node.to, "text-success");
            else if (
              /Keyword|Name|Identifier|Property|^(const|let|var|return|function|class|if|else|export|import)$/.test(
                n,
              )
            )
              mark(node.from, node.to, "text-primary");
            else if (/Comment/.test(n)) mark(node.from, node.to, "text-muted-foreground");
          },
        });
      else
        for (const match of part.matchAll(
          /#[^\n]*|"[^"\n]*"|'[^'\n]*'|[\w.-]+(?=\s*:)|\b(?:true|false|null|\d+|def|class|return|if|else|import|from)\b/g,
        )) {
          mark(
            match.index,
            match.index + match[0].length,
            match[0].startsWith("#") ? "text-muted-foreground" : "text-primary",
          );
        }
    }
    return Decoration.set(marks, true);
  }
  return [
    lang ?? [],
    ViewPlugin.fromClass(
      class {
        decorations;
        constructor(view: EditorView) {
          this.decorations = spans(view);
        }
        update(update: ViewUpdate) {
          if (update.docChanged || update.viewportChanged) this.decorations = spans(update.view);
        }
      },
      { decorations: (v) => v.decorations },
    ),
  ];
}
export default function CodeMirror6({ ticket, text, callbacks, controls, editable }: EditorProps) {
  const parent = useRef<HTMLDivElement>(null),
    view = useRef<EditorView>(null);
  const [diff, toggle] = useState(false);
  const [comparison] = useState(() => new Compartment());
  useLayoutEffect(() => {
    const host = parent.current;
    if (!host) return;
    const mode = new Compartment();
    const permission = (active: boolean) => [
      EditorState.readOnly.of(!active),
      EditorView.editable.of(active),
    ];
    const cm = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: text,
        extensions: [
          syntax(ticket.ext),
          lineNumbers(),
          history(),
          highlightActiveLine(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "文档源码" }),
          mode.of(permission(editable)),
          comparison.of([]),
          search({ top: true }),
          EditorState.phrases.of({
            Find: "查找",
            Replace: "替换",
            next: "下一处",
            previous: "上一处",
            all: "全部",
            replace: "替换",
            "replace all": "全部替换",
            "match case": "区分大小写",
            "by word": "全词",
            regexp: "正则表达式",
            close: "关闭",
          }),
          keymap.of([...searchKeymap, ...historyKeymap, indentWithTab, ...defaultKeymap]),
          EditorView.theme({
            "&": { height: "100%", color: "var(--foreground)", backgroundColor: "var(--card)" },
            ".cm-scroller": {
              overflow: "auto",
              overscrollBehavior: "contain",
              lineHeight: "1.8",
              fontSize: "15px",
            },
            ".cm-content": { padding: "18px 0", caretColor: "var(--primary)" },
            ".cm-gutters,.cm-panels": {
              backgroundColor: "var(--muted)",
              color: "var(--muted-foreground)",
              border: "none",
            },
            ".cm-activeLine,.cm-activeLineGutter": {
              backgroundColor: "var(--accent)",
              color: "var(--foreground)",
            },
            ".cm-searchMatch": {
              background: "var(--sidebar-accent)",
              outline: "1px solid var(--ring)",
            },
            ".cm-search button,.cm-search input[type=text]": {
              background: "var(--card)",
              color: "var(--foreground)",
              minHeight: "36px",
            },
            ".cm-deletedChunk": { color: "var(--destructive)", background: "var(--muted)" },
            ".cm-changedLine": { background: "var(--sidebar-accent)" },
          }),
          EditorView.updateListener.of((update) => {
            const { doc, selection } = update.state;
            if (update.docChanged) callbacks.onDirtyChange(doc.toString() !== text);
            if (!update.selectionSet) return;
            const { from, to } = selection.main;
            const a = doc.lineAt(from),
              b = doc.lineAt(to);
            callbacks.onSelectionChange(
              {
                kind: "text_lines",
                startLine: a.number,
                endLine: b.number,
                startCol: from - a.from,
                endCol: to - b.from,
              },
              doc.sliceString(from, Math.min(to, from + 500)),
            );
          }),
        ],
      }),
    });
    view.current = cm;
    controls.freeze = () => cm.dispatch({ effects: mode.reconfigure(permission(false)) });
    controls.save = () => ({
      ...base(ticket),
      contentType: ticket.ext === "json" ? "application/json" : "text/plain",
      bodyUtf8: cm.state.sliceDoc(),
    });
    controls.highlight = (anchor) => {
      if (anchor.kind !== "text_lines") return;
      const doc = cm.state.doc;
      if (anchor.startLine < 1 || anchor.endLine > doc.lines || anchor.startLine > anchor.endLine)
        return;
      const a = doc.line(anchor.startLine),
        b = doc.line(anchor.endLine);
      cm.dispatch({
        selection: {
          anchor: a.from + Math.min(a.length, anchor.startCol ?? 0),
          head: b.from + Math.min(b.length, anchor.endCol ?? b.length),
        },
        scrollIntoView: true,
      });
      cm.focus();
    };
    return () => {
      view.current = null;
      cm.destroy();
    };
  }, [callbacks, comparison, controls, editable, text, ticket]);
  return (
    <>
      <div className="doc-tools">
        <Button variant="ghost" onClick={() => view.current && openSearchPanel(view.current)}>
          <Search />
          {editable ? "查找替换" : "查找"}
        </Button>
        {editable && (
          <>
            <Button
              variant="ghost"
              aria-pressed={diff}
              onClick={() => {
                view.current?.dispatch({
                  effects: comparison.reconfigure(
                    diff ? [] : unifiedMergeView({ original: text, mergeControls: false }),
                  ),
                });
                toggle(!diff);
              }}
            >
              <FileDiff />
              行级差异
            </Button>
            <Button
              size="icon"
              aria-label="撤销"
              variant="ghost"
              onClick={() => view.current && undo(view.current)}
            >
              <Undo2 />
            </Button>
            <Button
              size="icon"
              aria-label="重做"
              variant="ghost"
              onClick={() => view.current && redo(view.current)}
            >
              <Redo2 />
            </Button>
          </>
        )}
      </div>
      <div className="min-h-0 flex-1" ref={parent} />
    </>
  );
}
