// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TorchlingModal } from "./TorchlingModal";

it("portals a named modal outside a clipped parent and blocks dismissal during submission", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host),
    onClose = vi.fn();
  const render = (busy: boolean) =>
    act(async () =>
      root.render(
        <TorchlingModal
          size="sm"
          title="评分"
          onClose={onClose}
          busy={busy}
          footer={<span>提交</span>}
        >
          说明
        </TorchlingModal>,
      ),
    );
  try {
    await render(true);
    const panel = document.querySelector<HTMLElement>('[data-torchling-modal="sm"]');
    expect(panel?.getAttribute("role")).toBe("dialog");
    expect(panel?.getAttribute("aria-modal")).toBe("true");
    expect(panel?.style.width).toBe("460px");
    expect(host.contains(panel)).toBe(false);
    expect(panel?.querySelector("[data-modal-body]")?.textContent).toBe("说明");
    const close = panel?.querySelector<HTMLButtonElement>("header button");
    expect(close?.disabled).toBe(true);
    await act(async () => close?.click());
    expect(onClose).not.toHaveBeenCalled();
    await render(false);
    await act(async () => close?.click());
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
