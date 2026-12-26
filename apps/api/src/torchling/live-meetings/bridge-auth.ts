import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { SpeakCommand, TranscriptChunkPayload } from "@rakazo/contracts/live-meetings";
import {
  AttachRoomCommandSchema,
  BridgeCommandResultSchema,
  BridgeMetricsSchema,
  BridgeSignatureHeadersSchema,
  CloseRoomCommandSchema,
  EvictBotCommandSchema,
  LIVE_MEETING_BRIDGE_HEADERS as headers,
  InterruptCommandSchema,
  LIVE_MEETING_BRIDGE_ENDPOINTS as paths,
  SpeakCommandSchema,
  TranscribeRequestSchema,
  TranscriptChunkPayloadSchema,
} from "@rakazo/contracts/live-meetings";
import { ClientError, deadlineSignal } from "@rakazo/core";
import type { AsrGlossaryEntry } from "@rakazo/db";
import { applyAsrGlossary, runAsTenant } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import {
  enterpriseVoice,
  localVocabulary,
  resolveEnterpriseCredential,
} from "../../calls/enterprise-local-services.js";
import type { VoiceDeps } from "../../calls/voice.js";
import { voiceContext, voiceProviderFor } from "../../calls/voice.js";
import { secureEndpoint } from "./sfu/livekit-room-client.js";

const windowSeconds = 30;
export type ConsumeNonce = (nonce: string, expiresAtMs: number) => boolean | Promise<boolean>;
export function nonceWindow(): ConsumeNonce {
  const used = new Map<string, number>();
  return (nonce, expires) => {
    const now = Date.now();
    for (const [key, until] of used) if (until <= now) used.delete(key);
    if (used.has(nonce) || used.size >= 16384 || expires <= now) return false;
    used.set(nonce, expires);
    return true;
  };
}
function signature(
  secret: string,
  method: string,
  path: string,
  ts: string,
  nonce: string,
  raw: Uint8Array,
) {
  if (Buffer.byteLength(secret) < 32) throw new Error("Invalid bridge key");
  const digest = createHash("sha256").update(raw).digest("hex");
  return createHmac("sha256", secret)
    .update([method.toUpperCase(), path, ts, nonce, digest].join("\n"))
    .digest("hex");
}
export function bridgeHeaders(
  secret: string,
  path: string,
  raw: Uint8Array,
  ts = String(Math.floor(Date.now() / 1000)),
  nonce: string = randomUUID(),
) {
  const method = path === paths.metrics ? "GET" : "POST";
  return {
    [headers.timestamp]: ts,
    [headers.nonce]: nonce,
    [headers.signature]: signature(secret, method, path, ts, nonce, raw),
  };
}
export async function boundedBody(req: Request, max: number) {
  if (Number(req.headers.get("content-length")) > max)
    throw new ClientError("BAD_REQUEST", "请求超过大小限制");
  const reader = req.body?.getReader();
  if (!reader) throw new ClientError("BAD_REQUEST", "缺少请求内容");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel();
        throw new ClientError("BAD_REQUEST", "请求超过大小限制");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}
const invalid = () => new ClientError("FORBIDDEN", "媒体桥签名无效");
export async function authenticatedBody(
  req: Request,
  path: string,
  secret: string,
  consume: ConsumeNonce,
  max = 65536,
) {
  const url = new URL(req.url);
  if (
    req.method !== "POST" ||
    url.pathname !== path ||
    url.search ||
    req.headers.has("content-encoding")
  )
    throw invalid();
  const check = BridgeSignatureHeadersSchema.safeParse(
    Object.fromEntries(Object.values(headers).map((k) => [k, req.headers.get(k)])),
  );
  if (!check.success) throw invalid();
  const ts = check.data[headers.timestamp],
    nonce = check.data[headers.nonce],
    sig = check.data[headers.signature];
  const fresh = () => Math.abs(Number(ts) - Math.floor(Date.now() / 1000)) <= windowSeconds;
  if (!fresh()) throw invalid();
  const raw = await boundedBody(req, max);
  const expected = signature(secret, req.method, path, ts, nonce, raw);
  if (!fresh() || !timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expected, "hex")))
    throw invalid();
  if (!(await consume(nonce, (Number(ts) + windowSeconds + 1) * 1000))) throw invalid();
  return JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(raw)) as unknown;
}
const commands = {
  attach: AttachRoomCommandSchema,
  speak: SpeakCommandSchema,
  interrupt: InterruptCommandSchema,
  evict: EvictBotCommandSchema,
  close: CloseRoomCommandSchema,
};
export type Command = keyof typeof commands;
export type MediaBridge = <K extends Command>(
  key: K,
  body: z.infer<(typeof commands)[K]>,
  signal?: AbortSignal,
) => Promise<z.infer<typeof BridgeCommandResultSchema>>;
export class BridgeCommandError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super("Media bridge rejected command");
  }
  get roomGone() {
    return (
      (this.status === 409 || this.status === 404) &&
      ["ROOM_NOT_FOUND", "ROOM_ALREADY_CLOSED", "ROOM_CLOSED"].includes(this.code)
    );
  }
}

const rejection = z.object({
  ok: z.literal(false).optional(),
  code: z.string().min(1).max(64),
  meetingId: z.string().optional(),
  roomSid: z.string().optional(),
});

async function rejectionCode(response: Response, target: z.infer<typeof CloseRoomCommandSchema>) {
  const text = await response.text();
  if (!text) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return "INVALID_RESPONSE";
    throw error;
  }
  const result = rejection.safeParse(parsed);
  if (!result.success) return "INVALID_RESPONSE";
  const { code, meetingId, roomSid } = result.data;
  if (
    (meetingId !== undefined && meetingId !== target.meetingId) ||
    (roomSid !== undefined && roomSid !== target.roomSid)
  )
    return "ROOM_SID_MISMATCH";
  return code;
}

export function createMediaBridge(url: string, secret: string, request = fetch): MediaBridge {
  const base = secureEndpoint(url);
  // The deployed bridge sends an empty 409 both for a missing room and for a
  // different SID. Only its authenticated ready-room list can disambiguate.
  async function closeConflict(
    target: z.infer<typeof CloseRoomCommandSchema>,
    signal?: AbortSignal,
  ) {
    const response = await request(new URL(paths.metrics, base), {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      headers: bridgeHeaders(secret, paths.metrics, Buffer.alloc(0)),
      signal: deadlineSignal(1500, signal),
    });
    if (!response.ok) throw new BridgeCommandError(response.status, "METRICS_UNAVAILABLE");
    const { rooms } = BridgeMetricsSchema.parse(await response.json());
    for (const room of rooms) {
      if (room.meetingId === target.meetingId && room.roomSid === target.roomSid)
        return "ROOM_BUSY";
      if (room.meetingId === target.meetingId || room.roomSid === target.roomSid)
        return "ROOM_SID_MISMATCH";
    }
    return "ROOM_NOT_FOUND";
  }
  return async (key, input, signal) => {
    const path = paths[key],
      command = commands[key].parse(input),
      body = JSON.stringify(command);
    const response = await request(new URL(path, base), {
      method: "POST",
      redirect: "error",
      body,
      headers: {
        "content-type": "application/json",
        ...bridgeHeaders(secret, path, Buffer.from(body)),
      },
      signal: deadlineSignal(key === "speak" ? 60000 : key === "attach" ? 8000 : 1500, signal),
    });
    if (!response.ok && !(key === "speak" && response.status === 503)) {
      let code = await rejectionCode(response, command);
      if (key === "close" && response.status === 409 && code === null)
        code = await closeConflict(command, signal);
      throw new BridgeCommandError(response.status, code ?? "BRIDGE_UNAVAILABLE");
    }
    const result = BridgeCommandResultSchema.parse(await response.json());
    if ((!result.ok && key !== "speak") || (!response.ok && result.ok))
      throw new BridgeCommandError(response.status, result.ok ? "INVALID_RESPONSE" : result.code);
    return result;
  };
}

type VoiceActor = { orgId: string; userId: string; spaceId: string };
type Audio = z.infer<typeof TranscribeRequestSchema>;
export interface MeetingVoice {
  ttsAvailable(a: VoiceActor): Promise<boolean>;
  transcribe(a: VoiceActor, segment: Audio, signal: AbortSignal): Promise<string>;
  synthesize(
    a: VoiceActor,
    input: SpeakCommand,
    voiceId: string | null,
    signal: AbortSignal,
  ): Promise<{ bytes: Uint8Array; mimeType: string } | null>;
}
function wave(pcm: Buffer, sampleRate: number) {
  if (!pcm.length || pcm.length % 2) throw new ClientError("BAD_REQUEST", "无效的音频分片");
  const head = Buffer.alloc(44);
  head.write("RIFF");
  head.writeUInt32LE(pcm.length + 36, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(sampleRate, 24);
  head.writeUInt32LE(sampleRate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
export function enterpriseMeetingVoice(deps: VoiceDeps): MeetingVoice {
  return {
    ttsAvailable: (a) =>
      runAsTenant(a, async () => (await enterpriseVoice(deps, a, "synthesize")).enabled),
    transcribe: (a, segment, signal) =>
      runAsTenant(a, async () => {
        const loaded = await resolveEnterpriseCredential(deps, a, "transcribe");
        if (!loaded) throw new ClientError("SERVICE_UNAVAILABLE", "共享转写不可用");
        const provider = await voiceProviderFor(deps, loaded.cred.provider);
        if (!provider.transcribe)
          throw new ClientError("SERVICE_UNAVAILABLE", "企业语音不支持转写");
        const entries = await deps.prisma.$transaction(async (tx) => {
          const [row] = await tx.$queryRaw<
            { installed: boolean }[]
          >`SELECT set_config('app.org_id',${a.orgId},true),
          to_regclass('torchling_governance.a_asr_glossary_entries') IS NOT NULL AS installed`;
          if (!row?.installed) return [];
          return tx.$queryRaw<
            AsrGlossaryEntry[]
          >`SELECT kind,wrong_text,correct_text FROM torchling_governance.a_asr_glossary_entries
          WHERE org_id=${a.orgId} AND user_id IS NULL ORDER BY kind DESC,wrong_text COLLATE "C" LIMIT 1000`;
        });
        const audio = wave(Buffer.from(segment.audioBase64, "base64"), segment.sampleRateHz);
        const result = await provider.transcribe(
          {
            audio,
            mimeType: "audio/wav",
            apiKey: loaded.apiKey,
            signal,
            ...("local" in loaded && loaded.local ? { localPrompt: localVocabulary(entries) } : {}),
          },
          voiceContext(a, signal),
        );
        return applyAsrGlossary(result.text, entries).text;
      }),
    synthesize: (a, input, voiceId, signal) =>
      runAsTenant(a, async () => {
        const loaded = await resolveEnterpriseCredential(deps, a, "synthesize");
        if (!loaded) return null;
        const provider = await voiceProviderFor(deps, loaded.cred.provider);
        return provider.synthesize(
          {
            text: input.spoken_summary,
            apiKey: loaded.apiKey,
            voiceId: voiceId || loaded.cred.voiceId,
            model: loaded.cred.speechModel || undefined,
            signal,
          },
          voiceContext(a, signal),
        );
      }),
  };
}

type Callbacks = {
  transcribe: (input: Audio, signal: AbortSignal) => Promise<string>;
  transcript: (input: TranscriptChunkPayload) => Promise<void>;
  synthesize: (
    input: SpeakCommand,
    signal: AbortSignal,
  ) => Promise<{ bytes: Uint8Array; mimeType: string } | null>;
};
export function mountBridge(
  app: Hono,
  secret: string,
  callbacks: Callbacks,
  consume: ConsumeNonce = nonceWindow(),
) {
  for (const key of ["transcribe", "transcript", "synthesize"] as const) {
    app.post(paths[key], async (c) => {
      c.header("Cache-Control", "private, no-store");
      try {
        const raw = await authenticatedBody(
          c.req.raw,
          paths[key],
          secret,
          consume,
          key === "transcribe" ? 2 * 1024 * 1024 : 128 * 1024,
        );
        const signal = deadlineSignal(30000, c.req.raw.signal);
        if (key === "transcribe")
          return c.json({
            text: await callbacks.transcribe(TranscribeRequestSchema.parse(raw), signal),
          });
        if (key === "synthesize") {
          const clip = await callbacks.synthesize(SpeakCommandSchema.parse(raw), signal);
          if (!clip) return c.json({ ok: false, code: "TTS_UNAVAILABLE" }, 503);
          return c.body(new Uint8Array(clip.bytes), 200, { "Content-Type": clip.mimeType });
        }
        await callbacks.transcript(TranscriptChunkPayloadSchema.parse(raw));
        return c.json({ ok: true });
      } catch (error) {
        if (error instanceof ClientError)
          return c.json(
            { ok: false, code: error.code },
            error.kind === "FORBIDDEN" ? 403 : error.kind === "SERVICE_UNAVAILABLE" ? 503 : 400,
          );
        if (error instanceof SyntaxError || (error instanceof Error && error.name === "ZodError"))
          return c.json({ ok: false }, 400);
        throw error;
      }
    });
  }
}
