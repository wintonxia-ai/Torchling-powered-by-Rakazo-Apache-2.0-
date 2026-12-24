import type { ByteSource, PreviewMeta, PreviewResult } from "@rakazo/contracts";
import type {
  CadBom,
  CadDiagnosticCode,
  CadSummary,
  SandboxTools,
} from "@rakazo/contracts/cad-preview";
import { Button } from "@rakazo/ui-web/components/ui/button";
import { useEffect, useRef, useState } from "react";
import { Notice } from "../../Notice";
import { model } from "../model";
import { BomPanel, parseBom } from "./BomPanel";
import { OrthographicViews } from "./OrthographicViews";

const BANNER: CadDiagnosticCode[] = [
  "tianzheng",
  "aec",
  "proxy_object",
  "high_version",
  "unverified",
];

const MAX_GLB = 32 * 1024 * 1024;

async function readJson(tools: SandboxTools, signal: AbortSignal) {
  const part = await tools.part("bom", signal);
  if (part.mime !== "application/json" || part.size > 2 * 1024 * 1024) throw Error("BOM 无效");
  const data = new Uint8Array(part.size);
  for (let at = 0; at < part.size; ) {
    const n = Math.min(1024 * 1024, part.size - at);
    const chunk = await part.source.read(at, n, signal);
    if (chunk.byteLength !== n) throw Error("BOM 不完整");
    data.set(new Uint8Array(chunk), at);
    at += n;
  }
  return parseBom(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)));
}

type Props = {
  meta: PreviewMeta;
  src: ByteSource;
  tools?: SandboxTools;
  summary?: CadSummary;
  signal: AbortSignal;
  emit: (result: PreviewResult) => void;
};

export function EngineeringPreview({ meta, src, tools, summary, signal, emit }: Props) {
  const [mode, setMode] = useState<"views" | "model">("views");
  const [bom, setBom] = useState<CadBom | null>(null);
  const [error, setError] = useState("");
  const hostRef = useRef<HTMLDivElement | null>(null);
  const warnings: readonly CadDiagnosticCode[] = summary?.warnings ?? tools?.summary.warnings ?? [];
  const showBanner = warnings.some((code) => BANNER.includes(code));
  const glb = summary?.parts.find((part) => part.kind === "glb");

  async function openBom() {
    if (!tools || bom) return;
    try {
      setBom(await readJson(tools, signal));
    } catch (err) {
      setError(err instanceof Error ? err.message : "BOM 不可用");
    }
  }

  useEffect(() => {
    if (mode !== "model" || !tools) return;
    const host = hostRef.current;
    if (!host) return;
    const controller = new AbortController();
    const active = AbortSignal.any([signal, controller.signal]);
    let dispose: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        if (
          !glb ||
          meta.ext !== "glb" ||
          meta.mime !== "model/gltf-binary" ||
          glb.mime !== meta.mime ||
          glb.size !== meta.size ||
          !Number.isSafeInteger(meta.size) ||
          meta.size < 1 ||
          meta.size > MAX_GLB
        ) {
          throw Error("三维模型无效");
        }
        if (cancelled || active.aborted || hostRef.current !== host) return;
        const stop = await model.mount(host, meta, src, active, emit);
        if (cancelled || active.aborted) {
          stop();
          return;
        }
        dispose = stop;
      } catch (err) {
        if (!cancelled && !active.aborted) {
          setError(err instanceof Error ? err.message : "三维模型不可用");
        }
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      dispose?.();
    };
  }, [mode, tools, signal, emit, meta, src, glb]);

  if (!tools) {
    return (
      <p role="status" className="text-body text-foreground">
        云端工程成果不可用。
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-3 bg-background p-2 text-foreground">
      {showBanner ? <Notice tone="warning">部分图元可能缺失，请对照原图</Notice> : null}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant={mode === "views" ? "default" : "secondary"}
          onClick={() => setMode("views")}
        >
          六视图
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode === "model" ? "default" : "secondary"}
          onClick={() => setMode("model")}
        >
          三维模型
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => void openBom()}>
          物料清单
        </Button>
      </div>
      {mode === "views" ? <OrthographicViews tools={tools} signal={signal} emit={emit} /> : null}
      {mode === "model" ? <div className="cad-model" ref={hostRef} /> : null}
      {bom ? <BomPanel bom={bom} emit={emit} /> : null}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
