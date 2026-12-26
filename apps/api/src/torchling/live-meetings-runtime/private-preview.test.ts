import { LIVE_MEETING_SKILL_ID, SpokenSummarySchema } from "@rakazo/contracts/live-meetings";
import { deferred } from "@rakazo/core/test-async";
import { expect, it, vi } from "vitest";
import type {
  LiveMeetingGrant,
  MeetingInference,
  Preview,
  TurnDependencies,
} from "./turn-orchestrator.js";
import { createLiveMeetingRuntime } from "./turn-orchestrator.js";

const target = {
  orgId: "org",
  spaceId: "space",
  meetingId: "room",
  seatId: "seat",
  botId: "bot",
  userId: "owner",
  sessionId: "session",
};
const grant: LiveMeetingGrant = {
  ...target,
  turnId: "turn",
  roomState: "active",
  ownerOnline: true,
  member: "member",
  seat: {
    kind: "bot",
    botId: "bot",
    seatId: "seat",
    name: "公开助手",
    state: "inferring",
    broughtByUserId: "owner",
  },
  identity: {
    eligible: true,
    source: "torchlink",
    mailboxAddress: "assistant@example.org",
    fencingEpoch: 4,
    reasonCode: null,
    humanReasonZh: null,
  },
  identitySource: "torchlink",
  identityFencingEpoch: 4,
  epoch: "1",
  skill: {
    id: LIVE_MEETING_SKILL_ID,
    active: true,
    revision: "1",
    body: "只读归纳，返回口播和卡片",
  },
  disk: { id: "disk", native: "space", kind: "project" },
  model: { id: "model", rev: "1", digest: "a".repeat(64) },
  policy: {},
};

const secret = "本轮密语绝不展示";
const preview = {
  idempotencyKey: "key",
  deliveryMode: "private_preview" as const,
  privatePrompt: secret,
};
function setup(tts = true) {
  let seq = 0;
  let row: Preview | null = null;
  const speak = vi.fn(async () => ({ ok: true as const }));
  const infer = vi.fn(async (input: MeetingInference) => {
    await input.executeTool("space_list", {});
    return {
      spoken_summary: "Q3 的 KPI 提升 12.5%，请各部门结合实际业务数据核对成本并补充下一步建议。",
      visual_card: { title: "建议", body: secret, references: [] },
    };
  });
  const deps: TurnDependencies = {
    target,
    resolve: async () => grant,
    transcripts: async () => [],
    infer,
    readSpace: vi.fn(async () => "文件目录"),
    nextSeq: async () => ++seq,
    broadcast: vi.fn(async () => {}),
    unicast: vi.fn(async () => {}),
    audit: vi.fn(),
    voice: tts
      ? { ttsAvailable: true, roomSid: "RM", speakingFencingEpoch: 7, speak }
      : { ttsAvailable: false },
    previews: {
      save: vi.fn(async (_turn, value) => {
        row = value;
      }),
      consume: vi.fn(async (_turn, pin) => {
        if (row?.pin !== pin) return null;
        const value = row;
        row = null;
        return value;
      }),
    },
  };
  return { deps, speak, infer, runtime: createLiveMeetingRuntime(deps), saved: () => row };
}
it.each(["voice_and_card", "card_only"] as const)(
  "unicasts preview and reuses one inference for %s across instances",
  async (mode) => {
    const { runtime, infer, deps, speak, saved } = setup();
    await expect(runtime.speak("turn", preview)).resolves.toEqual({
      turnId: "turn",
      deliveryMode: "private_preview",
      degradedReason: null,
    });
    expect(infer).toHaveBeenCalledOnce();
    const input = infer.mock.calls[0]![0];
    expect(input.latest[0]?.body).toContain(
      "<owner_private_prompt>" + secret + "</owner_private_prompt>",
    );
    expect(input.system).not.toContain(secret);
    expect(deps.broadcast).not.toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();
    const privateFrames = vi.mocked(deps.unicast).mock.calls;
    expect(privateFrames.map(([owner, frame]) => [owner, frame.type])).toEqual([
      ["owner", "bot.tool_progress"],
      ["owner", "bot.tool_progress"],
      ["owner", "bot.private_preview"],
    ]);
    expect(
      privateFrames.every(([, f]) => "recipientUserId" in f && f.recipientUserId === "owner"),
    ).toBe(true);
    const safe = saved()?.output;
    expect(JSON.stringify([safe, privateFrames, vi.mocked(deps.audit).mock.calls])).not.toContain(
      secret,
    );
    const second = createLiveMeetingRuntime(deps);
    await expect(second.publishPreview("turn", mode)).resolves.toEqual({
      turnId: "turn",
      deliveryMode: mode,
      degradedReason: null,
    });
    expect(deps.broadcast).toHaveBeenCalledOnce();
    expect(vi.mocked(deps.broadcast).mock.calls[0]?.[0]).toMatchObject({
      type: "bot.card",
      turnId: "turn",
      visual_card: safe?.visual_card,
    });
    expect(speak).toHaveBeenCalledTimes(mode === "card_only" ? 0 : 1);
    if (mode === "voice_and_card") {
      expect(speak).toHaveBeenCalledWith(
        expect.objectContaining({
          turnId: "turn",
          spoken_summary: safe?.spoken_summary,
          speakingFencingEpoch: 7,
        }),
        expect.any(AbortSignal),
      );
      expect(SpokenSummarySchema.parse(safe?.spoken_summary)).toContain("百分之十二点五");
    }
    await expect(second.publishPreview("turn", mode)).rejects.toThrow();
    expect(infer).toHaveBeenCalledOnce();
    expect(deps.broadcast).toHaveBeenCalledOnce();
  },
);
it.each([true, false])("degrades to a card without TTS, from preview=%s", async (fromPreview) => {
  const { runtime, infer, speak, deps } = setup(false);
  if (fromPreview) await runtime.speak("turn", preview);
  const result = fromPreview
    ? await runtime.publishPreview("turn", "voice_and_card")
    : await runtime.speak("turn", { deliveryMode: "voice_and_card", idempotencyKey: "key" });
  expect(result).toEqual({
    turnId: "turn",
    deliveryMode: "card_only",
    degradedReason: "TTS_UNAVAILABLE",
  });
  expect(speak).not.toHaveBeenCalled();
  expect(infer).toHaveBeenCalledOnce();
  expect(vi.mocked(deps.broadcast).mock.calls.filter(([f]) => f.type === "bot.card")).toHaveLength(
    1,
  );
});
it("forbids a stale owner, wrong turn, mutated payload and prompt on public speak", async () => {
  const { runtime, deps, saved, infer } = setup();
  await expect(runtime.speak("turn", { ...preview, deliveryMode: "card_only" })).rejects.toThrow();
  expect(infer).not.toHaveBeenCalled();
  await runtime.speak("turn", preview);
  const other = createLiveMeetingRuntime({ ...deps, target: { ...target, userId: "host" } });
  await expect(other.publishPreview("turn", "card_only")).rejects.toThrow();
  await expect(runtime.publishPreview("wrong", "card_only")).rejects.toThrow();
  expect(deps.previews.consume).not.toHaveBeenCalled();
  saved()!.output.visual_card.body = "密码：not-for-room";
  await expect(runtime.publishPreview("turn", "card_only")).rejects.toThrow();
  expect(deps.broadcast).not.toHaveBeenCalled();
});
it("aborts unresolved inference and rejects late tool calls", async () => {
  const { deps, speak } = setup();
  const started = deferred<MeetingInference>(),
    blocked = deferred<unknown>();
  const abort = new AbortController();
  deps.infer = async (input) => {
    started.resolve(input);
    return blocked.promise;
  };
  const run = createLiveMeetingRuntime(deps).speak("turn", preview, abort.signal);
  const input = await started.promise;
  abort.abort();
  await expect(run).rejects.toMatchObject({ name: "AbortError" });
  await expect(input.executeTool("space_list", {})).rejects.toThrow();
  blocked.resolve({});
  expect(deps.unicast).not.toHaveBeenCalled();
  expect(deps.readSpace).not.toHaveBeenCalled();
  expect(speak).not.toHaveBeenCalled();
  expect(deps.previews.save).not.toHaveBeenCalled();
});
it("rechecks the frozen seat before publishing inference and blocks an offline owner", async () => {
  const { deps, speak } = setup();
  let revoked = false;
  deps.infer = async () => {
    revoked = true;
    return { visual_card: { title: "标题", body: "建议", references: [] } };
  };
  deps.resolve = async () =>
    revoked ? { ...grant, seat: { ...grant.seat, state: "evicted" } } : grant;
  await expect(
    createLiveMeetingRuntime(deps).speak("turn", {
      deliveryMode: "voice_and_card",
      idempotencyKey: "once",
    }),
  ).rejects.toThrow();
  expect(deps.broadcast).not.toHaveBeenCalled();
  expect(speak).not.toHaveBeenCalled();
});
it("passes abort to the fenced voice command even if the bridge does not settle", async () => {
  const { deps } = setup();
  const started = deferred<AbortSignal>(),
    wait = deferred<{ ok: true }>();
  const abort = new AbortController();
  deps.voice = {
    ttsAvailable: true,
    roomSid: "room",
    speakingFencingEpoch: 3,
    speak: async (_command, signal) => {
      started.resolve(signal);
      return wait.promise;
    },
  };
  const run = createLiveMeetingRuntime(deps).speak(
    "turn",
    { deliveryMode: "voice_and_card", idempotencyKey: "once" },
    abort.signal,
  );
  const signal = await started.promise;
  abort.abort();
  await expect(run).rejects.toMatchObject({ name: "AbortError" });
  expect(signal.aborted).toBe(true);
  wait.resolve({ ok: true });
});
it("degrades when the bridge loses synthesis after the availability check", async () => {
  const { deps, infer } = setup();
  deps.voice = {
    ttsAvailable: true,
    roomSid: "room",
    speakingFencingEpoch: 4,
    speak: async () => ({ ok: false, code: "TTS_UNAVAILABLE" }),
  };
  const result = await createLiveMeetingRuntime(deps).speak("turn", {
    deliveryMode: "voice_and_card",
    idempotencyKey: "once",
  });
  expect(result).toMatchObject({ deliveryMode: "card_only", degradedReason: "TTS_UNAVAILABLE" });
  expect(infer).toHaveBeenCalledOnce();
});
