// @vitest-environment jsdom
import type { VisualCard } from "@rakazo/contracts/visual-studio";
import { visualPreviewPath } from "@rakazo/contracts/visual-studio";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergeVisualStudioCard, VisualStudioCard } from "./VisualStudioCard";

const sessionId = "session_01";
const draftId = "draft-01";

function draftCard(overrides: Partial<VisualCard> = {}): VisualCard {
  return {
    sessionId,
    title: "Studio",
    status: "draft",
    currentRoundNo: 1,
    stateVersion: 1,
    previewUrl: visualPreviewPath(sessionId, draftId),
    elementTags: ["木纹", "金属"],
    ...overrides,
  };
}

function approvedCard(): VisualCard {
  return {
    sessionId,
    title: "Studio",
    status: "approved",
    currentRoundNo: 2,
    stateVersion: 4,
    approvedRoundNo: 2,
    finalEntryId: "11111111-1111-4111-8111-111111111111",
    recipeEntryId: "22222222-2222-4222-8222-222222222222",
  };
}

describe("VisualStudioCard in-place evolution", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("updates the same card in place when the round advances", async () => {
    await act(async () => {
      root.render(<VisualStudioCard visualCard={draftCard()} />);
    });
    expect(host.querySelectorAll('[data-testid="visual-studio-card"]')).toHaveLength(1);
    await act(async () => {
      root.render(
        <VisualStudioCard
          visualCard={draftCard({
            currentRoundNo: 2,
            stateVersion: 2,
            previewUrl: visualPreviewPath(sessionId, "draft-02"),
          })}
        />,
      );
    });
    const cards = host.querySelectorAll('[data-testid="visual-studio-card"]');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.getAttribute("data-round")).toBe("2");
  });

  it("ignores stale packets that would roll the card backward", () => {
    const newer = draftCard({ currentRoundNo: 3, stateVersion: 5 });
    const older = draftCard({ currentRoundNo: 2, stateVersion: 9 });
    expect(mergeVisualStudioCard(newer, older).currentRoundNo).toBe(3);
    const sameRoundNewer = draftCard({ currentRoundNo: 3, stateVersion: 6 });
    expect(mergeVisualStudioCard(newer, sameRoundNewer).stateVersion).toBe(6);
  });

  it("shows the approved microdrive entry and hides process chrome in the more menu", async () => {
    const open = vi.fn();
    const reuse = vi.fn();
    await act(async () => {
      root.render(
        <VisualStudioCard visualCard={approvedCard()} onOpenAsset={open} onReuseStyle={reuse} />,
      );
    });
    expect(host.querySelector('[data-testid="visual-studio-open-final"]')?.textContent).toContain(
      "在微盘查看高清终版",
    );
    expect(host.querySelector('[data-testid="visual-studio-open-pane"]')).toBeNull();
    expect(host.textContent).toContain("更多");
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="visual-studio-open-final"]')?.click();
    });
    expect(open).toHaveBeenCalledWith({ entryId: "11111111-1111-4111-8111-111111111111" });
  });
});
