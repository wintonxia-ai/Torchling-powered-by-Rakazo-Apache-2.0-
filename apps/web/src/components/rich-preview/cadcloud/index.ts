import type { PreviewResult, SandboxAdapter } from "@rakazo/contracts";
import type { SandboxTools } from "@rakazo/contracts/cad-preview";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { EngineeringPreview } from "./EngineeringPreview";

export const cadcloud: SandboxAdapter = {
  id: "cadcloud",
  async mount(
    root,
    meta,
    src,
    signal,
    emit: (result: PreviewResult) => void,
    tools?: SandboxTools,
  ) {
    signal.throwIfAborted();
    const host = document.createElement("div");
    root.replaceChildren(host);
    const view = createRoot(host);
    const controller = new AbortController();
    function dispose() {
      if (controller.signal.aborted) return;
      controller.abort();
      view.unmount();
      root.replaceChildren();
    }
    signal.addEventListener("abort", dispose, { once: true });
    view.render(
      createElement(EngineeringPreview, {
        meta,
        src,
        tools,
        summary: tools?.summary,
        signal: AbortSignal.any([signal, controller.signal]),
        emit,
      }),
    );
    return dispose;
  },
};

export default cadcloud;
