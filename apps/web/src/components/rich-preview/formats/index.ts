import type { SandboxAdapter } from "@rakazo/contracts";
import { csvView } from "./csv";
import { drawioView } from "./drawio";
import { heicView, tiffView } from "./image";
import { ofdView } from "./ofd";
import { svgView } from "./svg";
import { xmindView } from "./xmind";
import { ensure } from "./xml";
import { openZip, readRange } from "./zip-reader";
import { zipView } from "./zip-view";

export const formats: SandboxAdapter = {
  id: "formats",
  async mount(root, meta, src, signal, emit) {
    signal.throwIfAborted();
    const controller = new AbortController();
    const active = AbortSignal.any([signal, controller.signal]);
    const container = document.createElement("div");
    root.replaceChildren(container);
    function dispose() {
      controller.abort();
      container.replaceChildren();
      container.remove();
      signal.removeEventListener("abort", dispose);
    }
    signal.addEventListener("abort", dispose, { once: true });
    try {
      const { size } = meta,
        ext = meta.ext.toLowerCase();
      ensure(Number.isSafeInteger(size) && size > 0);
      const zip = () => openZip(src, size, active);
      const load = (limit: number) => {
        ensure(size <= limit * 1024 * 1024, "文件超过预览大小上限");
        return readRange(src, 0, size, active);
      };
      switch (ext) {
        case "zip":
          await zipView(container, zip(), active);
          break;
        case "ofd":
          await ofdView(container, zip(), active, emit);
          break;
        case "xmind":
          await xmindView(container, zip(), active);
          break;
        case "csv":
          await csvView(container, src, size, active);
          break;
        case "svg":
          await svgView(container, await load(8), active);
          break;
        case "drawio":
          await drawioView(container, await load(8), active);
          break;
        case "tif":
        case "tiff":
          await tiffView(container, await load(64), active);
          break;
        case "heic":
        case "heif":
          await heicView(container, await load(64), active);
          break;
        default:
          throw Error("暂不支持此文件格式");
      }
      active.throwIfAborted();
      return dispose;
    } catch (error) {
      dispose();
      throw error;
    }
  },
};
