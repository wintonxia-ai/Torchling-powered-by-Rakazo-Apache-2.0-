import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { membership } from "@rakazo/adapters/stage-a";
import type {
  LiveMeetingFrame,
  LiveMeetingResponse,
  LiveMeetingTranscript,
  PublishPreviewRequest,
  SpeakCommand,
  SpeakRequest,
} from "@rakazo/contracts/live-meetings";
import {
  BridgeCommandResultSchema,
  LiveMeetingDeliveryModeSchema,
  LiveMeetingFrameSchema,
  LiveMeetingTurnResponseSchema,
  PublishPreviewResponseSchema,
  SpeakCommandSchema,
  SpeakRequestSchema,
} from "@rakazo/contracts/live-meetings";
import { IdSchema } from "@rakazo/contracts/stage-a";
import { withAbort } from "@rakazo/core";
import type { z } from "zod";
import type { GuardedOutput } from "./output-guard.js";
import { guardOutput, safeText } from "./output-guard.js";
import { fenceTranscript } from "./transcript-fence.js";

type Stage = ReturnType<typeof membership.liveMeeting>;
type Read = ReturnType<Stage["read"]>;
type Mode = PublishPreviewRequest["deliveryMode"];
type Target = {
  orgId: string;
  spaceId: string;
  meetingId: string;
  seatId: string;
  botId: string;
  userId: string;
  sessionId: string;
};
type Turn = Readonly<Target & { turnId: string }>;
type Progress = Extract<LiveMeetingFrame, { type: "bot.tool_progress" }>;
type Audit = {
  turnId: string;
  event: "denied" | "inferred" | "previewed" | "published" | "read";
  tool?: Read["name"];
};
export type LiveMeetingGrant = Parameters<typeof membership.liveMeeting>[3];
export type MeetingInference = ReturnType<Stage["prepare"]> & {
  channel: "live_meeting";
  tainted: true;
  group: true;
  executeTool: (name: string, args: unknown) => Promise<string>;
  signal: AbortSignal;
};
export type Preview = { pin: string; output: GuardedOutput };
export type TurnDependencies = {
  // Construct once per authenticated owner/seat. LM-1 consumes request keys,
  // checks the active session and holds the speaking CAS for voice commands.
  target: Target;
  resolve: (turn: Turn, signal: AbortSignal) => Promise<LiveMeetingGrant>;
  transcripts: (turn: Turn, signal: AbortSignal) => Promise<readonly LiveMeetingTranscript[]>;
  infer: (input: MeetingInference) => Promise<unknown>;
  readSpace: (turn: Turn, read: Read, signal: AbortSignal) => Promise<string>;
  previews: {
    save: (turn: Turn, value: Preview, signal: AbortSignal) => Promise<void>;
    // Atomic, single-use claim of the private row scoped to the entire Turn and pin.
    consume: (turn: Turn, pin: string, signal: AbortSignal) => Promise<Preview | null>;
  };
  nextSeq: (meetingId: string, recipientUserId: string | null) => Promise<number>;
  unicast: (recipientUserId: string, frame: LiveMeetingFrame, signal: AbortSignal) => Promise<void>;
  broadcast: (frame: LiveMeetingFrame, signal: AbortSignal) => Promise<void>;
  voice:
    | { ttsAvailable: false }
    | {
        ttsAvailable: true;
        roomSid: string;
        speakingFencingEpoch: number;
        speak: (
          cmd: SpeakCommand,
          signal: AbortSignal,
        ) => Promise<z.infer<typeof BridgeCommandResultSchema>>;
      };
  audit: (event: Audit) => void;
};
export interface LiveMeetingRuntimePort {
  speak(
    turnId: string,
    request: SpeakRequest,
    signal?: AbortSignal,
  ): Promise<LiveMeetingResponse<"speak">>;
  publishPreview(
    turnId: string,
    mode: Mode,
    signal?: AbortSignal,
  ): Promise<LiveMeetingResponse<"publishPreview">>;
}

// The control plane already owns durable previews, publication and TTS. Its
// inference-only path still runs the same checks as standalone runtime users.
type InferenceDependencies = Omit<TurnDependencies, "voice" | "previews">;
export function createLiveMeetingRuntime(
  deps: TurnDependencies | InferenceDependencies,
): LiveMeetingRuntimePort & {
  infer(turnId: string, request: SpeakRequest, signal: AbortSignal): Promise<GuardedOutput>;
} {
  const target = Object.freeze({ ...deps.target });
  const { orgId, spaceId, meetingId, seatId, botId, userId, sessionId } = target;
  function bind(turnId: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const turn = Object.freeze({ ...target, turnId: IdSchema.parse(turnId) });
    const trace = {
      runId: turnId,
      turnId,
      stepId: turnId,
      messageId: seatId,
      inferenceId: randomUUID(),
      requestId: randomUUID(),
    };
    const scope = {
      orgId,
      spaceId,
      botId,
      userId,
      threadId: meetingId,
      channel: "live_meeting" as const,
    };
    let pin: string | undefined;
    async function fresh() {
      signal.throwIfAborted();
      const grant = await deps.resolve(turn, signal);
      signal.throwIfAborted();
      const access = membership.liveMeeting(scope, trace, sessionId, grant);
      if (pin !== undefined && pin !== access.pin) throw Error("会议授权已变化");
      pin = access.pin;
      return access;
    }
    async function emit(packet: object, recipient: string | null) {
      signal.throwIfAborted();
      const seq = await deps.nextSeq(meetingId, recipient);
      const frame = LiveMeetingFrameSchema.parse({ ...packet, meetingId, seq, turnId, botId });
      const access = await fresh();
      access.authorizeOutput(frame);
      signal.throwIfAborted();
      if (recipient !== null) await deps.unicast(recipient, frame, signal);
      else await deps.broadcast(frame, signal);
    }
    async function infer(request: SpeakRequest) {
      await fresh();
      const rows = await deps.transcripts(turn, signal);
      const preview = request.deliveryMode === "private_preview";
      const prompt = preview ? request.privatePrompt : undefined;
      const input = fenceTranscript(meetingId, rows, prompt);
      const stage = await fresh();
      const model = stage.prepare(input);
      const readFiles = new Set<string>();
      const recipientUserId = preview ? userId : null;
      const progress = (tool: Read["name"], status: Progress["status"]) =>
        emit({ type: "bot.tool_progress", recipientUserId, tool, status }, recipientUserId);
      let open = true;
      const executeTool = async (name: string, args: unknown) => {
        if (!open) throw Error("会议回合已结束");
        const access = await fresh();
        let read: Read;
        try {
          read = access.read(name, args);
          const text = JSON.stringify(read.args);
          if (safeText(text, prompt) !== text) throw Error("敏感参数");
        } catch {
          deps.audit({ turnId, event: "denied" });
          throw Error("在线会议禁止此工具或参数");
        }
        await progress(read.name, "started");
        try {
          const allowed = (await fresh()).read(read.name, read.args);
          if (!open) throw Error("会议回合已结束");
          const result = await deps.readSpace(turn, allowed, signal);
          signal.throwIfAborted();
          if (read.name === "space_read" && "id" in read.args) readFiles.add(read.args.id);
          deps.audit({ turnId, event: "read", tool: read.name });
          await progress(read.name, "completed");
          return safeText(result, prompt);
        } catch {
          signal.throwIfAborted();
          await progress(read.name, "failed");
          throw Error("当前微盘读取失败");
        }
      };
      try {
        const raw = await withAbort(
          deps.infer({
            ...model,
            channel: "live_meeting",
            group: true,
            tainted: true,
            executeTool,
            signal,
          }),
          signal,
        );
        signal.throwIfAborted();
        const output = guardOutput(raw, readFiles, prompt);
        deps.audit({ turnId, event: "inferred" });
        return output;
      } finally {
        open = false;
      }
    }
    async function publish(output: GuardedOutput, mode: Mode) {
      await emit({ type: "bot.card", visual_card: output.visual_card }, null);
      signal.throwIfAborted();
      let deliveryMode: Mode = "card_only";
      let degradedReason: "TTS_UNAVAILABLE" | null = null;
      if (mode === "voice_and_card") {
        const voice = "voice" in deps ? deps.voice : { ttsAvailable: false as const };
        if (!voice.ttsAvailable) degradedReason = "TTS_UNAVAILABLE";
        else if (output.spoken_summary) {
          const cmd = SpeakCommandSchema.parse({
            meetingId,
            seatId,
            botId,
            turnId,
            roomSid: voice.roomSid,
            speakingFencingEpoch: voice.speakingFencingEpoch,
            spoken_summary: output.spoken_summary,
          });
          (await fresh()).authorizeOutput(cmd);
          signal.throwIfAborted();
          const result = BridgeCommandResultSchema.parse(await voice.speak(cmd, signal));
          signal.throwIfAborted();
          if (result.ok) deliveryMode = mode;
          else degradedReason = result.code;
        }
      }
      deps.audit({ turnId, event: "published" });
      return PublishPreviewResponseSchema.parse({ turnId, deliveryMode, degradedReason });
    }
    return {
      async inferAuthorized(request: SpeakRequest) {
        const output = await infer(request);
        (await fresh()).authorizeOutput(output);
        return output;
      },
      async speak(request: SpeakRequest) {
        const output = await infer(request);
        if (request.deliveryMode !== "private_preview")
          return publish(output, request.deliveryMode);
        const access = await fresh();
        access.authorizeOutput(output);
        if (!("previews" in deps)) throw Error("仅支持会议推理");
        await deps.previews.save(
          turn,
          { pin: access.pin, output: structuredClone(output) },
          signal,
        );
        await emit(
          { type: "bot.private_preview", recipientUserId: userId, visual_card: output.visual_card },
          userId,
        );
        deps.audit({ turnId, event: "previewed" });
        return LiveMeetingTurnResponseSchema.parse({
          turnId,
          deliveryMode: request.deliveryMode,
          degradedReason: null,
        });
      },
      async publishPreview(mode: Mode) {
        const access = await fresh();
        if (!("previews" in deps)) throw Error("仅支持会议推理");
        const preview = await deps.previews.consume(turn, access.pin, signal);
        signal.throwIfAborted();
        if (!preview || preview.pin !== access.pin) throw Error("私密预览已失效");
        const { output } = preview;
        // Treat stored JSON as untrusted too. Do not rewrite the reviewed content.
        const checked = guardOutput(
          output,
          new Set(output.visual_card.references.map((r) => r.fileId)),
        );
        if (!isDeepStrictEqual(output, checked)) throw Error("预览载荷校验失败");
        return publish(checked, mode);
      },
    };
  }
  return {
    async infer(turnId, request, signal) {
      return withAbort(
        bind(turnId, signal).inferAuthorized(SpeakRequestSchema.parse(request)),
        signal,
      );
    },
    async speak(turnId, request, signal = new AbortController().signal) {
      return withAbort(bind(turnId, signal).speak(SpeakRequestSchema.parse(request)), signal);
    },
    async publishPreview(turnId, mode, signal = new AbortController().signal) {
      const valid = LiveMeetingDeliveryModeSchema.exclude(["private_preview"]).parse(mode);
      return withAbort(bind(turnId, signal).publishPreview(valid), signal);
    },
  };
}
