import type { RoomBinding } from "@rakazo/contracts/doc-engine";
import { expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { BotApi } from "./ai-editor.js";
import { createAiEditor } from "./ai-editor.js";
import { NativeRoom } from "./room.js";
import { nativeBytes, restore, seedNative, snapshot } from "./schema.js";

const binding: RoomBinding = {
  org: "tenant",
  docId: "f58f67fd-4283-43b4-a847-78f0d160dc46",
  roomId: "11111111-8910-4012-8abc-123456789012",
  ticketId: "ticket",
  userId: "user",
  memberId: "member",
  sessionId: "session",
  baseRevisionId: "revision",
  baseEtag: "rev-123456",
  globalEpoch: 1,
  userEpoch: 2,
  derivedPerm: "edit",
  expiresAt: new Date(Date.now() + 60000).toISOString(),
};
const bytes = Buffer.from(
  JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", attrs: { blockId: "p" }, content: [{ type: "text", text: "hello" }] },
    ],
  }),
);
const seed = snapshot(seedNative(bytes), 0, 1);
const run = {
  org: binding.org,
  docId: binding.docId,
  roomId: binding.roomId,
  userId: binding.userId,
  runId: "run",
  workId: "work",
  attemptId: "attempt",
  botId: "bot",
};
const selection = { blockId: "p", start: 1, end: 4, original: "ell" };
const policy = {
  taskBound: true,
  explicitDocumentWrite: true,
  actorAndBotOrRole: true,
  allowed: true,
  approvalRequired: false,
  submittedOrApproved: false,
};
function fixture(options: Partial<BotApi> = {}) {
  const room = new NativeRoom(
    {
      verify: async (b) => b,
      cas: async (_b, s) => s.stateSeq + 1,
      load: async () => seed,
      authenticate: vi.fn(),
    },
    binding,
    seed,
  );
  const api: BotApi = {
    suggest: vi.fn(),
    resolveRun: vi.fn(async () => ({ ...run, recalled: false })),
    directPolicy: vi.fn(async () => policy),
    patchPlan: vi.fn(async () => true),
    casBot: vi.fn(async (_batch, s) => s.stateSeq + 1),
    ...options,
  };
  const bot = createAiEditor(room, api, run, selection);
  return { room, api, bot };
}
it("streams to a separate suggestion first and reauthorizes each bot batch without human tickets", async () => {
  const { room, api, bot } = fixture();
  const origins: unknown[] = [];
  room.document.on("update", (_bytes, origin) => origins.push(origin));
  await bot.append("A");
  expect(api.suggest).toHaveBeenCalledWith(expect.objectContaining({ text: "A" }));
  expect(room.stateSeq).toBe(0);
  expect(await bot.flush()).toBe("committed");
  await bot.append("B");
  expect(await bot.flush()).toBe("committed");
  expect(api.directPolicy).toHaveBeenCalledTimes(2);
  expect(api.patchPlan).toHaveBeenCalledTimes(2);
  expect(origins).toEqual(["bot", "bot"]);
  expect(nativeBytes(room.document).toString()).toContain("hABo");
  const batch = vi.mocked(api.casBot!).mock.calls[0]![0];
  expect(batch.run).toEqual(run);
  expect(batch.base).not.toHaveProperty("ticketId");
});
it("does not write when a policy, run, dual identity, recall or approval check fails", async () => {
  const cases: Partial<BotApi>[] = [
    { directPolicy: undefined },
    { resolveRun: async () => null },
    { resolveRun: async () => ({ ...run, recalled: true }) },
    { resolveRun: async () => ({ ...run, recalled: false, attemptId: "old" }) },
    { directPolicy: async () => ({ ...policy, approvalRequired: true }) },
    { directPolicy: async () => ({ ...policy, actorAndBotOrRole: false }) },
    { patchPlan: async () => false },
  ];
  for (const options of cases) {
    const { api, bot } = fixture(options);
    await bot.append("change");
    expect(await bot.flush()).toBe("suggested");
    expect(api.casBot).not.toHaveBeenCalled();
  }
});
it("never falls back to a human ticket for missing binding or a mismatched quote", async () => {
  const { room, api } = fixture();
  for (const bot of [
    createAiEditor(room, api, null, selection),
    createAiEditor(room, api, run, { ...selection, original: "old" }),
  ]) {
    await bot.append("draft");
    expect(await bot.flush()).toBe("suggested");
    expect(api.casBot).not.toHaveBeenCalled();
  }
});
it("a deleted target, replacement with the same ID, or a change elsewhere in the paragraph stops the stream", async () => {
  for (const mode of ["delete", "replace", "edit"]) {
    const { room, api, bot } = fixture();
    const copy = restore(seed);
    const body = copy.getXmlFragment("default");
    const p = body.get(0) as Y.XmlElement;
    if (mode === "edit") (p.get(0) as Y.XmlText).insert(0, "X");
    else {
      const replacement = mode === "replace" ? p.clone() : new Y.XmlElement("paragraph");
      body.delete(0, 1);
      body.insert(0, [replacement]);
    }
    await bot.append("draft");
    await room.update(binding, Y.encodeStateAsUpdate(copy, seed.vector));
    expect(await bot.flush()).toBe("suggested");
    await bot.append(" more");
    expect(await bot.flush()).toBe("suggested");
    expect(api.casBot).not.toHaveBeenCalled();
    expect(api.suggest).toHaveBeenLastCalledWith(expect.objectContaining({ text: "draft more" }));
  }
});

it("keeps an inline embed outside the selected quote in suggestion mode", async () => {
  const { room, api } = fixture();
  const block = room.document.getXmlFragment("default").get(0) as Y.XmlElement;
  (block.get(0) as Y.XmlText).insertEmbed(5, { mention: "peer" });
  const bot = createAiEditor(room, api, run, selection);
  await bot.append("draft");
  expect(await bot.flush()).toBe("suggested");
  expect(api.suggest).toHaveBeenCalled();
  expect(api.casBot).not.toHaveBeenCalled();
});
