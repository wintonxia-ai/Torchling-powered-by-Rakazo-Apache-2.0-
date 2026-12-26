// @vitest-environment jsdom
import { visualPreviewPath } from "@rakazo/contracts/visual-studio";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  createCompanionHostStore,
  useCompanionHost,
} from "../../shell-v3/workbench/companion-host-adapter";
import {
  CompanionSession,
  groupVisualIntent,
  resolveVisualMentions,
  useVisualComposer,
  useVisualConversation,
  VisualChatTools,
} from "../../shell-v3/workbench/companion-session";
import { WorkbenchDocPaneProvider } from "../../shell-v3/workbench/doc-pane-context";
import { announce } from "../../stage-a/live/transport";
import { CompanionDraftTray } from "./CompanionDraftTray";
import { ConnectedVisualCard } from "./VisualStudioCard";
import { visualDraftStore } from "./visual-draft-store";
import { submitVisualTurn, visualTurn } from "./visual-turn";

const sessionId = "session_01";
const scope = {
  sessionId,
  scopeType: "bot_thread" as const,
  orgId: "org",
  userId: "user",
  spaceId: "space",
  scopeId: "thread",
};
const draft = {
  sessionId,
  title: "视觉方案",
  currentRoundNo: 1,
  stateVersion: 1,
  status: "draft" as const,
};
const terminal = {
  ...draft,
  stateVersion: 3,
  status: "approved",
  approvedRoundNo: 1,
  finalEntryId: "11111111-1111-4111-8111-111111111111",
  recipeEntryId: "22222222-2222-4222-8222-222222222222",
  scope: { scopeType: "bot_thread", threadId: "thread", botId: "bot" },
  cardMessageId: "message1",
  permissions: { canCreate: true, canView: true, canIterate: false, canApprove: false },
  busy: false,
  versions: [],
  references: [],
};
afterEach(() => {
  visualDraftStore.destroyAll();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
it("retains the normalized mark and the empty-text tray when another composer wins the turn", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const host = createCompanionHostStore();
  visualDraftStore.setUnderlay(scope, 1);
  visualDraftStore.addStroke(scope, [
    { x: 0.1, y: 0.2 },
    { x: 0.5, y: 0.8 },
  ]);
  const mark = visualDraftStore.get(scope);
  host.setDraftContext({
    skillSlotId: "visual-studio",
    sessionId,
    baseRoundNo: 1,
    targetRoundNo: 1,
    hasActionableChanges: true,
    hasUnsentSketches: true,
    summaryChips: mark.summaryChips,
    payload: {},
  });
  expect(host.getSnapshot().reviewFirst).toBe(true);
  await act(async () => root.render(<CompanionDraftTray scope={scope} />));
  expect(node.querySelector('[data-testid="companion-draft-tray"]')?.textContent).toContain("1");
  const post = vi.fn(async () =>
    Response.json({ code: "VERSION_CONFLICT", currentRoundNo: 2 }, { status: 409 }),
  );
  vi.stubGlobal("fetch", post);
  await expect(submitVisualTurn(scope, 1, "", host)).rejects.toThrow("新版本");
  expect(visualTurn(scope, 1, "")).toMatchObject({
    baseRoundNo: 1,
    sketchGroups: [
      {
        colorSlot: 1,
        strokes: [
          [
            { x: 0.1, y: 0.2 },
            { x: 0.5, y: 0.8 },
          ],
        ],
      },
    ],
  });
  expect(visualDraftStore.get(scope)).toEqual(mark);
  expect(host.getSnapshot().returnBannerVisible).toBe(true);
  expect(post).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
});
const members = [
  { participantId: "reader", kind: "human", name: "小周" },
  { participantId: "designer", kind: "bot", name: "品牌设计师" },
] as const;
it("uses the current group roster for custom Bot and human-only mentions", () => {
  const plain = resolveVisualMentions("沟通", members, []);
  expect(groupVisualIntent(plain, false, false)).toBe(false);
  expect(groupVisualIntent(plain, false, true)).toBe(true);
  expect(groupVisualIntent(plain, true, false)).toBe(true);
  const human = resolveVisualMentions("@小周 讨论", members, [members[0]]);
  expect(groupVisualIntent(human, true, true)).toBe(false);
  const named = resolveVisualMentions("@品牌设计师 调亮", members, []);
  expect(named).toEqual({ bot: true, human: false, prompt: "调亮" });
  expect(groupVisualIntent(named, false, false)).toBe(true);
  expect(resolveVisualMentions("@小周 @品牌设计师 调亮", members, members)).toMatchObject({
    bot: true,
    human: false,
  });
  expect(resolveVisualMentions("@品牌设计师助理", members, [])).toMatchObject({
    bot: false,
    human: false,
  });
  expect(resolveVisualMentions("@视觉助手", members, []).bot).toBe(false);
  const sameName = [members[0], { ...members[1], name: members[0].name }];
  expect(resolveVisualMentions("@小周", sameName, [members[0]])).toMatchObject({
    bot: false,
    human: true,
  });
  expect(resolveVisualMentions("@小周", sameName, [members[1]])).toMatchObject({
    bot: true,
    human: false,
  });
});

it.each(["bot_thread", "managed_group"] as const)(
  "rejects an empty round zero and submits the first prompt in %s",
  async (kind) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const client = new QueryClient();
    const group = kind === "managed_group";
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        ...draft,
        scope: group ? { scopeType: kind, groupId: "thread" } : terminal.scope,
        cardMessageId: "message1",
        permissions: { ...terminal.permissions, canIterate: true },
        busy: false,
        versions: [
          {
            roundNo: 1,
            draftId: "draft-01",
            previewUrl: visualPreviewPath(sessionId, "draft-01"),
            updatedBy: "Alex",
            updatedAt: "2026-12-26T00:00:00Z",
          },
        ],
        references: [],
      }),
    );
    vi.stubGlobal("fetch", request);
    const container = document.createElement("div");
    const root = createRoot(container);
    const address = resolveVisualMentions("@品牌设计师 ", members, [members[1]]);
    let visual!: ReturnType<typeof useVisualComposer>;
    let start!: () => void;
    function Chat() {
      const conversation = useVisualConversation();
      const host = useCompanionHost();
      visual = useVisualComposer(group ? address : undefined);
      start = () => {
        conversation?.open(sessionId);
        host?.setDraftContext({
          skillSlotId: "visual-studio",
          sessionId,
          baseRoundNo: 0,
          targetRoundNo: 0,
          hasActionableChanges: false,
          hasUnsentSketches: false,
          summaryChips: [],
          payload: {},
        });
      };
      return visual.tray;
    }
    try {
      await act(async () =>
        root.render(
          <QueryClientProvider client={client}>
            <WorkbenchDocPaneProvider>
              <CompanionSession
                orgId="org"
                spaceId="space"
                scopeId="thread"
                botId={group ? undefined : "bot"}
                userId="user"
              >
                <Chat />
              </CompanionSession>
            </WorkbenchDocPaneProvider>
          </QueryClientProvider>,
        ),
      );
      await act(async () => start());
      expect(visual.active).toBe(false);
      expect(visual.consume).toBe(true);
      if (group)
        await vi.waitFor(() =>
          expect(container.querySelector('input[type="checkbox"]')).toBeTruthy(),
        );
      expect(await visual.submit(group ? address.prompt : "")).toBe(false);
      expect(await visual.submit("   ")).toBe(false);
      expect(request).not.toHaveBeenCalled();
      await act(async () => expect(await visual.submit("  生成海报  ")).toBe(true));
      expect(request).toHaveBeenCalledOnce();
      const [path, init] = request.mock.calls[0]!;
      expect(path).toBe("/api/v1/torchling/visual-studio/sessions/session_01/iterate");
      expect(JSON.parse(String(init?.body))).toMatchObject({ baseRoundNo: 0, prompt: "生成海报" });
    } finally {
      await act(async () => root.unmount());
      client.clear();
    }
  },
);

it("invalidates one active card from the server and clears its draft on revocation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const client = new QueryClient();
  const previewUrl = visualPreviewPath(sessionId, "draft-01");
  const disk = "33333333-3333-4333-8333-333333333333";
  const request = vi.fn<typeof fetch>(async (url, init) => {
    if (url === previewUrl) return Response.json({ code: "PREVIEW_GONE" }, { status: 410 });
    if (url === "/api/v1/torchling/file-spaces/catalog") {
      expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe("space");
      return Response.json({
        spaces: [{ id: disk, kind: "private", authority: true, permission: "manage" }],
      });
    }
    return Response.json(terminal);
  });
  vi.stubGlobal("fetch", request);
  const container = document.createElement("div");
  const root = createRoot(container);
  let host: ReturnType<typeof useCompanionHost> = null;
  function Chat() {
    host = useCompanionHost();
    return (
      <>
        <ConnectedVisualCard card={{ ...draft, previewUrl }} />
        <ConnectedVisualCard card={{ ...draft, sessionId: "session_02" }} />
      </>
    );
  }
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <WorkbenchDocPaneProvider>
          <CompanionSession orgId="org" spaceId="space" scopeId="thread" botId="bot" userId="user">
            <Chat />
          </CompanionSession>
        </WorkbenchDocPaneProvider>
      </QueryClientProvider>,
    ),
  );
  const store = host as ReturnType<typeof useCompanionHost>;
  store?.commitApproval({
    skillSlotId: "visual-studio",
    sessionId,
    approvedRoundNo: 1,
    finalEntryId: terminal.finalEntryId,
  });
  expect(container.querySelector('[data-testid="visual-studio-open-final"]')).toBeNull();
  await act(async () => {
    await store?.invalidateCard(sessionId);
  });
  await vi.waitFor(() =>
    expect(container.querySelectorAll('[data-testid="visual-studio-open-final"]')).toHaveLength(1),
  );
  const thumb = () =>
    container.querySelector<HTMLImageElement>('[data-testid="visual-studio-card-thumb"]');
  await vi.waitFor(() =>
    expect(thumb()?.getAttribute("src")).toBe(
      `/api/v1/torchling/file-spaces/read?space=${disk}&id=${terminal.finalEntryId}&preview=1`,
    ),
  );
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    previewUrl,
    "/api/v1/torchling/visual-studio/sessions/session_01",
    "/api/v1/torchling/file-spaces/catalog",
  ]);
  expect((await request.mock.results[0]?.value)?.status).toBe(410);
  visualDraftStore.addStroke(scope, [{ x: 0.2, y: 0.1 }]);
  await act(async () => announce("revoked"));
  expect(thumb()).toBeNull();
  await vi.waitFor(() => expect(visualDraftStore.get(scope).hasActionableChanges).toBe(false));
  await act(async () => root.unmount());
  client.clear();
});

it("keeps visual tools hidden and sends no requests without a workspace capability", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  const client = new QueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <WorkbenchDocPaneProvider>
          <CompanionSession spaceId="space" scopeId="thread" userId="member" botId="bot">
            <VisualChatTools />
          </CompanionSession>
        </WorkbenchDocPaneProvider>
      </QueryClientProvider>,
    ),
  );
  expect(container.querySelector("[data-visual-chat-tools]")).toBeNull();
  expect(request).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  client.clear();
});
