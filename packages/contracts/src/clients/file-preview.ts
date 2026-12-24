/// <reference lib="dom" />
import type { CadAssetId, CadPart, CadPartKind, CadSummary } from "../doc-engine/cad-preview.js";

export type PreviewMeta = { ext: string; mime: string; size: number; label: string };
export type ByteSource = {
  read(offset: number, length: number, signal: AbortSignal): Promise<ArrayBuffer>;
};
export type PreviewResult =
  | { kind: "png"; bytes: ArrayBuffer; width: number; height: number }
  | { kind: "text"; page: number; text: string; truncated: boolean };
export type SandboxTools = {
  readonly summary: CadSummary;
  asset(id: CadAssetId, signal: AbortSignal): Promise<ArrayBuffer>;
  part(
    kind: CadPartKind,
    signal: AbortSignal,
  ): Promise<{
    size: number;
    mime: CadPart["mime"];
    source: ByteSource;
  }>;
};
export type SandboxAdapter = {
  id: "formats" | "model" | "cad2d" | "cad3d" | "bim" | "cadcloud" | "extra";
  mount(
    root: HTMLElement,
    meta: PreviewMeta,
    src: ByteSource,
    signal: AbortSignal,
    emit: (result: PreviewResult) => void,
    tools?: SandboxTools,
  ): Promise<() => void>;
};
