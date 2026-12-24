// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { IndustryOptions } from "./IndustryChoice";

it("keeps skip on office while letting an administrator pick the project template", async () => {
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el),
    choose = vi.fn();
  try {
    await act(async () => root.render(<IndustryOptions choose={choose} busy={false} />));
    const buttons = el.querySelectorAll("button");
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => buttons[2]!.click());
    expect(el.textContent).toContain("里程碑");
    await act(async () => buttons[3]!.click());
    expect(choose).toHaveBeenCalledWith("project");
    await act(async () => buttons[4]!.click());
    expect(choose).toHaveBeenLastCalledWith("office");
  } finally {
    await act(async () => root.unmount());
    el.remove();
  }
});
