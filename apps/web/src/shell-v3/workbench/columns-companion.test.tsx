// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clampCompanionCenter,
  companionNetWidth,
  Divider,
  fitColumns,
  fitCompanionColumns,
  PaneLayout,
  useColumnRightMode,
  useColumns,
} from "./columns";

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
}

describe("companion column widths", () => {
  it("computes the five viewport companion layouts from net width", () => {
    expect(companionNetWidth(1280)).toBe(1212);
    expect(companionNetWidth(1440)).toBe(1372);
    expect(companionNetWidth(1920)).toBe(1852);
    expect(companionNetWidth(2560)).toBe(2492);

    const compact = fitCompanionColumns(1280, true);
    expect(compact).toEqual({ left: 0, center: 420, right: 792, net: 1212 });
    expect(compact.right).toBeGreaterThanOrEqual(720);

    const medium = fitCompanionColumns(1440, true);
    expect(medium).toEqual({ left: 0, center: 460, right: 912, net: 1372 });
    expect(medium.right).toBeGreaterThanOrEqual(800);

    const wide = fitCompanionColumns(1920, false);
    expect(wide).toEqual({ left: 260, center: 520, right: 1072, net: 1852 });
    expect(wide.right).toBeGreaterThanOrEqual(960);

    const ultra = fitCompanionColumns(2560, false);
    expect(ultra).toEqual({ left: 300, center: 600, right: 1592, net: 2492 });
    expect(ultra.left + ultra.center + ultra.right).toBe(ultra.net);
  });

  it("does not reuse the detail or doc column caps in companion mode", () => {
    const fitted = fitColumns({ left: 300, right: 336 }, 1212, true, "companion", {
      leftCollapsed: true,
      viewport: 1280,
    });
    expect(fitted.right).toBe(792);
    expect(fitted.right).toBeGreaterThan(560);
    expect(fitColumns({ left: 300, right: 336 }, 1450, true).right).toBe(336);
  });

  it("clamps the companion center column to the viewport drag range", () => {
    expect(clampCompanionCenter(1280, 300)).toBe(360);
    expect(clampCompanionCenter(1280, 420)).toBe(420);
    expect(clampCompanionCenter(1280, 520)).toBe(490);
    expect(clampCompanionCenter(1440, 300)).toBe(360);
    expect(clampCompanionCenter(1440, 540)).toBe(520);
    const dragged = fitCompanionColumns(1280, true, 490);
    expect(dragged.center).toBe(490);
    expect(dragged.right).toBe(722);
    expect(dragged.right).toBeGreaterThanOrEqual(720);
  });
});

describe("companion left collapse", () => {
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
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  function Probe({ mode }: { mode: "detail" | "companion" }) {
    useColumnRightMode(mode);
    const layout = useColumns();
    useLayoutEffect(() => {}, []);
    return (
      <output data-testid="layout-probe">
        {JSON.stringify({
          leftCollapsed: layout?.leftCollapsed ?? null,
          autoCollapsedForCompanion: layout?.autoCollapsedForCompanion ?? null,
          left: layout?.widths.left ?? null,
          right: layout?.widths.right ?? null,
          rightMode: layout?.rightMode ?? null,
        })}
      </output>
    );
  }

  it("reports the reachable lower bound rather than the maximum on the companion divider", async () => {
    setViewportWidth(1280);
    await renderMode("companion");
    const divider = host.querySelector("hr")!;
    expect(divider.getAttribute("aria-valuemin")).toBe("722");
    expect(divider.getAttribute("aria-valuenow")).toBe("792");
    expect(divider.getAttribute("aria-valuemax")).toBe("852");
  });
  async function renderMode(mode: "detail" | "companion") {
    await act(async () => {
      root.render(
        <PaneLayout>
          <Probe mode={mode} />
          <Divider side="right" />
        </PaneLayout>,
      );
    });
  }

  function readProbe() {
    return JSON.parse(host.querySelector('[data-testid="layout-probe"]')!.textContent ?? "{}") as {
      leftCollapsed: boolean;
      autoCollapsedForCompanion: boolean;
      left: number;
      right: number;
      rightMode: string;
    };
  }

  it("auto-collapses the left column at 1280 and 1440 and restores it after closing", async () => {
    setViewportWidth(1280);
    await renderMode("detail");
    expect(readProbe().leftCollapsed).toBe(false);

    await renderMode("companion");
    expect(readProbe()).toMatchObject({
      leftCollapsed: true,
      autoCollapsedForCompanion: true,
      left: 0,
      right: 792,
      rightMode: "companion",
    });

    await renderMode("detail");
    expect(readProbe()).toMatchObject({
      leftCollapsed: false,
      autoCollapsedForCompanion: false,
      rightMode: "detail",
    });

    setViewportWidth(1440);
    await renderMode("companion");
    expect(readProbe()).toMatchObject({
      leftCollapsed: true,
      autoCollapsedForCompanion: true,
      left: 0,
      right: 912,
    });
    await renderMode("detail");
    expect(readProbe().leftCollapsed).toBe(false);
  });

  it("keeps the left column visible at 1920 unless focus mode is requested", async () => {
    setViewportWidth(1920);
    await renderMode("companion");
    expect(readProbe()).toMatchObject({
      leftCollapsed: false,
      autoCollapsedForCompanion: false,
      left: 260,
      right: 1072,
    });
  });
});
