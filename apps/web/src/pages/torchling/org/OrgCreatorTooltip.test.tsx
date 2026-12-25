// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  composerDraftKey,
  readComposerDraft,
  replaceComposerDraft,
} from "../../../lib/composer/composer-draft";
import { OrgCreator } from "../../../shell-v3/workbench/OrgCreator";

it("uses clear Chinese tooltip and hides raw /torchling-org-creator slug while keeping internal draft command", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const openChat = vi.fn();
  const key = composerDraftKey({ botId: "main" });
  try {
    act(() => root.render(<OrgCreator botId="main" openChat={openChat} showCommand />));
    const button = host.querySelector("button")!;
    expect(button.getAttribute("title")).toBe("在工作台一键起草 AI 组织");
    expect(button.getAttribute("title")).not.toContain("torchling-org-creator");
    expect(button.textContent).toBe("用主 Bot 起草 AI 组织");
    expect(button.textContent).not.toContain("torchling-org-creator");

    act(() => button.click());
    expect(readComposerDraft(key)).toBe("/torchling-org-creator\n");
    expect(openChat).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    replaceComposerDraft(key, "", []);
    vi.unstubAllGlobals();
  }
});
