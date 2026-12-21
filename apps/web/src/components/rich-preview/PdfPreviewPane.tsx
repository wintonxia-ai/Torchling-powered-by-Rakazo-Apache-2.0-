import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useEffect, useRef, useState } from "react";
import type { PageProps } from "./RichFilePreviewModal";

GlobalWorkerOptions.workerSrc = worker;
export default function PdfPreviewPane({ blob, page, count, zoom }: PageProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pdf, set] = useState<PDFDocumentProxy>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    let task: ReturnType<typeof getDocument> | undefined;
    let alive = true;
    async function render() {
      const data = new Uint8Array(await blob.arrayBuffer());
      if (!alive) return;
      task = getDocument({ data, isEvalSupported: false, useWorkerFetch: false, enableXfa: false });
      const doc = await task.promise;
      if (alive) {
        count(doc.numPages);
        set(doc);
      }
    }
    void render().catch(() => {
      if (alive) fail(true);
    });
    return () => {
      alive = false;
      void task?.destroy();
    };
  }, [blob, count]);
  useEffect(() => {
    if (!pdf) return;
    let alive = true;
    let task: RenderTask | undefined;
    void pdf
      .getPage(page)
      .then(async (p) => {
        const c = canvas.current;
        if (!alive || !c) return;
        const base = p.getViewport({ scale: 1 });
        const width = Math.min(900, (c.parentElement?.clientWidth ?? 800) - 48) * zoom;
        const factor = Math.min(2, 4096 / Math.max(width, (width * base.height) / base.width));
        const viewport = p.getViewport({ scale: (width / base.width) * factor });
        c.width = viewport.width;
        c.height = viewport.height;
        c.style.width = width + "px";
        task = p.render({ canvas: c, viewport });
        await task.promise;
        if (alive) c.dataset.ready = String(page);
      })
      .catch(() => {
        if (alive) fail(true);
      });
    return () => {
      alive = false;
      task?.cancel();
    };
  }, [page, pdf, zoom]);
  return (
    <div className="h-full overflow-auto p-5">
      {failed ? (
        <p role="alert">无法解析此 PDF，请下载原件。</p>
      ) : (
        <canvas
          key={page}
          className="mx-auto block max-w-none bg-white shadow-lg"
          aria-label={"PDF 第 " + page + " 页"}
          ref={canvas}
        />
      )}
    </div>
  );
}
