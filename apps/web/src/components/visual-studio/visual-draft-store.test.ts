// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import type { VisualDraftScope } from "./visual-draft-store";
import { visualDraftIsolationKey, visualDraftStore } from "./visual-draft-store";

const base: VisualDraftScope = {
  orgId: "org00001",
  spaceId: "space001",
  scopeType: "bot_thread",
  scopeId: "thread01",
  sessionId: "session_01",
  userId: "user0001",
};

afterEach(() => {
  visualDraftStore.destroyAll();
});

describe("VisualDraftStore isolation and actionable drafts", () => {
  it("builds the 6-part isolation key including userId", () => {
    expect(visualDraftIsolationKey(base)).toBe(
      "org00001:space001:bot_thread:thread01:session_01:user0001",
    );
  });

  it("keeps unsent sketches when switching away from the companion pane", () => {
    visualDraftStore.addStroke(base, [
      { x: 0.1, y: 0.1 },
      { x: 0.2, y: 0.2 },
    ]);
    const kept = visualDraftStore.get(base);
    expect(kept.hasUnsentSketches).toBe(true);
    expect(kept.sketchGroups[0]?.strokes).toHaveLength(1);
  });

  it("does not clear brushes when switching to the reference library tab", () => {
    visualDraftStore.addStroke(base, [{ x: 0.3, y: 0.4 }]);
    visualDraftStore.setViewingTab(base, "library");
    const after = visualDraftStore.get(base);
    expect(after.viewingTab).toBe("library");
    expect(after.hasUnsentSketches).toBe(true);
    expect(after.sketchGroups).toHaveLength(1);
  });

  it("clears previous user drafts when the signed-in user changes", () => {
    visualDraftStore.addStroke(base, [{ x: 0.2, y: 0.2 }]);
    const other = { ...base, userId: "user0002" };
    visualDraftStore.bindUser(other.userId);
    expect(visualDraftStore.get(base).hasUnsentSketches).toBe(false);
    expect(visualDraftStore.get(other).hasUnsentSketches).toBe(false);
  });

  it("destroys the draft after revoke", () => {
    visualDraftStore.addStroke(base, [{ x: 0.5, y: 0.5 }]);
    visualDraftStore.destroy(base);
    expect(visualDraftStore.get(base).hasActionableChanges).toBe(false);
    expect(visualDraftStore.get(base).sketchGroups).toHaveLength(0);
  });

  it("treats browsing as non-actionable and want/avoid or sketches as actionable", () => {
    expect(visualDraftStore.get(base).hasActionableChanges).toBe(false);
    visualDraftStore.setViewingTab(base, "library");
    visualDraftStore.setSelectedRound(base, 1);
    expect(visualDraftStore.get(base).hasActionableChanges).toBe(false);
    visualDraftStore.setElementDecision(base, "ref00001:el_01", "want", "木纹");
    const next = visualDraftStore.get(base);
    expect(next.hasActionableChanges).toBe(true);
    expect(next.summaryChips.some((chip) => chip.kind === "want")).toBe(true);
  });
});
