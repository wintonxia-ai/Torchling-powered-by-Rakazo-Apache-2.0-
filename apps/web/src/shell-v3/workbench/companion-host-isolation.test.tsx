// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CanvasHandoffBlock } from "@rakazo/contracts";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announce } from "../../stage-a/live/transport";
import { PaneLayout } from "./columns";
import {
  CompanionHostProvider,
  createCompanionHostStore,
  subscribeCompanionRevoked,
} from "./companion-host-adapter";
import {
  ALLOWED_COMPANION_SLOTS,
  registerCompanionRenderer,
  resetCompanionRegistry,
} from "./companion-registry";
import {
  createWorkbenchDocPaneStore,
  useWorkbenchDocPane,
  WorkbenchDocPaneProvider,
  WorkbenchRightPaneHost,
} from "./doc-pane-context";

const here = path.dirname(fileURLToPath(import.meta.url));

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
}

const companionInput = {
  skillSlotId: "visual-studio",
  sessionId: "sess_visual_01",
  scopeType: "bot_thread" as const,
  scopeId: "thread-main",
  spaceId: "space-personal",
  orgId: "org-1",
};

const canvasHandoff = {
  kind: "canvas_handoff",
  resourceId: "res-canvas-1",
  resourceType: "canvas_document",
  title: "协同编辑画布",
  summary: "点击可在右侧分屏继续编辑",
  rev: 2,
  bindingId: "33333333-3333-4333-8333-333333333333",
  canvasOrigin: "https://canvas.example.com",
} as CanvasHandoffBlock;

describe("companion host isolation", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    setViewportWidth(1440);
    resetCompanionRegistry();
    registerCompanionRenderer("visual-studio", async () => ({
      default: ({ sessionId, surface }) => (
        <div data-testid="companion-renderer" data-surface={surface}>
          {sessionId}
        </div>
      ),
    }));
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.body.replaceChildren();
    resetCompanionRegistry();
    vi.unstubAllGlobals();
  });

  it("keeps kind companion physically separate from NexusOne canvas state", () => {
    setViewportWidth(1440);
    const store = createWorkbenchDocPaneStore({ getViewportWidth: () => 1440 });
    expect(store.openCompanion(companionInput)).toBe(true);
    const companion = store.getSnapshot();
    expect(companion?.kind).toBe("companion");
    expect(companion).not.toHaveProperty("handoff");
    expect(companion).not.toHaveProperty("exchangeCode");
    expect(companion).not.toHaveProperty("canvasUrl");
    expect(JSON.stringify(companion)).not.toContain("canvas_handoff");
    expect(JSON.stringify(companion)).not.toContain("exchange_code");

    expect(store.openCanvas(canvasHandoff)).toBe(true);
    const canvas = store.getSnapshot();
    expect(canvas?.kind).toBe("canvas");
    expect(canvas).not.toHaveProperty("skillSlotId");
    expect(canvas).not.toHaveProperty("sessionId");
  });

  it("rejects illegal companion slots, dynamic URLs and iframe payloads", () => {
    const store = createWorkbenchDocPaneStore({ getViewportWidth: () => 1440 });
    expect(ALLOWED_COMPANION_SLOTS.has("visual-studio")).toBe(true);
    expect(
      store.openCompanion({
        ...companionInput,
        skillSlotId: "https://evil.example/companion",
      }),
    ).toBe(false);
    expect(store.openCompanion({ ...companionInput, skillSlotId: "nexus-one" })).toBe(false);
    expect(
      store.openCompanion({
        ...companionInput,
        iframe: "\x3ciframe src='https://evil.example'></iframe>",
      } as typeof companionInput),
    ).toBe(false);
    expect(
      store.openCompanion({
        ...companionInput,
        exchangeCode: "abc",
      } as typeof companionInput),
    ).toBe(false);
    expect(store.getSnapshot()).toBeNull();
    expect(() =>
      registerCompanionRenderer("nexus-one" as "visual-studio", async () => ({
        default: () => null,
      })),
    ).toThrow(/not allowed/);
    expect(() =>
      registerCompanionRenderer("visual-studio", "https://evil.example/pane.js" as never),
    ).toThrow(/local loader/);
  });

  it("opens a fullscreen modal below 1280px instead of refusing companion", async () => {
    setViewportWidth(390);
    let opened: boolean | undefined;
    function Probe() {
      const pane = useWorkbenchDocPane();
      useEffect(() => {
        opened = pane?.openCompanion(companionInput);
      }, [pane]);
      return null;
    }
    await act(async () => {
      root.render(
        <PaneLayout>
          <WorkbenchDocPaneProvider enabled>
            <Probe />
            <WorkbenchRightPaneHost>
              <aside data-testid="details-placeholder">助手详情</aside>
            </WorkbenchRightPaneHost>
          </WorkbenchDocPaneProvider>
        </PaneLayout>,
      );
    });
    expect(opened).toBe(true);
    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="workbench-companion-modal"]')).toBeTruthy();
    });
    expect(host.querySelector('[data-testid="workbench-split-companion-pane"]')).toBeNull();
    expect(
      document.querySelector('[data-testid="companion-renderer"]')?.getAttribute("data-surface"),
    ).toBe("modal");
  });

  it("runs revokeOrClose when conversation access is revoked", async () => {
    setViewportWidth(1440);
    const store = createCompanionHostStore();
    const revoked = vi.fn();
    const unsubscribe = subscribeCompanionRevoked((event) => {
      store.revokeOrClose(event);
      revoked(event);
    });
    function Probe() {
      const pane = useWorkbenchDocPane();
      useEffect(() => {
        pane?.openCompanion(companionInput);
      }, [pane]);
      return null;
    }
    await act(async () => {
      root.render(
        <CompanionHostProvider store={store}>
          <PaneLayout>
            <WorkbenchDocPaneProvider enabled>
              <Probe />
              <WorkbenchRightPaneHost>
                <aside data-testid="details-placeholder">助手详情</aside>
              </WorkbenchRightPaneHost>
            </WorkbenchDocPaneProvider>
          </PaneLayout>
        </CompanionHostProvider>,
      );
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="workbench-split-companion-pane"]')).toBeTruthy();
    });
    store.setDraftContext({
      skillSlotId: "visual-studio",
      sessionId: "sess_visual_01",
      baseRoundNo: 1,
      targetRoundNo: 1,
      hasActionableChanges: true,
      hasUnsentSketches: true,
      summaryChips: [],
      payload: {},
    });
    await act(async () => {
      announce("revoked", "conversation");
    });
    expect(revoked).toHaveBeenCalledWith({
      skillSlotId: "visual-studio",
      sessionId: "sess_visual_01",
      reason: "revoked",
    });
    expect(store.getSnapshot().lastRevoke?.reason).toBe("revoked");
    expect(store.getSnapshot().draftContext).toBeNull();
    expect(host.querySelector('[data-testid="workbench-split-companion-pane"]')).toBeNull();
    unsubscribe();
  });

  it("does not statically import the VS-2 visual companion pane", () => {
    const registry = readFileSync(path.join(here, "companion-registry.ts"), "utf8");
    const hostSource = readFileSync(path.join(here, "doc-pane-context.tsx"), "utf8");
    expect(registry).not.toContain("VisualCompanionPane");
    expect(hostSource).not.toContain("VisualCompanionPane");
    expect(registry).not.toMatch(/\x3ciframe/i);
    expect(hostSource).not.toMatch(/dangerouslySetInnerHTML/);
  });
});
