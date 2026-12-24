/// <reference lib="dom" />
export type PreviewMeta = { ext: string; mime: string; size: number; label: string };
export type ByteSource = {
  read(offset: number, length: number, signal: AbortSignal): Promise<ArrayBuffer>;
};
export type PreviewResult =
  | { kind: "png"; bytes: ArrayBuffer; width: number; height: number }
  | { kind: "text"; page: number; text: string; truncated: boolean };
export type SandboxAdapter = {
  id: "formats" | "model";
  mount(
    root: HTMLElement,
    meta: PreviewMeta,
    src: ByteSource,
    signal: AbortSignal,
    emit: (result: PreviewResult) => void,
  ): Promise<() => void>;
};
