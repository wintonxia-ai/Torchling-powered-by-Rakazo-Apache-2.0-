import { Button } from "@rakazo/ui-web";
import { ChevronLeft, ChevronRight, Download, Minus, Plus, RotateCw, Scan } from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useEffect, useRef, useState } from "react";
import { useEventListener } from "../../../lib/use-event-listener";
import { requireActive } from "../api";
import type { Annotation, DocumentAnchor, EditorProps } from "../types";
import { annotationText, visibleLabel } from "../types";

GlobalWorkerOptions.workerSrc = worker;
type Region = Extract<DocumentAnchor, { kind: "pdf_region" }>;
type Rotation = Region["rotation"];
type Rect = Region["rects"][number];
export function rotateRect(rect: Rect, source: Rotation, target: Rotation): Rect {
  let { x, y, w, h } = rect;
  for (let i = (target - source + 360) % 360; i > 0; i -= 90) [x, y, w, h] = [1 - y - h, x, h, w];
  return { x, y, w, h };
}
const clamp = (n: number) => Math.max(0, Math.min(1, n));
export function region(
  a: { x: number; y: number },
  b: { x: number; y: number },
  page: number,
  rotation: Rotation,
): Region {
  const x = clamp(a.x),
    y = clamp(a.y),
    u = clamp(b.x),
    v = clamp(b.y);
  return {
    kind: "pdf_region",
    page,
    rotation,
    unit: "normalized_page_0_1",
    rects: [{ x: Math.min(x, u), y: Math.min(y, v), w: Math.abs(x - u), h: Math.abs(y - v) }],
  };
}
export async function annotatedCopy(source: Uint8Array, items: Annotation[]) {
  const { PDFDocument, PDFHexString, PDFName, rgb } = await import("pdf-lib");
  const copy = await PDFDocument.load(source.slice(), { updateMetadata: false });
  const pages = copy.getPages();
  const amber = rgb(0.97, 0.64, 0.06);
  for (const [i, item] of items.entries()) {
    const a = item.anchor;
    if (a.kind !== "pdf_page" && a.kind !== "pdf_region") continue;
    const page = pages[a.page - 1];
    if (!page) throw Error("页码无效");
    const box = page.getCropBox();
    const rects =
      a.kind === "pdf_region"
        ? a.rects.map((r) => rotateRect(r, a.rotation, 0))
        : [{ x: 0.04, y: 0.04 + (i % 18) * 0.045, w: 0.04, h: 0.032 }];
    for (const rect of rects) {
      const x = box.x + rect.x * box.width,
        y = box.y + (1 - rect.y - rect.h) * box.height,
        width = rect.w * box.width,
        height = rect.h * box.height;
      page.drawRectangle({
        x,
        y,
        width,
        height,
        color: amber,
        opacity: 0.25,
        borderWidth: 1,
        borderColor: amber,
      });
      const note = copy.context.obj({
        Type: "Annot",
        Subtype: "Text",
        Rect: [x, y + height - 18, x + 18, y + height],
        Contents: PDFHexString.fromText(annotationText(item)),
        Name: PDFName.of("Comment"),
        F: 4,
        C: [1, 0.65, 0],
      });
      page.node.addAnnot(copy.context.register(note));
    }
  }
  return copy.save();
}
function pdfAnchor(a: DocumentAnchor): a is Region | { kind: "pdf_page"; page: number } {
  return a.kind === "pdf_region" || a.kind === "pdf_page";
}
export default function PdfAnnotator({
  ticket,
  callbacks,
  controls,
  blob,
  signal,
  annotations,
  fail,
}: EditorProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, go] = useState(1),
    [zoom, scale] = useState(1);
  const [turn, rotate] = useState(0),
    [rotation, setRotation] = useState<Rotation>(0);
  const [selection, select] = useState<Region>();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [embedded, setEmbedded] = useState<string[]>([]);
  const [message, notify] = useState("");
  const move = (n: number) => {
    if (!pdf || n < 1 || n > pdf.numPages) return;
    go(n);
    select(undefined);
    callbacks.onSelectionChange({ kind: "pdf_page", page: n });
  };
  useEventListener(window, "keydown", (e) => {
    if ((e.target as HTMLElement)?.closest?.("input,textarea,[contenteditable=true]")) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      move(page + (e.key === "ArrowRight" ? 1 : -1));
    }
  });
  useEffect(() => {
    controls.highlight = (a) => {
      if (pdfAnchor(a)) {
        callbacks.onSelectionChange(a);
        go(a.page);
        select(a.kind === "pdf_region" ? a : undefined);
      }
    };
    callbacks.onSelectionChange({ kind: "pdf_page", page: 1 });
    let task: ReturnType<typeof getDocument> | undefined;
    let live = true;
    void blob
      .arrayBuffer()
      .then(async (bytes) => {
        if (!live) return;
        requireActive(ticket, signal);
        task = getDocument({
          data: new Uint8Array(bytes),
          isEvalSupported: false,
          useWorkerFetch: false,
          enableXfa: false,
          disableAutoFetch: true,
        });
        const doc = await task.promise;
        requireActive(ticket, signal);
        if (live) setPdf(doc);
      })
      .catch((e) => {
        if (live) fail(e);
      });
    return () => {
      live = false;
      void task?.destroy();
    };
  }, [blob, callbacks, controls, fail, signal, ticket]);
  useEffect(() => {
    if (!pdf) return;
    let task: RenderTask | undefined;
    let live = true;
    setReady(false);
    void pdf
      .getPage(page)
      .then(async (p) => {
        const c = canvas.current;
        if (!c || !live) return;
        requireActive(ticket, signal);
        const angle = ((p.rotate + turn) % 360) as Rotation;
        setRotation(angle);
        const base = p.getViewport({ scale: 1, rotation: angle });
        const viewport = p.getViewport({
          scale: Math.min(2 * zoom, 4096 / Math.max(base.width, base.height)),
          rotation: angle,
        });
        c.width = viewport.width;
        c.height = viewport.height;
        task = p.render({ canvas: c, viewport });
        await task.promise;
        requireActive(ticket, signal);
        if (!live) return;
        const notes: { subtype: string; contentsObj?: { str?: string } }[] = await p.getAnnotations(
          { intent: "display" },
        );
        requireActive(ticket, signal);
        if (live) {
          setEmbedded(
            notes.flatMap((note) =>
              note.subtype === "Text" && note.contentsObj?.str
                ? [visibleLabel(note.contentsObj.str)]
                : [],
            ),
          );
          setReady(true);
        }
      })
      .catch((e) => {
        if (live) fail(e);
      });
    return () => {
      live = false;
      task?.cancel();
    };
  }, [fail, page, pdf, signal, ticket, turn, zoom]);
  const marks = annotations.filter((item) => pdfAnchor(item.anchor) && item.anchor.page === page);
  const point = (e: React.PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
  };
  async function exportCopy() {
    setBusy(true);
    notify("");
    try {
      const bytes = await annotatedCopy(new Uint8Array(await blob.arrayBuffer()), annotations);
      requireActive(ticket, signal);
      await callbacks.onExport?.(
        new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
        `${ticket.fileName.replace(/\.pdf$/i, "")}-批注副本.pdf`,
      );
    } catch {
      if (!signal.aborted) notify("副本导出失败，请重新核对下载权限。");
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      <div className="doc-tools">
        <Button
          aria-label="上一页"
          size="icon"
          variant="ghost"
          disabled={page === 1}
          onClick={() => move(page - 1)}
        >
          <ChevronLeft />
        </Button>
        <span className="text-body-sm tabular-nums">
          {page} / {pdf?.numPages ?? "…"}
        </span>
        <Button
          aria-label="下一页"
          size="icon"
          variant="ghost"
          disabled={!pdf || page >= pdf.numPages}
          onClick={() => move(page + 1)}
        >
          <ChevronRight />
        </Button>
        <Button
          aria-label="缩小"
          variant="ghost"
          size="icon"
          disabled={zoom <= 0.5}
          onClick={() => scale(zoom - 0.25)}
        >
          <Minus />
        </Button>
        <span className="text-body-sm tabular-nums">{zoom * 100}%</span>
        <Button
          aria-label="放大"
          variant="ghost"
          size="icon"
          disabled={zoom >= 3}
          onClick={() => scale(zoom + 0.25)}
        >
          <Plus />
        </Button>
        <Button
          aria-label="旋转"
          variant="ghost"
          size="icon"
          onClick={() => rotate((turn + 90) % 360)}
        >
          <RotateCw />
        </Button>
        <Button variant="ghost" onClick={() => move(page)}>
          <Scan />
          整页
        </Button>
        {ticket.canDownload && (
          <Button
            variant="ghost"
            disabled={!annotations.length || !ready || busy}
            onClick={() => void exportCopy()}
          >
            <Download />
            导出批注副本
          </Button>
        )}
      </div>
      {message && <p role="alert">{message}</p>}
      <div className="doc-scroll bg-background p-4">
        {ready && embedded.length > 0 && (
          <section
            className="mx-auto mb-3 max-w-[800px] space-y-2 bg-card p-4 text-body-sm"
            aria-label="PDF 内嵌批注"
          >
            <h3 className="font-semibold">第 {page} 页 · 副本批注</h3>
            {embedded.map((text, i) => (
              <p className="whitespace-pre-wrap" key={i}>
                {text}
              </p>
            ))}
          </section>
        )}
        <div
          className="relative mx-auto touch-none select-none"
          style={{ width: `min(${zoom * 100}%, ${zoom * 800}px)` }}
        >
          <canvas
            key={`${page}-${turn}-${zoom}`}
            data-ready={ready}
            ref={canvas}
            aria-label={`PDF 第 ${page} 页`}
            className="block w-full bg-white shadow-sm"
          />
          {ready && (
            <div
              className="absolute inset-0 cursor-crosshair"
              data-pdf-overlay=""
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                origin.current = point(e);
              }}
              onPointerMove={(e) => {
                if (origin.current) select(region(origin.current, point(e), page, rotation));
              }}
              onPointerCancel={() => {
                origin.current = null;
                move(page);
              }}
              onPointerUp={(e) => {
                if (!origin.current) return;
                const a = region(origin.current, point(e), page, rotation);
                origin.current = null;
                const rect = a.rects[0]!;
                if (rect.w < 0.002 || rect.h < 0.002) {
                  move(page);
                  return;
                }
                select(a);
                callbacks.onSelectionChange(a);
              }}
            >
              {[...marks.map((m) => m.anchor), selection].map((a, i) =>
                a?.kind === "pdf_region" ? (
                  a.rects.map((rect, j) => {
                    const r = rotateRect(rect, a.rotation, rotation);
                    return (
                      <span
                        key={`${i}-${j}`}
                        className="pointer-events-none absolute bg-primary/25 outline-2 outline-primary"
                        style={{
                          left: `${r.x * 100}%`,
                          top: `${r.y * 100}%`,
                          width: `${r.w * 100}%`,
                          height: `${r.h * 100}%`,
                        }}
                      />
                    );
                  })
                ) : a?.kind === "pdf_page" ? (
                  <span
                    key={i}
                    style={{ top: 12 + 32 * i }}
                    className="absolute right-3 rounded bg-primary px-2 py-1 text-caption text-primary-foreground"
                  >
                    页批注 {i + 1}
                  </span>
                ) : null,
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
