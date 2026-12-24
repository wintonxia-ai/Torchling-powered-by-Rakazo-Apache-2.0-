import type { PreviewResult } from "@rakazo/contracts";
import type { CadView, SandboxTools } from "@rakazo/contracts/cad-preview";
import { Button } from "@rakazo/ui-web/components/ui/button";
import { useEffect, useRef, useState } from "react";

const VIEWS: { kind: CadView; axis: string; up: string; label: string }[] = [
  { kind: "front", axis: "-Y", up: "+Z", label: "前视" },
  { kind: "back", axis: "+Y", up: "+Z", label: "后视" },
  { kind: "left", axis: "-X", up: "+Z", label: "左视" },
  { kind: "right", axis: "+X", up: "+Z", label: "右视" },
  { kind: "top", axis: "+Z", up: "+Y", label: "俯视" },
  { kind: "bottom", axis: "-Z", up: "-Y", label: "仰视" },
];

const MAX_PNG = 4 * 1024 * 1024;

async function readPart(tools: SandboxTools, kind: CadView, signal: AbortSignal) {
  const part = await tools.part(kind, signal);
  if (part.mime !== "image/png" || part.size < 1 || part.size > MAX_PNG) throw Error("视图无效");
  const data = new Uint8Array(part.size);
  for (let at = 0; at < part.size; ) {
    const n = Math.min(1024 * 1024, part.size - at);
    const chunk = await part.source.read(at, n, signal);
    if (chunk.byteLength !== n) throw Error("视图不完整");
    data.set(new Uint8Array(chunk), at);
    at += n;
  }
  return data;
}

async function reencode(bytes: Uint8Array, signal: AbortSignal): Promise<PreviewResult> {
  signal.throwIfAborted();
  const blob = new Blob([Uint8Array.from(bytes)], { type: "image/png" });
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("无法重编码截图");
    ctx.drawImage(bitmap, 0, 0);
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    canvas.width = canvas.height = 0;
    if (!out || out.size > 8 * 1024 * 1024) throw Error("截图超过上限");
    return {
      kind: "png",
      bytes: await out.arrayBuffer(),
      width: bitmap.width,
      height: bitmap.height,
    };
  } finally {
    bitmap.close();
  }
}

function revokeAll(urls: string[]) {
  for (const url of urls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* blob URLs are best-effort */
    }
  }
  urls.length = 0;
}

type Props = {
  tools: SandboxTools;
  signal: AbortSignal;
  emit: (result: PreviewResult) => void;
};

export function OrthographicViews({ tools, signal, emit }: Props) {
  const [urls, setUrls] = useState<Partial<Record<CadView, string>>>({});
  const [active, setActive] = useState<CadView | null>(null);
  const [raw, setRaw] = useState<Partial<Record<CadView, Uint8Array>>>({});
  const [error, setError] = useState("");
  const urlsRef = useRef<string[]>([]);

  useEffect(() => {
    const release = () => revokeAll(urlsRef.current);
    if (signal.aborted) release();
    signal.addEventListener("abort", release, { once: true });
    return () => {
      signal.removeEventListener("abort", release);
      release();
    };
  }, [signal]);

  async function load(kind: CadView) {
    if (urls[kind] || signal.aborted) {
      setActive(kind);
      return;
    }
    try {
      const bytes = await readPart(tools, kind, signal);
      const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: "image/png" }));
      if (signal.aborted) {
        URL.revokeObjectURL(url);
        return;
      }
      urlsRef.current.push(url);
      setRaw((current) => ({ ...current, [kind]: bytes }));
      setUrls((current) => ({ ...current, [kind]: url }));
      setActive(kind);
    } catch (err) {
      setError(err instanceof Error ? err.message : "视图不可用");
    }
  }

  const current = active ? VIEWS.find((v) => v.kind === active) : undefined;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {VIEWS.map((view) => (
          <Button
            key={view.kind}
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void load(view.kind)}
          >
            {view.label} {view.axis}/{view.up}
          </Button>
        ))}
      </div>
      {current && urls[current.kind] ? (
        <figure className="flex flex-col gap-2">
          <img
            alt={`${current.label} ${current.axis} 向上 ${current.up}`}
            src={urls[current.kind]}
            className="max-w-full bg-muted"
          />
          <figcaption className="text-body-sm text-muted-foreground">
            {current.label}：视线 {current.axis}，屏幕上方向 {current.up}
          </figcaption>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              const bytes = raw[current.kind];
              if (!bytes) return;
              void reencode(bytes, signal)
                .then((png) => emit(png))
                .catch((err: unknown) => setError(err instanceof Error ? err.message : "截图失败"));
            }}
          >
            将此视图加入草稿
          </Button>
        </figure>
      ) : (
        <p className="text-body-sm text-muted-foreground">选择方向后加载该正交视图。</p>
      )}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
