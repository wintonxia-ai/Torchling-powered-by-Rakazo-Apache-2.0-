// @vitest-environment jsdom

import { defaultStandardBody } from "@rakazo/contracts/stage-a";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PolicyCustomizer } from "./PolicyCustomizer";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => vi.unstubAllGlobals());

it("previews the appended clause with the custom budget before publishing", async () => {
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  const clause = "7. **新规范**：所有周报须附数据来源。";
  try {
    await act(async () =>
      root.render(
        <PolicyCustomizer
          source={{ content: defaultStandardBody, version: "v1.7" }}
          busy={false}
          cancel={vi.fn()}
          publish={vi.fn()}
        />,
      ),
    );
    const body = el.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        body,
        body.value + "\n" + clause,
      );
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(el.querySelector("summary")?.textContent).toContain("/ 560 字 · 预检通过");
    expect(el.querySelector("details")?.textContent).toContain(clause);
    expect(el.querySelector("button")?.disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
    el.remove();
  }
});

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
          source={{
            content: defaultStandardBody,
            version: "V2",
            tuning: { batchThreshold: 20, largeMiB: 50, overlays: [] },
          }}
        />,
      ),
    );
    expect(el.textContent).toContain("240 / 300");
    expect(el.textContent).toContain("批量审批起点 · 5 项");
    const slider = el.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect([slider.min, slider.max, slider.value]).toEqual(["1", "10", "10"]);
    const boxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes).toHaveLength(4);
    await act(async () => boxes[0]!.click());
    await act(async () => el.querySelector("button")!.click());
    expect(publish).toHaveBeenCalledWith(
      expect.stringContaining("商务负责人"),
      expect.objectContaining({ overlays: ["contracts"], batchThreshold: 5, largeMiB: 10 }),
    );
  } finally {
    await act(async () => root.unmount());
    el.remove();
  }
});
