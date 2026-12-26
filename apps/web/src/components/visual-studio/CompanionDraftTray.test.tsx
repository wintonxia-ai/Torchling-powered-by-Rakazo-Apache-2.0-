// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CompanionDraftTray,
  companionAllowsEmptySubmit,
  companionReviewFirst,
} from "./CompanionDraftTray";
import type { VisualDraftScope } from "./visual-draft-store";
import { visualDraftStore } from "./visual-draft-store";

const scope: VisualDraftScope = {
  orgId: "org00001",
  spaceId: "space001",
  scopeType: "managed_group",
  scopeId: "group001",
  sessionId: "session_01",
  userId: "user0001",
};

describe("CompanionDraftTray VETO-10/12", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    visualDraftStore.destroyAll();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.body.replaceChildren();
    visualDraftStore.destroyAll();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("stays strictly 0px while browsing with no actionable changes", async () => {
    await act(async () => {
      root.render(<CompanionDraftTray scope={scope} viewportHeight={720} />);
    });
    const tray = host.querySelector<HTMLElement>('[data-testid="companion-draft-tray"]');
    expect(tray).toBeTruthy();
    expect(tray?.dataset.empty).toBe("true");
    expect(tray?.style.height).toBe("0px");
    expect(companionReviewFirst(false)).toBe(false);
    expect(companionAllowsEmptySubmit(false)).toBe(false);
  });

  it("caps height at 40px for 760px viewports and 76px at 900px", async () => {
    visualDraftStore.addStroke(scope, [{ x: 0.1, y: 0.1 }]);
    await act(async () => {
      root.render(<CompanionDraftTray scope={scope} viewportHeight={720} />);
    });
    expect(host.querySelector('[data-testid="companion-draft-tray"]')?.className).toContain(
      "max-h-[40px]",
    );
    await act(async () => {
      root.render(<CompanionDraftTray scope={scope} viewportHeight={900} />);
    });
    expect(host.querySelector('[data-testid="companion-draft-tray"]')?.className).toContain(
      "max-h-[76px]",
    );
    expect(companionReviewFirst(true)).toBe(true);
    expect(companionAllowsEmptySubmit(true)).toBe(true);
  });

  it("stashes drafts when a group message only mentions humans", async () => {
    visualDraftStore.addStroke(scope, [{ x: 0.2, y: 0.2 }]);
    await act(async () => {
      root.render(<CompanionDraftTray scope={scope} viewportHeight={900} humanMentionOnly />);
    });
    expect(host.textContent).toContain("仅群内沟通，画板草稿已暂存");
    expect(companionAllowsEmptySubmit(true, true)).toBe(false);
    expect(visualDraftStore.get(scope).hasUnsentSketches).toBe(true);
  });

  it("highlights the matching sketch group on chip hover", async () => {
    visualDraftStore.addStroke(scope, [{ x: 0.2, y: 0.3 }]);
    const groupId = visualDraftStore.get(scope).sketchGroups[0]!.id;
    await act(async () => {
      root.render(<CompanionDraftTray scope={scope} viewportHeight={900} />);
    });
    const chip = host.querySelector(`[data-testid="companion-chip-sketch-${groupId}"]`);
    expect(chip).toBeTruthy();
    await act(async () => {
      chip?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(visualDraftStore.get(scope).hoverGroupId).toBe(groupId);
    await act(async () => {
      chip?.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    });
    expect(visualDraftStore.get(scope).hoverGroupId).toBeNull();
  });
});
