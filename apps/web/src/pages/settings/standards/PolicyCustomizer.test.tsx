// @vitest-environment jsdom

import { defaultStandardBody } from "@rakazo/contracts/stage-a";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PolicyCustomizer } from "./PolicyCustomizer";

it("shows the original digest budget and sends the selected overlay with the source", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el),
    publish = vi.fn();
  try {
    await act(async () =>
      root.render(
        <PolicyCustomizer
          busy={false}
          cancel={vi.fn()}
          publish={publish}
          source={{ content: defaultStandardBody, version: "V2" }}
        />,
      ),
    );
    expect(el.textContent).toContain("240 / 300");
    const boxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes).toHaveLength(4);
    await act(async () => boxes[0]!.click());
    await act(async () => el.querySelector("button")!.click());
    expect(publish).toHaveBeenCalledWith(
      expect.stringContaining("商务负责人"),
      expect.objectContaining({ overlays: ["contracts"] }),
    );
  } finally {
    await act(async () => root.unmount());
    el.remove();
  }
});
