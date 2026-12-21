import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button } from "@rakazo/ui-web";
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import { lazy, useEffect, useRef, useState } from "react";
import { useEventListener } from "../../../lib/use-event-listener";
import { mediaChunks, requireActive, signedMedia } from "../api";
import type { EditorProps } from "../types";

const Office = lazy(() => import("../../rich-preview/OfficePreview"));
const Spreadsheet = lazy(() => import("../../rich-preview/SpreadsheetPreviewPane"));
const Pdf = lazy(() => import("../../rich-preview/PdfPreviewPane"));

function Media({ ticket, callbacks, signal, fail }: EditorProps) {
  const video = /^(mp4|mov|webm|ogg)$/.test(ticket.ext);
  const ref = useRef<HTMLVideoElement>(null);
  const resume = useRef<{ position: number; playing: boolean } | null>(null);
  const [signed, renew] = useState(() => signedMedia(ticket));
  const [failed, show] = useState(false);
  useTimeout(
    () => {
      if (!callbacks.renewMedia || !signed) return;
      const el = ref.current;
      const position = el?.currentTime ?? 0,
        playing = el && !el.paused;
      void callbacks
        .renewMedia()
        .then((t) => {
          requireActive(ticket, signal);
          const next = signedMedia(t);
          if (!next || next.ttl < 10000) throw Error("续签失败");
          resume.current = { position, playing: !!playing };
          renew(next);
        })
        .catch(fail);
    },
    signed ? Math.max(1000, signed.ttl - 15000) : null,
    signed,
  );
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let src: string | undefined;
    let live = true;
    const type = ticket.detectedMime;
    async function attach() {
      if (!el) return;
      if (signed) {
        el.onloadedmetadata = () => {
          if (!live || signal.aborted || !resume.current) return;
          const { position, playing } = resume.current;
          resume.current = null;
          el.currentTime = position;
          if (playing) void el.play().catch(() => show(true));
        };
        el.src = signed.url;
        return;
      }
      // MSE handles fragmented streams. Non-fragmented containers use verified 206 parts in a local blob.
      if (
        typeof MediaSource !== "undefined" &&
        MediaSource.isTypeSupported(type) &&
        /webm|codecs=/i.test(type)
      ) {
        const ms = new MediaSource();
        src = URL.createObjectURL(ms);
        el.src = src;
        await new Promise<void>((resolve, reject) => {
          ms.onsourceopen = () => resolve();
          ms.onsourceclose = () => reject(Error("已断开"));
        });
        const buffer = ms.addSourceBuffer(type);
        await mediaChunks(
          ticket,
          signal,
          (part) =>
            new Promise<void>((resolve, reject) => {
              buffer.onupdateend = () => resolve();
              buffer.onerror = () => reject(Error("媒体片段错误"));
              buffer.appendBuffer(part);
            }),
        );
        if (live && ms.readyState === "open") ms.endOfStream();
      } else {
        const parts: ArrayBuffer[] = [];
        await mediaChunks(ticket, signal, async (chunk) => {
          parts.push(chunk);
        });
        requireActive(ticket, signal);
        if (!live) return;
        src = URL.createObjectURL(new Blob(parts, { type }));
        el.src = src;
      }
    }
    void attach().catch((e) => {
      if (live && !signal.aborted) fail(e);
    });
    return () => {
      live = false;
      el.onloadedmetadata = null;
      el.pause();
      el.removeAttribute("src");
      el.load();
      if (src) URL.revokeObjectURL(src);
    };
  }, [signed, ticket, signal, fail]);
  const Player = video ? "video" : "audio";
  return (
    <>
      <Player
        crossOrigin={signed ? "anonymous" : undefined}
        aria-label="媒体预览"
        controls
        playsInline
        preload="metadata"
        ref={ref}
        className={video ? "min-h-0 w-full flex-1 object-contain" : "m-auto max-w-full"}
        onError={() => {
          if (!signal.aborted) show(true);
        }}
      >
        <track kind="captions" />
      </Player>
      {failed && (
        <p role="alert" className="p-4">
          无法播放此媒体，请重新打开。
        </p>
      )}
    </>
  );
}
export default function Wave4G(props: EditorProps) {
  const { ticket, blob } = props;
  const type = ticket.ext.toLowerCase();
  const [page, go] = useState(1),
    [pages, count] = useState(1),
    [zoom, scale] = useState(1);
  const [src, set] = useState("");
  const image = /^(png|jpe?g|gif|webp)$/.test(type);
  const paged = type === "pdf" || type === "pptx";
  useEffect(() => {
    if (!image) return;
    const href = URL.createObjectURL(blob);
    set(href);
    return () => URL.revokeObjectURL(href);
  }, [blob, image]);
  useEventListener(paged ? window : null, "keydown", (e) => {
    if ((e.target as HTMLElement)?.closest?.("input,textarea")) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      go((n) => Math.min(pages, Math.max(1, n + (e.key === "ArrowRight" ? 1 : -1))));
    }
  });
  if (/^(mp4|mov|webm|ogg|mp3|wav|m4a)$/.test(type)) return <Media {...props} />;
  const view = { blob, page, go, count, zoom };
  const office = /^(docx|pptx|md|txt|json)$/.test(type);
  const sheet = /^(xls|xlsx|csv)$/.test(type);
  return (
    <>
      {(paged || image || office || sheet) && (
        <div className="doc-tools">
          {paged && (
            <>
              <Button
                aria-label="上一页"
                size="icon"
                variant="ghost"
                disabled={page === 1}
                onClick={() => go(page - 1)}
              >
                <ChevronLeft />
              </Button>
              {page} / {pages}
              <Button
                aria-label="下一页"
                size="icon"
                variant="ghost"
                disabled={page === pages}
                onClick={() => go(page + 1)}
              >
                <ChevronRight />
              </Button>
            </>
          )}
          <Button
            aria-label="缩小"
            size="icon"
            variant="ghost"
            disabled={zoom <= 0.5}
            onClick={() => scale(zoom - 0.25)}
          >
            <Minus />
          </Button>
          {zoom * 100}%
          <Button
            aria-label="放大"
            size="icon"
            variant="ghost"
            disabled={zoom >= 3}
            onClick={() => scale(zoom + 0.25)}
          >
            <Plus />
          </Button>
        </div>
      )}
      {type === "pdf" ? (
        <Pdf {...view} />
      ) : sheet ? (
        <Spreadsheet {...view} />
      ) : office ? (
        <Office {...view} type={type} />
      ) : image ? (
        <div className="doc-scroll flex p-5">
          {src && (
            <img
              className="m-auto max-h-full max-w-full object-contain"
              style={{ zoom }}
              src={src}
              alt="图片预览"
            />
          )}
        </div>
      ) : (
        <p className="m-auto p-8">
          此格式暂不支持本机排版。{ticket.canDownload && "请下载原件，使用本机办公软件打开。"}
        </p>
      )}
    </>
  );
}
