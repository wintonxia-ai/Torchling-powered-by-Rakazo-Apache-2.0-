// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ConversationRow } from "./ConversationRow";

it("renders an actual contact photo, falls back on failure and accepts a replacement", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const open = vi.fn();
  const row = (image: string) => (
    <ConversationRow
      item={{ kind: "human", id: "peer", name: "苏明", image }}
      active={false}
      open={open}
    />
  );
  try {
    await act(async () => root.render(row("/photo")));
    const photo = host.querySelector("img");
    expect(host.querySelector('[data-slot="badge"]')?.textContent).toBe("同事");
    expect(photo?.getAttribute("src")).toBe("/photo");
    await act(async () => {
      photo!.dispatchEvent(new Event("error"));
    });
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector('[aria-hidden="true"]')?.textContent).toBe("苏");
    await act(async () => root.render(row("/new-photo")));
    expect(host.querySelector("img")?.getAttribute("src")).toBe("/new-photo");
    host.querySelector("button")!.click();
    expect(open).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("renders a public bot with the workbench avatar and a full-name title", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <ConversationRow
          item={{
            kind: "bot",
            id: "bot-public",
            name: "行政物业与园区综合服务专员",
            color: "teal",
            avatarSet: "rakazo",
          }}
          active={false}
          open={() => undefined}
        />,
      ),
    );
    expect(host.querySelector("[data-bot-avatar]")).not.toBeNull();
    expect(
      host.querySelector(".torchling-avatar, .rakazo-organic-avatar, .rakazo-mascot-avatar"),
    ).not.toBeNull();
    expect(host.querySelector('[title="行政物业与园区综合服务专员"]')?.textContent).toBe(
      "行政物业与园区综合服务专员",
    );
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
