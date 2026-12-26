// @vitest-environment jsdom
import type { CompanionHostAdapter } from "@rakazo/contracts/companion-bridge";
import type { VisualReferenceItem, VisualSession } from "@rakazo/contracts/visual-studio";
import { visualPreviewPath, visualReferencePreviewPath } from "@rakazo/contracts/visual-studio";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VisualCompanionPane } from "./VisualCompanionPane";
import type { VisualDraftScope } from "./visual-draft-store";
import { visualDraftStore } from "./visual-draft-store";

const dictationMock = vi.hoisted(() => ({
  listen: vi.fn(async () => undefined),
  submitHold: vi.fn(),
  stop: vi.fn(),
  subscribe: vi.fn(() => () => undefined),
}));

vi.mock("../../lib/calls/dictation", () => ({
  dictation: dictationMock,
  enterpriseDictation: () => true,
}));

const scope: VisualDraftScope = {
  orgId: "org00001",
  spaceId: "space001",
  scopeType: "bot_thread",
  scopeId: "thread01",
  userId: "user0001",
  sessionId: "session_01",
};

const previewUrl = visualPreviewPath("session_01", "draft-01");

function session(overrides: Partial<VisualSession> = {}): VisualSession {
  return {
    sessionId: "session_01",
    title: "Studio",
    status: "draft",
    currentRoundNo: 1,
    stateVersion: 1,
    previewUrl,
    scope: { scopeType: "bot_thread", threadId: "thread01", botId: "bot00001" },
    cardMessageId: "message1",
    permissions: { canCreate: true, canView: true, canIterate: true, canApprove: true },
    versions: [
      {
        roundNo: 1,
        draftId: "draft-01",
        previewUrl,
        updatedBy: "Alex",
        updatedAt: "2026-12-25T00:00:00Z",
      },
    ],
    references: [],
    busy: false,
    ...overrides,
  };
}

function sessionAt(roundNo: number, overrides: Partial<VisualSession> = {}): VisualSession {
  const versions = Array.from({ length: roundNo }, (_, index) => {
    const draftId = `draft-0${index + 1}`;
    return {
      roundNo: index + 1,
      draftId,
      previewUrl: visualPreviewPath("session_01", draftId),
      updatedBy: "Alex",
      updatedAt: "2026-12-25T00:00:00Z",
    };
  });
  return session({
    currentRoundNo: roundNo,
    stateVersion: roundNo,
    previewUrl: visualPreviewPath("session_01", `draft-0${roundNo}`),
    versions,
    ...overrides,
  });
}

function approvedSession(): VisualSession {
  return session({
    status: "approved",
    currentRoundNo: 1,
    stateVersion: 2,
    previewUrl: undefined,
    approvedRoundNo: 1,
    finalEntryId: "11111111-1111-4111-8111-111111111111",
    recipeEntryId: "22222222-2222-4222-8222-222222222222",
    versions: [],
    references: [],
  });
}

function mockCanvasContext() {
  const clearRect = vi.fn();
  const ctx = {
    clearRect,
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 1,
    lineCap: "round",
    lineJoin: "round",
    globalAlpha: 1,
    font: "",
    textAlign: "center",
    textBaseline: "middle",
  };
  HTMLCanvasElement.prototype.getContext = vi.fn(
    () => ctx,
  ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  return clearRect;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("VisualCompanionPane host safety", () => {
  let hostEl: HTMLDivElement;
  let root: Root;
  let fetchImpl: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    hostEl = document.body.appendChild(document.createElement("div"));
    root = createRoot(hostEl);
    visualDraftStore.destroyAll();
    dictationMock.listen.mockClear();
    dictationMock.submitHold.mockClear();
    dictationMock.stop.mockClear();
    fetchImpl = vi.fn();
    vi.stubGlobal(
      "fetch",
      fetchImpl.mockResolvedValue({
        ok: true,
        json: async () => session(),
      }),
    );
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => null,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    hostEl.remove();
    document.body.replaceChildren();
    visualDraftStore.destroyAll();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function renderPane(extra: Partial<Parameters<typeof VisualCompanionPane>[0]> = {}) {
    await act(async () => {
      root.render(
        <VisualCompanionPane
          scope={scope}
          initialSession={session()}
          viewportWidth={1280}
          fetchImpl={fetchImpl as unknown as typeof fetch}
          {...extra}
        />,
      );
    });
  }

  async function flush() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it("renders a native pane with zero iframes and no second chat or speech box", async () => {
    await renderPane();
    expect(hostEl.querySelector("iframe")).toBeNull();
    expect(hostEl.querySelector("[data-testid='composer']")).toBeNull();
    expect(hostEl.querySelector("textarea")).toBeNull();
    expect(hostEl.querySelector("[data-independent-stt]")).toBeNull();
    expect(hostEl.querySelector("[aria-label='独立听写']")).toBeNull();
  });

  it("uses Space for pan and does not create a sketch group", async () => {
    await renderPane();
    const before = visualDraftStore.get(scope).sketchGroups.length;
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true }),
      );
    });
    const canvas = hostEl.querySelector<HTMLCanvasElement>('[data-testid="visual-canvas"]');
    await act(async () => {
      canvas?.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10 }),
      );
      canvas?.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: 30, clientY: 20 }),
      );
      canvas?.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, clientX: 30, clientY: 20 }),
      );
    });
    expect(visualDraftStore.get(scope).sketchGroups.length).toBe(before);
    expect(visualDraftStore.get(scope).hasUnsentSketches).toBe(false);
  });

  it("opens the three-state approve dialog and honors every branch", async () => {
    visualDraftStore.addStroke(scope, [{ x: 0.2, y: 0.2 }]);
    const focus = vi.fn();
    await renderPane({ composerText: "", onFocusComposer: focus });
    await act(async () => {
      hostEl.querySelector<HTMLButtonElement>('[data-testid="visual-approve-button"]')?.click();
    });
    expect(document.querySelector('[data-testid="visual-approve-dialog"]')).toBeTruthy();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="visual-approve-keep"]')?.click();
    });
    expect(visualDraftStore.get(scope).hasUnsentSketches).toBe(true);

    await act(async () => {
      hostEl.querySelector<HTMLButtonElement>('[data-testid="visual-approve-button"]')?.click();
    });
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>('[data-testid="visual-approve-send-first"]')
        ?.click();
    });
    expect(focus).toHaveBeenCalled();

    fetchImpl.mockResolvedValueOnce({
      ok: true,
      json: async () => approvedSession(),
    });
    const host: CompanionHostAdapter = {
      setDraftContext: vi.fn(),
      setReviewFirst: vi.fn(),
      invalidateCard: vi.fn(),
      openAsset: vi.fn(),
    };
    await renderPane({ host });
    visualDraftStore.addStroke(scope, [{ x: 0.4, y: 0.4 }]);
    await act(async () => {
      hostEl.querySelector<HTMLButtonElement>('[data-testid="visual-approve-button"]')?.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="visual-approve-ignore"]')?.click();
    });
    await flush();
    const approveCall = fetchImpl.mock.calls.find((call) => String(call[0]).includes("/approve"));
    expect(approveCall).toBeTruthy();
    const body = JSON.parse(String(approveCall?.[1]?.body ?? "{}")) as Record<string, unknown>;
    expect(body.ignoredUnsent).toBe(true);
    expect(body.sketchGroups).toBeUndefined();
  });

  it("ignores a forged approval that lacks a real microdrive asset id", async () => {
    const bridge = {
      version: "1.0" as const,
      setDraftContext: vi.fn(),
      applyTurnPatch: vi.fn(),
      commitApproval: vi.fn(),
      revokeOrClose: vi.fn(),
    };
    fetchImpl.mockResolvedValue({
      ok: true,
      json: async () =>
        session({
          status: "approved",
          previewUrl: undefined,
          approvedRoundNo: 1,
          versions: [],
        }),
    });
    await renderPane({ bridge });
    await act(async () => {
      hostEl.querySelector<HTMLButtonElement>('[data-testid="visual-approve-button"]')?.click();
    });
    await flush();
    expect(bridge.commitApproval).not.toHaveBeenCalled();
  });

  it("hides freehand tools at 390px and keeps the return-to-chat bar", async () => {
    visualDraftStore.setElementDecision(scope, "ref00001:el_01", "want", "木纹");
    await renderPane({ viewportWidth: 390 });
    expect(hostEl.querySelector('[data-testid="visual-freehand-toolbar"]')).toBeNull();
    expect(hostEl.querySelector('[data-testid="visual-mobile-brush-hint"]')).toBeTruthy();
    expect(hostEl.querySelector('[data-testid="visual-mobile-return"]')?.textContent).toContain(
      "已选 1 项，返回对话说要求",
    );
  });

  it("does not steal Space, 1, or n while an editable field is focused", async () => {
    await renderPane();
    const input = document.body.appendChild(document.createElement("input"));
    const field = document.body.appendChild(document.createElement("textarea"));
    input.focus();
    const before = visualDraftStore.get(scope);
    for (const target of [input, field]) {
      target.focus();
      for (const init of [
        { code: "Space", key: " " },
        { code: "Digit1", key: "1" },
        { code: "KeyN", key: "n" },
      ]) {
        const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
        await act(async () => {
          target.dispatchEvent(event);
        });
        expect(event.defaultPrevented).toBe(false);
      }
    }
    expect(visualDraftStore.get(scope).sketchGroups).toEqual(before.sketchGroups);
    expect(visualDraftStore.get(scope).activeGroupId).toBe(before.activeGroupId);
  });

  it("approves a history round with an explicit targetRoundNo", async () => {
    fetchImpl.mockResolvedValue({
      ok: true,
      json: async () =>
        session({
          status: "approved",
          currentRoundNo: 2,
          stateVersion: 3,
          previewUrl: undefined,
          approvedRoundNo: 1,
          finalEntryId: "11111111-1111-4111-8111-111111111111",
          recipeEntryId: "22222222-2222-4222-8222-222222222222",
          versions: [],
          references: [],
        }),
    });
    await renderPane({ initialSession: sessionAt(2) });
    await act(async () => {
      hostEl.querySelector<HTMLButtonElement>('[data-testid="visual-version-1"]')?.click();
    });
    await act(async () => {
      hostEl
        .querySelector<HTMLButtonElement>('[data-testid="visual-approve-from-version"]')
        ?.click();
    });
    await flush();
    const historyCall = fetchImpl.mock.calls.find((call) => String(call[0]).includes("/approve"));
    expect(historyCall).toBeTruthy();
    expect(JSON.parse(String(historyCall?.[1]?.body ?? "{}"))).toMatchObject({
      baseRoundNo: 2,
      targetRoundNo: 1,
    });

    fetchImpl.mockClear();
    fetchImpl.mockResolvedValue({
      ok: true,
      json: async () =>
        session({
          status: "approved",
          currentRoundNo: 2,
          stateVersion: 4,
          previewUrl: undefined,
          approvedRoundNo: 2,
          finalEntryId: "11111111-1111-4111-8111-111111111111",
          recipeEntryId: "22222222-2222-4222-8222-222222222222",
          versions: [],
          references: [],
        }),
    });
    visualDraftStore.addStroke(scope, [{ x: 0.3, y: 0.3 }]);
    await renderPane({ initialSession: sessionAt(2) });
    await act(async () => {
      hostEl.querySelector<HTMLButtonElement>('[data-testid="visual-version-1"]')?.click();
    });
    await act(async () => {
      hostEl
        .querySelector<HTMLButtonElement>('[data-testid="visual-approve-from-version"]')
        ?.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="visual-approve-keep"]')?.click();
    });
    await act(async () => {
      hostEl.querySelector<HTMLButtonElement>('[data-testid="visual-approve-button"]')?.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="visual-approve-ignore"]')?.click();
    });
    await flush();
    const currentCall = fetchImpl.mock.calls.find((call) => String(call[0]).includes("/approve"));
    expect(JSON.parse(String(currentCall?.[1]?.body ?? "{}"))).toMatchObject({
      baseRoundNo: 2,
      targetRoundNo: 2,
    });
  });

  it("reloads the session after a 409 before the next iterate", async () => {
    let iterateCalls = 0;
    fetchImpl.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/iterate")) {
        iterateCalls += 1;
        if (iterateCalls === 1) {
          return {
            ok: false,
            status: 409,
            json: async () => ({ currentRoundNo: 2, error: "stale" }),
          };
        }
        return { ok: true, json: async () => sessionAt(3) };
      }
      if (url.includes("/sessions/session_01")) {
        return { ok: true, json: async () => sessionAt(2) };
      }
      return { ok: true, json: async () => session() };
    });
    await renderPane({ initialSession: sessionAt(1) });
    await act(async () => {
      Array.from(hostEl.querySelectorAll("button"))
        .find((button) => button.textContent === "发给助手改一版")
        ?.click();
    });
    await flush();
    expect(document.querySelector('[data-testid="visual-conflict-dialog"]')).toBeTruthy();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="visual-conflict-follow"]')?.click();
    });
    await flush();
    expect(
      fetchImpl.mock.calls.some((call) => String(call[0]).endsWith("/sessions/session_01")),
    ).toBe(true);
    await act(async () => {
      Array.from(hostEl.querySelectorAll("button"))
        .find((button) => button.textContent === "发给助手改一版")
        ?.click();
    });
    await flush();
    const secondIterate = fetchImpl.mock.calls
      .filter((call) => String(call[0]).includes("/iterate"))
      .at(-1);
    expect(JSON.parse(String(secondIterate?.[1]?.body ?? "{}"))).toMatchObject({ baseRoundNo: 2 });
  });

  it("repaints the canvas when a sketch group is hovered or removed", async () => {
    const clearRect = mockCanvasContext();
    visualDraftStore.addStroke(scope, [{ x: 0.2, y: 0.2 }]);
    const groupId = visualDraftStore.get(scope).sketchGroups[0]!.id;
    await renderPane();
    const painted = clearRect.mock.calls.length;
    await act(async () => {
      visualDraftStore.setHoverGroup(scope, groupId);
    });
    expect(clearRect.mock.calls.length).toBeGreaterThan(painted);
    const hovered = clearRect.mock.calls.length;
    await act(async () => {
      visualDraftStore.removeGroup(scope, groupId);
    });
    expect(clearRect.mock.calls.length).toBeGreaterThan(hovered);
  });

  it("toggles hold dictation and cancels recording on unmount", async () => {
    visualDraftStore.startGroup(scope, 1);
    visualDraftStore.addStroke(scope, [{ x: 0.1, y: 0.1 }]);
    visualDraftStore.startGroup(scope, 2);
    visualDraftStore.addStroke(scope, [{ x: 0.2, y: 0.2 }]);
    await renderPane();
    const groupId = visualDraftStore.get(scope).sketchGroups[0]!.id;
    const mic = hostEl.querySelector<HTMLButtonElement>(
      `[data-testid="visual-note-mic-${groupId}"]`,
    );
    expect(mic).toBeTruthy();
    await act(async () => {
      mic?.click();
    });
    expect(dictationMock.listen).toHaveBeenCalledWith(expect.objectContaining({ mode: "hold" }));
    await act(async () => {
      mic?.click();
    });
    expect(dictationMock.submitHold).toHaveBeenCalled();
    await act(async () => {
      mic?.click();
    });
    await act(async () => {
      root.unmount();
    });
    expect(dictationMock.stop).toHaveBeenCalledWith("cancel");
    root = createRoot(hostEl);
  });

  it("shows search hits and restores the full library when the query is cleared", async () => {
    const hit: VisualReferenceItem = {
      refId: "refhit001",
      title: "HitRef01",
      previewUrl: visualReferencePreviewPath("session_01", "refhit001"),
      elements: [{ id: "el_hit", label: "HitWood" }],
    };
    const baseRef: VisualReferenceItem = {
      refId: "refbase01",
      title: "BaseRef01",
      previewUrl: visualReferencePreviewPath("session_01", "refbase01"),
      elements: [{ id: "el_base", label: "BaseWood" }],
    };
    fetchImpl.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/references/search")) {
        expect(JSON.parse(String(init?.body ?? "{}"))).toMatchObject({
          sessionId: "session_01",
          query: "wood",
        });
        return { ok: true, json: async () => ({ references: [hit] }) };
      }
      return { ok: true, json: async () => session() };
    });
    await renderPane({ initialSession: session({ references: [baseRef] }) });
    await act(async () => {
      Array.from(hostEl.querySelectorAll("button"))
        .find((button) => button.textContent === "素材与元素库")
        ?.click();
    });
    expect(hostEl.textContent).toContain("BaseRef01");
    const input = hostEl.querySelector<HTMLInputElement>('[aria-label="检索素材与元素"]');
    await act(async () => {
      if (input) setInputValue(input, "wood");
    });
    await act(async () => {
      Array.from(hostEl.querySelectorAll("button"))
        .find((button) => button.textContent === "检索")
        ?.click();
    });
    await flush();
    expect(hostEl.textContent).toContain("HitRef01");
    await act(async () => {
      if (input) setInputValue(input, "");
    });
    expect(hostEl.textContent).toContain("BaseRef01");
    expect(hostEl.textContent).not.toContain("HitRef01");
  });
});
