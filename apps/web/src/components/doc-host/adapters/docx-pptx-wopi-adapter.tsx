import { Button, SectionHeading, Textarea } from "@rakazo/ui-web";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  List,
  PanelRightClose,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Notice } from "../../Notice";
import OfficePreview from "../../rich-preview/OfficePreview";
import { archive } from "../../rich-preview/office";
import { slides } from "../../rich-preview/PptxPreviewPane";
import { DocumentError, requireActive, stream } from "../api";
import { DocumentHostModal } from "../DocumentReferencesDrawer";
import type { EditorProps, FileReference, Ticket } from "../types";
import { base, visibleLabel } from "../types";

type Difference = { label: string; before: string; after: string };
type Conversion = {
  docId: string;
  revisionId?: string;
  fileName: string;
  diffReport: { changes: Difference[]; warnings: string[] };
};
type Operation = "convert-native" | "export-docx" | "export-pptx" | "wopi";
export function frameUrl(input: string, t: Ticket) {
  if (!t.wopiEligible || t.isPinnedHistoricalRevision || !input) return;
  const url = new URL(input, location.origin);
  if (
    url.origin !== location.origin ||
    url.username ||
    url.password ||
    url.hash ||
    !url.pathname.startsWith("/api/v1/torchling/wopi/") ||
    url.href.includes(t.scopeToken)
  )
    return;
  return url.href;
}
export async function officeRequest(
  t: Ticket,
  signal: AbortSignal,
  operation: Operation,
  payload: object = {},
) {
  const ext = t.ext.toLowerCase();
  if (
    t.isPinnedHistoricalRevision ||
    (operation === "wopi"
      ? !t.wopiEligible || t.collab?.engine === "office"
      : operation === "convert-native"
        ? !t.canConvertNative || ext !== "docx"
        : !t.canDownload || operation !== `export-${ext}`)
  )
    throw new DocumentError(403, "OFFICE_DENIED");
  return stream(
    t,
    signal,
    `/api/v1/torchling/doc-stream/${encodeURIComponent(t.docId)}/${operation}`,
    { ...payload, ...base(t) },
  );
}
export default function OfficeAdapter({
  ticket,
  signal,
  controls,
  callbacks,
  blob,
  fail,
}: EditorProps) {
  const ppt = ticket.ext.toLowerCase() === "pptx";
  const [open, setOpen] = useState(false);
  const [draft, change] = useState<string[]>([]);
  const [error, report] = useState("");
  const [busy, wait] = useState(false);
  const [frozen, lock] = useState(ticket.isPinnedHistoricalRevision);
  const [page, go] = useState(1);
  const [pages, count] = useState(1);
  const [native, converted] = useState<Conversion>();
  const [file, inspect] = useState<FileReference>();
  const [frame, embed] = useState<string>();
  const [scale, zoom] = useState(1);
  useEffect(() => {
    controls.freeze = () => {
      lock(true);
      embed(undefined);
      inspect(undefined);
      setOpen(false);
    };
    controls.highlight = (a) => {
      if (a.kind === "slide_node" && a.slideIndex >= 1 && a.slideIndex <= pages) go(a.slideIndex);
    };
    return () => {
      controls.freeze = undefined;
      controls.highlight = undefined;
    };
  }, [controls, pages]);
  useEffect(() => {
    if (!ppt) return;
    callbacks.onSelectionChange({ kind: "slide_node", slideIndex: page });
  }, [ppt, callbacks, page]);
  useEffect(() => {
    if (!ppt) return;
    let live = true;
    void blob
      .arrayBuffer()
      .then((bytes) => {
        if (!live || signal.aborted) return;
        const doc = archive(bytes);
        try {
          change(
            slides(doc).map((slide) =>
              slide.parts
                .map((part) => part.text)
                .filter(Boolean)
                .join("\n"),
            ),
          );
        } finally {
          doc.dispose();
        }
      })
      .catch(() => {
        if (live && !signal.aborted) report("无法提取提案大纲，可继续查阅原件。");
      });
    return () => {
      live = false;
    };
  }, [blob, signal, ppt]);
  useEffect(() => {
    if (!ppt || frame) return;
    function turn(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        (e.target instanceof HTMLElement &&
          e.target.closest("input,textarea,[contenteditable=true]"))
      )
        return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      go((p) => Math.min(pages, Math.max(1, p + (e.key === "ArrowLeft" ? -1 : 1))));
    }
    window.addEventListener("keydown", turn, { signal });
    return () => window.removeEventListener("keydown", turn);
  }, [ppt, pages, frame, signal]);
  async function run(operation: Operation) {
    if (busy || frozen) return;
    report("");
    wait(true);
    try {
      const response = await officeRequest(
        ticket,
        signal,
        operation,
        operation === "export-pptx"
          ? { outline: draft }
          : operation === "export-docx"
            ? { nativeDocId: native?.docId }
            : {},
      );
      if (operation === "wopi") {
        const { frameUrl: url } = await response.json();
        const safe = frameUrl(url, ticket);
        requireActive(ticket, signal);
        if (!safe) throw Error();
        embed(safe);
      } else if (operation === "convert-native") {
        const result: Conversion = await response.json();
        requireActive(ticket, signal);
        if (
          !result.docId ||
          result.docId === ticket.docId ||
          !Array.isArray(result.diffReport?.changes) ||
          !Array.isArray(result.diffReport?.warnings)
        )
          throw Error();
        converted(result);
        setOpen(true);
      } else {
        const copy = await response.blob();
        const head = new Uint8Array(await copy.slice(0, 4).arrayBuffer());
        requireActive(ticket, signal);
        if (
          head[0] !== 80 ||
          head[1] !== 75 ||
          head[2] !== 3 ||
          head[3] !== 4 ||
          !callbacks.onExport
        )
          throw Error();
        await callbacks.onExport(
          copy,
          `${ticket.fileName.replace(/\.(pptx|docx)$/i, "")} · ${ppt ? "提案.pptx" : "副本.docx"}`,
        );
      }
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof DocumentError && [401, 403, 422].includes(e.status)) fail(e);
      else
        report(
          e instanceof DocumentError && e.code === "SANDBOX_UNAVAILABLE"
            ? "离线转换服务不可用，可继续查阅原件。"
            : e instanceof DocumentError && e.status === 409
              ? "版本已变化，请重新打开核对。"
              : "未能完成操作，原件未更改。",
        );
    } finally {
      if (!signal.aborted) wait(false);
    }
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b bg-dialog px-4 py-2">
        <FileText className="size-4 text-primary" />
        <span className="me-auto text-body-sm">原件只读</span>
        {ppt && (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="上一页"
              disabled={page <= 1}
              onClick={() => go(page - 1)}
            >
              <ChevronLeft />
            </Button>
            <span className="text-label tabular-nums">
              {page} / {pages}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="下一页"
              disabled={page >= pages}
              onClick={() => go(page + 1)}
            >
              <ChevronRight />
            </Button>
            <Button variant="ghost" size="sm" aria-pressed={open} onClick={() => setOpen(!open)}>
              <List />
              提案大纲
            </Button>
          </>
        )}
        {!ppt && (
          <>
            <Button
              variant="ghost"
              size="sm"
              aria-label="缩小"
              disabled={scale <= 0.5}
              onClick={() => zoom(scale - 0.25)}
            >
              −
            </Button>
            <span className="text-label">{scale * 100}%</span>
            <Button
              variant="ghost"
              size="sm"
              aria-label="放大"
              disabled={scale >= 2}
              onClick={() => zoom(scale + 0.25)}
            >
              ＋
            </Button>
            {native ? (
              <Button size="sm" variant="ghost" onClick={() => setOpen(!open)}>
                核对差异
              </Button>
            ) : (
              !frozen &&
              ticket.canConvertNative && (
                <Button size="sm" disabled={busy} onClick={() => void run("convert-native")}>
                  转为原生协作文档
                </Button>
              )
            )}
          </>
        )}
        {!frozen && ticket.canDownload && callbacks.onExport && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || (ppt && !draft.length)}
            onClick={() => void run(ppt ? "export-pptx" : "export-docx")}
          >
            <Download />
            {ppt ? "导出提案 PPTX" : "另导出 DOCX"}
          </Button>
        )}
        {!frozen && ticket.wopiEligible === true && ticket.collab?.engine !== "office" && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => (frame ? embed(undefined) : void run("wopi"))}
          >
            {frame ? "返回原件" : "打开隔离编辑器"}
          </Button>
        )}
      </div>
      {error && <Notice tone="warning">{error}</Notice>}
      {busy && (
        <span role="status" className="px-4 py-2 text-body-sm">
          正在处理副本…
        </span>
      )}
      {frame && !frozen ? (
        <iframe
          className="min-h-0 flex-1"
          title="隔离办公编辑器"
          sandbox="allow-scripts allow-forms"
          referrerPolicy="no-referrer"
          src={frame}
        />
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className={`min-w-0 flex-1 ${open ? "hidden md:block" : ""}`}>
            <OfficePreview
              type={ppt ? "pptx" : "docx"}
              blob={blob}
              page={page}
              go={go}
              count={count}
              zoom={scale}
            />
          </div>
          {open && (
            <aside
              className="flex w-full flex-col bg-dialog md:w-96"
              aria-label={ppt ? "提案大纲" : "转换差异"}
            >
              <div className="flex items-center justify-between p-4">
                <SectionHeading variant="title">{ppt ? "提案大纲" : "转换差异"}</SectionHeading>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="收起侧栏"
                  onClick={() => setOpen(false)}
                >
                  <PanelRightClose />
                </Button>
              </div>
              <div className="min-h-0 flex-1 space-y-4 overflow-auto px-4 pb-5 text-body-sm">
                {ppt ? (
                  <>
                    <p className="text-muted-foreground">大纲修改仅用于导出提案，关闭后不保留。</p>
                    {draft.map((value, i) => (
                      <div key={i}>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-pressed={page === i + 1}
                          onClick={() => go(i + 1)}
                        >
                          第 {i + 1} 张
                        </Button>
                        <Textarea
                          aria-label={`第 ${i + 1} 张提案`}
                          readOnly={frozen || !ticket.canDownload}
                          value={value}
                          rows={4}
                          maxLength={8000}
                          onChange={(e) =>
                            change(draft.map((v, k) => (i === k ? e.target.value : v)))
                          }
                        />
                      </div>
                    ))}
                  </>
                ) : (
                  native && (
                    <>
                      <p className="text-muted-foreground">原件已保留。请核对副本后再开始编辑。</p>
                      {native.diffReport.warnings.map((warning, i) => (
                        <Notice key={i} tone="warning">
                          {visibleLabel(warning)}
                        </Notice>
                      ))}
                      {!native.diffReport.changes.length && <p>转换报告未列出结构变化。</p>}
                      {native.diffReport.changes.map((item, i) => (
                        <div key={i} className="space-y-2 border-b pb-3">
                          <p className="font-medium">{visibleLabel(item.label)}</p>
                          <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-2 break-words">
                            <span>{visibleLabel(item.before)}</span>
                            <ArrowRight className="size-4 text-primary" />
                            <span>{visibleLabel(item.after)}</span>
                          </div>
                        </div>
                      ))}
                      <Button
                        disabled={frozen}
                        onClick={() =>
                          inspect({ docId: native.docId, name: native.fileName, size: 0 })
                        }
                      >
                        打开原生副本
                      </Button>
                    </>
                  )
                )}
              </div>
            </aside>
          )}
        </div>
      )}
      {file && <DocumentHostModal file={file} close={() => inspect(undefined)} />}
    </>
  );
}
