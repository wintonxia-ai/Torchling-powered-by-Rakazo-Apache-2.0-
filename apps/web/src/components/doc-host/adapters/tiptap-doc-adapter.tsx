import { Button } from "@rakazo/ui-web";
import { Image } from "@tiptap/extension-image";
import { Link } from "@tiptap/extension-link";
import { Table } from "@tiptap/extension-table";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import { TextSelection } from "@tiptap/pm/state";
import type { Editor, JSONContent } from "@tiptap/react";
import { EditorContent, Extension, Node, useEditor } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import {
  Bold,
  CodeXml,
  Heading1,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Quote,
  Redo2,
  Table2,
  Undo2,
} from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { DocumentError } from "../api";
import type { DocumentAnchor, EditorProps } from "../types";
import { base } from "../types";
import type { LiveEditor } from "./native-collaboration";

export function raster(value: string) {
  const m = /^data:image\/(png|jpeg|gif|webp);base64,([\w+/]+={0,2})$/i.exec(value);
  if (!m || value.length > 12_000_000) return false;
  try {
    const h = atob(m[2]!.slice(0, 24));
    switch (m[1]) {
      case "png":
        return h.startsWith("\x89PNG\r\n\x1a\n");
      case "jpeg":
        return h.startsWith("\xff\xd8\xff");
      case "gif":
        return /^GIF8[79]a/.test(h);
      case "webp":
        return h.startsWith("RIFF") && h.slice(8, 12) === "WEBP";
      default:
        return false;
    }
  } catch {
    return false;
  }
}
function link(uri: string) {
  return /^(https?:\/\/[^\s<>"']+|#[\w-]+)$/i.test(uri);
}
export function markdownHtml(text: string) {
  return renderToStaticMarkup(
    <Markdown
      remarkPlugins={[remarkGfm]}
      skipHtml
      urlTransform={(url, key) => (key === "src" ? (raster(url) ? url : "") : link(url) ? url : "")}
      components={{
        img: ({ src, alt }) =>
          typeof src === "string" && raster(src) ? (
            <img src={src} alt={alt ?? ""} />
          ) : (
            <span>已阻止外部图片</span>
          ),
        a: ({ href, children }) => (href ? <a href={href}>{children}</a> : <span>{children}</span>),
        li: ({ children, node }) => {
          const input = node?.children.find((n) => n.type === "element" && n.tagName === "input");
          return input?.type === "element" ? (
            <li data-type="taskItem" data-checked={String(!!input.properties.checked)}>
              {children}
            </li>
          ) : (
            <li>{children}</li>
          );
        },
        ul: ({ children, className }) => (
          <ul data-type={className?.includes("contains-task-list") ? "taskList" : undefined}>
            {children}
          </ul>
        ),
      }}
    >
      {text}
    </Markdown>,
  );
}
function safeNative(body: string) {
  const doc: JSONContent = JSON.parse(body);
  function validate(n: JSONContent) {
    if (n.type === "image" && !raster(n.attrs?.src ?? ""))
      throw new DocumentError(422, "IMAGE_REJECTED");
    if (n.type === "link" && !link(n.attrs?.href ?? ""))
      throw new DocumentError(422, "LINK_REJECTED");
    n.content?.forEach(validate);
    n.marks?.forEach(validate);
  }
  validate(doc);
  if (doc.type !== "doc") throw Error("文档结构无效");
  return doc;
}
function serialize(n: JSONContent): string {
  const children = n.content ?? [],
    parts = children.map(serialize),
    inline = parts.join(""),
    block = parts.join("\n\n");
  switch (n.type) {
    case "doc":
    case "listItem":
    case "taskItem":
      return block;
    case "text": {
      let s = (n.text ?? "").replace(/[\\*_~\x60[\]]/g, "\\$&");
      for (const m of n.marks ?? []) {
        const mark =
          m.type === "bold" ? "**" : m.type === "italic" ? "_" : m.type === "strike" ? "~~" : "";
        if (m.type === "link") s = `[${s}](${String(m.attrs?.href).replaceAll(")", "%29")})`;
        else if (m.type === "code") s = `\x60${n.text}\x60`;
        else s = mark + s + mark;
      }
      return s;
    }
    case "heading":
      return `${"#".repeat(n.attrs?.level ?? 1)} ${inline}`;
    case "image":
      return `![${n.attrs?.alt ?? ""}](${n.attrs?.src})`;
    case "hardBreak":
      return "  \n";
    case "horizontalRule":
      return "---";
    case "blockquote":
      return block.replace(/^/gm, "> ");
    case "codeBlock": {
      const value = children.map((c) => c.text).join("");
      const fence = "\x60".repeat(
        Math.max(3, ...(value.match(/\x60+/g) ?? []).map((s) => s.length + 1)),
      );
      return `${fence + (n.attrs?.language ?? "")}\n${value}\n${fence}`;
    }
    case "taskList":
    case "bulletList":
    case "orderedList":
      return parts
        .map((s, i) => {
          const prefix =
            n.type === "orderedList"
              ? `${i + (n.attrs?.start ?? 1)}. `
              : n.type === "taskList"
                ? children[i]?.attrs?.checked
                  ? "- [x] "
                  : "- [ ] "
                : "- ";
          return prefix + s.replaceAll("\n", `\n${" ".repeat(prefix.length)}`);
        })
        .join("\n");
    case "table":
      return [
        parts[0],
        `| ${"--- | ".repeat(children[0]?.content?.length ?? 0).trim()}`,
        ...parts.slice(1),
      ].join("\n");
    case "tableRow":
      return `| ${parts.map((s) => s.replaceAll("|", "\\|").replaceAll("\n", " ")).join(" | ")} |`;
    default:
      return inline;
  }
}
export function toMarkdown(editor: Editor) {
  return serialize(editor.getJSON());
}
function cell(header: boolean) {
  const tag = header ? "th" : "td";
  return Node.create({
    name: header ? "tableHeader" : "tableCell",
    content: "paragraph+",
    tableRole: header ? "header_cell" : "cell",
    isolating: true,
    addAttributes() {
      return { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null } };
    },
    parseHTML() {
      return [{ tag }];
    },
    renderHTML() {
      return [tag, 0];
    },
  });
}
export const extensions = [
  StarterKit,
  Extension.create({
    name: "documentBlocks",
    addGlobalAttributes() {
      return [
        {
          types: ["paragraph", "heading", "codeBlock", "blockquote"],
          attributes: { blockId: { default: null, rendered: false } },
        },
      ];
    },
  }),
  Link.configure({ openOnClick: false, autolink: false, linkOnPaste: false, validate: link }),
  Image.configure({ allowBase64: true, inline: true }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Table,
  Node.create({
    name: "tableRow",
    content: "(tableCell | tableHeader)+",
    tableRole: "row",
    parseHTML() {
      return [{ tag: "tr" }];
    },
    renderHTML() {
      return ["tr", 0];
    },
  }),
  cell(false),
  cell(true),
];
type Block = Extract<DocumentAnchor, { kind: "heading_block" }>;
function blocks(editor: Editor) {
  const path: string[] = [];
  const entries: { anchor: Block; from: number; size: number; heading: boolean }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      path.length = Math.min(path.length, node.attrs.level - 1);
      path.push(node.textContent);
    }
    if (node.isTextblock)
      entries.push({
        anchor: {
          kind: "heading_block",
          blockId: node.attrs.blockId ?? `block-${entries.length + 1}`,
          headingPath: [...path],
        },
        from: pos + 1,
        size: node.content.size,
        heading: node.type.name === "heading",
      });
  });
  return entries;
}
export default function TipTapDoc(props: EditorProps) {
  const collab = props.collab ?? props.ticket.collab;
  return collab?.engine === "yjs" ? (
    <NativeSession key={props.ticket.ticketId} {...props} collab={collab} />
  ) : (
    <DocEditor {...props} />
  );
}
function NativeSession(props: EditorProps) {
  const [session, setSession] = useState<LiveEditor | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const initial = useRef(props);
  useLayoutEffect(() => {
    const current = initial.current;
    const abort = new AbortController();
    const stop = () => abort.abort();
    const { controls, signal } = current;
    delete controls.save;
    controls.freeze = stop;
    if (signal.aborted) return;
    signal.addEventListener("abort", stop, { once: true });
    void import("./native-collaboration")
      .then(({ startNative }) =>
        startNative(current, current.collab!, abort.signal, setSession, (state) =>
          setReconnecting(state === "reconnecting"),
        ),
      )
      .catch((error) => {
        if (!abort.signal.aborted) {
          current.callbacks.onCollabFreeze?.("session");
          current.fail(error);
        }
      });
    return () => {
      signal.removeEventListener("abort", stop);
      stop();
    };
  }, []);
  if (!session) return null;
  return (
    <>
      {reconnecting && (
        <p role="status" className="bg-muted px-5 py-2 text-body-sm">
          连接中断，正在重连，本地编辑将在恢复后自动同步
        </p>
      )}
      <DocEditor {...props} editable={session.editable} live={session} />
    </>
  );
}

function DocEditor({
  live,
  ticket,
  callbacks,
  controls,
  editable,
  text,
  signal,
}: EditorProps & { live?: LiveEditor }) {
  const markdown = /^(md|markdown|mdown)$/i.test(ticket.ext);
  const content = useMemo(
    () => (live ? undefined : markdown ? markdownHtml(text) : safeNative(text)),
    [live, markdown, text],
  );
  const image = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string>();
  const [message, notify] = useState("");
  const editor = useEditor({
    ...(live
      ? {
          extensions: [
            StarterKit.configure({ history: false }),
            ...extensions.slice(1),
            ...live.extensions,
          ],
        }
      : { extensions, content }),
    editable,
    enableContentCheck: true,
    editorProps: {
      attributes: { class: "doc-prose", "aria-label": "文档正文" },
      handleDOMEvents: {
        click: (_, e) => {
          if ((e.target as Element).closest("a")) {
            e.preventDefault();
            return true;
          }
          return false;
        },
        paste: (view, event) => {
          event.preventDefault();
          const value = event.clipboardData?.getData("text/plain");
          if (view.editable && value) view.dispatch(view.state.tr.insertText(value));
          return true;
        },
        drop: (_, event) => {
          event.preventDefault();
          return true;
        },
      },
    },
    onUpdate: () => {
      if (!live) callbacks.onDirtyChange(true);
    },
    onSelectionUpdate: ({ editor }) => {
      const { from, to } = editor.state.selection;
      const b = blocks(editor).find((e) => from >= e.from && from <= e.from + e.size);
      if (!b || from === to || to > b.from + b.size) {
        callbacks.onSelectionChange(null);
        return;
      }
      callbacks.onSelectionChange(
        { ...b.anchor, startOffset: from - b.from, endOffset: to - b.from },
        editor.state.doc.textBetween(from, to).slice(0, 500),
      );
    },
  });
  useLayoutEffect(() => {
    if (!editor) return;
    editor.setEditable(editable, false);
    if (live) live.attach(editor);
    else {
      controls.freeze = () => editor.setEditable(false, false);
      controls.save = () => ({
        ...base(ticket),
        contentType: markdown ? "text/markdown" : "application/json",
        bodyUtf8: markdown ? toMarkdown(editor) : JSON.stringify(editor.getJSON()),
      });
    }
    controls.highlight = (anchor) => {
      if (anchor.kind !== "heading_block") return;
      const list = blocks(editor);
      const b =
        list.find((b) => b.anchor.blockId === anchor.blockId) ??
        list.find(
          (b) =>
            !b.heading &&
            b.anchor.headingPath.slice(-anchor.headingPath.length).join("/") ===
              anchor.headingPath.join("/"),
        );
      if (!b) return;
      const from = b.from + Math.max(0, Math.min(b.size, anchor.startOffset ?? 0)),
        to = b.from + Math.min(b.size, anchor.endOffset ?? b.size);
      if (to < from) return;
      editor.view.dispatch(
        editor.state.tr
          .setSelection(TextSelection.create(editor.state.doc, from, to))
          .scrollIntoView(),
      );
      editor.view.focus();
    };
  }, [controls, editable, editor, live, markdown, ticket]);
  if (!editor) return null;
  const cmd = () => editor.chain().focus();
  const tools = [
    ["撤销", Undo2, () => cmd().undo().run()],
    ["重做", Redo2, () => cmd().redo().run()],
    [
      "一级标题",
      Heading1,
      () => cmd().toggleHeading({ level: 1 }).run(),
      editor.isActive("heading", { level: 1 }),
    ],
    [
      "二级标题",
      Heading2,
      () => cmd().toggleHeading({ level: 2 }).run(),
      editor.isActive("heading", { level: 2 }),
    ],
    ["加粗", Bold, () => cmd().toggleBold().run(), editor.isActive("bold")],
    ["斜体", Italic, () => cmd().toggleItalic().run(), editor.isActive("italic")],
    ["无序列表", List, () => cmd().toggleBulletList().run(), editor.isActive("bulletList")],
    [
      "有序列表",
      ListOrdered,
      () => cmd().toggleOrderedList().run(),
      editor.isActive("orderedList"),
    ],
    ["任务列表", ListChecks, () => cmd().toggleTaskList().run(), editor.isActive("taskList")],
    ["引用", Quote, () => cmd().toggleBlockquote().run(), editor.isActive("blockquote")],
    [
      "插入链接",
      Link2,
      () => setUrl(editor.getAttributes("link").href ?? ""),
      editor.isActive("link"),
    ],
    ["本地图片", ImagePlus, () => image.current?.click()],
    ["插入表格", Table2, () => cmd().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()],
    ["代码块", CodeXml, () => cmd().toggleCodeBlock().run(), editor.isActive("codeBlock")],
  ] as const;
  return (
    <>
      {editable && (
        <div className="doc-tools">
          {tools.map(([label, Icon, run, active], index) => (
            <Button
              type="button"
              title={label}
              aria-label={label}
              key={label}
              size="icon"
              variant="ghost"
              aria-pressed={!!active}
              className={[2, 6, 10].includes(index) ? "ms-3" : ""}
              onClick={() => run()}
            >
              <Icon />
            </Button>
          ))}
          {editor.isActive("table") && (
            <>
              <Button variant="ghost" onClick={() => cmd().addRowAfter().run()}>
                增行
              </Button>
              <Button variant="ghost" onClick={() => cmd().addColumnAfter().run()}>
                增列
              </Button>
              <Button variant="ghost" onClick={() => cmd().deleteRow().run()}>
                删行
              </Button>
              <Button variant="ghost" onClick={() => cmd().deleteColumn().run()}>
                删列
              </Button>
            </>
          )}
          <input
            hidden
            ref={image}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (!file) return;
              if (file.size > 8 * 1024 * 1024) {
                notify("请选择 8 MB 以内的图片");
                return;
              }
              const reader = new FileReader();
              reader.onload = () => {
                if (signal.aborted || !editor.isEditable) return;
                const src = String(reader.result);
                if (!raster(src)) {
                  notify("仅支持本地 PNG、JPEG、GIF 或 WebP 图片");
                  return;
                }
                notify("");
                cmd().setImage({ src, alt: "插图" }).run();
              };
              reader.readAsDataURL(file);
            }}
          />
        </div>
      )}
      {editable && url !== undefined && (
        <form
          className="doc-tools"
          onSubmit={(e) => {
            e.preventDefault();
            if (!url) cmd().extendMarkRange("link").unsetLink().run();
            else if (link(url)) cmd().extendMarkRange("link").setLink({ href: url }).run();
            else {
              notify("请输入有效网址或文内锚点");
              return;
            }
            setUrl(undefined);
            notify("");
          }}
        >
          <input
            className="min-w-0 flex-1 bg-transparent p-2"
            aria-label="链接地址"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://"
          />
          <Button type="submit">{url ? "应用" : "移除链接"}</Button>
          <Button type="button" variant="ghost" onClick={() => setUrl(undefined)}>
            取消
          </Button>
        </form>
      )}
      {message && (
        <p role="alert" className="p-2 text-center text-body-sm">
          {message}
        </p>
      )}
      <div className="doc-scroll bg-background">
        <EditorContent
          editor={editor}
          data-doc-editor=""
          className="mx-auto min-h-full w-full min-w-0 bg-card"
          style={{ width: "100%", maxWidth: "var(--doc-line-width, 920px)" }}
        />
      </div>
    </>
  );
}
