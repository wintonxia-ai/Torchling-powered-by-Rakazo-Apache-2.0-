import type {
  LiveMeetingOperation,
  LiveMeetingRequest,
  LiveMeetingResponse,
} from "@rakazo/contracts/live-meetings";
import {
  LIVE_MEETING_API_BASE,
  LIVE_MEETING_ENDPOINTS,
  LIVE_MEETING_MAX_BOTS_PER_ROOM,
  LIVE_MEETING_MAX_PEOPLE_PER_ROOM,
  LIVE_MEETING_OPERATIONS,
  LiveMeetingNumberSchema,
  LiveMeetingRoomStateSchema,
  SpeakRequestSchema,
} from "@rakazo/contracts/live-meetings";
import { useEffect, useState } from "react";
import { z } from "zod";

const FLAG_KEY = "rakazo:live-meetings-enabled";
const memoryFlags = new Map<string, boolean>();
let testOverride: boolean | null = null;

export const LIVE_MEETING_CARD_PREFIX = "LIVE_MEETING_CARD ";

const liveMeetingId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\s\p{Cc}]+$/u);

export const LiveMeetingCardPayloadSchema = z
  .object({
    meetingId: liveMeetingId,
    meetingNumber: LiveMeetingNumberSchema,
    title: z.string().trim().min(1).max(256),
    humanCount: z.number().int().nonnegative().max(LIVE_MEETING_MAX_PEOPLE_PER_ROOM),
    botCount: z.number().int().nonnegative().max(LIVE_MEETING_MAX_BOTS_PER_ROOM),
    state: LiveMeetingRoomStateSchema,
    todoCount: z.number().int().nonnegative(),
  })
  .strict();

export type LiveMeetingCardPayload = z.infer<typeof LiveMeetingCardPayloadSchema>;

function flagKey(spaceId: string) {
  return `${FLAG_KEY}:${spaceId || "_"}`;
}

export function setLiveMeetingsEnabledForTest(value: boolean | null) {
  testOverride = value;
}

export function rememberLiveMeetingsEnabled(spaceId: string, value: boolean) {
  memoryFlags.set(spaceId, value);
  try {
    sessionStorage.setItem(flagKey(spaceId), value ? "1" : "0");
  } catch {
    /* storage may be unavailable */
  }
}

export function readLiveMeetingsEnabled(spaceId = ""): boolean {
  if (testOverride !== null) return testOverride;
  if (memoryFlags.has(spaceId)) return memoryFlags.get(spaceId) === true;
  try {
    const raw = sessionStorage.getItem(flagKey(spaceId));
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    /* storage may be unavailable */
  }
  return false;
}

function booleanFlag(value: unknown): boolean | null {
  if (!value || typeof value !== "object") return null;
  const flag = (value as { liveMeetingsEnabled?: unknown }).liveMeetingsEnabled;
  return typeof flag === "boolean" ? flag : null;
}

export function meFlag(payload: unknown): boolean | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const json =
    root.json && typeof root.json === "object" ? (root.json as Record<string, unknown>) : undefined;
  for (const candidate of [root.me, json?.me, json, root]) {
    const flag = booleanFlag(candidate);
    if (flag !== null) return flag;
  }
  return null;
}

export async function probeLiveMeetingsEnabled(spaceId: string): Promise<boolean> {
  try {
    const res = await fetch("/rpc/me", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        ...(spaceId ? { "x-rakazo-space-id": spaceId } : {}),
      },
      body: JSON.stringify({ json: {} }),
    });
    if (!res.ok) return readLiveMeetingsEnabled(spaceId);
    const flag = meFlag(await res.json());
    if (flag === null) return readLiveMeetingsEnabled(spaceId);
    rememberLiveMeetingsEnabled(spaceId, flag);
    return flag;
  } catch {
    return readLiveMeetingsEnabled(spaceId);
  }
}

export function useLiveMeetingsEnabled(spaceId: string): boolean {
  const [enabled, setEnabled] = useState(() => readLiveMeetingsEnabled(spaceId));
  useEffect(() => {
    setEnabled(readLiveMeetingsEnabled(spaceId));
    if (import.meta.env.MODE === "test" || !spaceId) return;
    let active = true;
    void probeLiveMeetingsEnabled(spaceId).then((value) => {
      if (active) setEnabled(value);
    });
    return () => {
      active = false;
    };
  }, [spaceId]);
  return enabled;
}

const errors: Record<string, string> = {
  FORBIDDEN: "无权执行此操作",
  NOT_FOUND: "会议不存在或已结束",
  TTS_UNAVAILABLE: "当前企业未配置语音合成，已自动切换为文字卡片输出",
  SEAT_LIMIT_REACHED: "本场会议席位已满",
  NO_EXTERNAL_MAILBOX: "未开通对外邮箱身份",
  MISSING_LIVE_MEETING_SKILL: "未装配在线会议技能",
};

export class LiveMeetingApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "LiveMeetingApiError";
  }
}

function fillPath(template: string, meetingId?: string) {
  return meetingId ? template.replace(":meetingId", encodeURIComponent(meetingId)) : template;
}

function queryOf(input: unknown) {
  if (!input || typeof input !== "object") return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (value !== undefined && value !== null) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export async function liveMeetingRequest<K extends LiveMeetingOperation>(
  spaceId: string,
  operation: K,
  input: LiveMeetingRequest<K>,
  meetingId?: string,
  signal?: AbortSignal,
): Promise<LiveMeetingResponse<K>> {
  const spec = LIVE_MEETING_OPERATIONS[operation];
  if (operation === "speak") SpeakRequestSchema.parse(input);
  const parsed = spec.request.parse(input);
  const path = fillPath(LIVE_MEETING_ENDPOINTS[operation], meetingId);
  const key =
    parsed && typeof parsed === "object" && "idempotencyKey" in parsed
      ? String((parsed as { idempotencyKey: string }).idempotencyKey)
      : crypto.randomUUID();
  const res = await fetch(path + (spec.method === "GET" ? queryOf(parsed) : ""), {
    method: spec.method,
    signal,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "x-rakazo-space-id": spaceId,
      ...(spec.method === "POST"
        ? { "Content-Type": "application/json", "Idempotency-Key": key }
        : {}),
    },
    body: spec.method === "POST" ? JSON.stringify(parsed) : undefined,
  });
  const data = (await res.json().catch(() => null)) as
    | (LiveMeetingResponse<K> & { code?: string; error?: string; ok?: boolean })
    | null;
  if (!res.ok || !data) {
    throw new LiveMeetingApiError(
      errors[data?.code ?? ""] ?? data?.error ?? "无法完成在线会议操作，请核对权限后重试",
      res.status,
      data?.code,
    );
  }
  return spec.response.parse(data) as LiveMeetingResponse<K>;
}

export function buildSpeakRequest(
  deliveryMode: "private_preview" | "card_only" | "voice_and_card",
  privatePrompt?: string,
) {
  const idempotencyKey = crypto.randomUUID();
  if (deliveryMode === "private_preview") {
    const prompt = privatePrompt?.trim();
    return SpeakRequestSchema.parse(
      prompt
        ? { idempotencyKey, deliveryMode, privatePrompt: prompt }
        : { idempotencyKey, deliveryMode },
    );
  }
  return SpeakRequestSchema.parse({ idempotencyKey, deliveryMode });
}

export function parseLiveMeetingCard(body: string): LiveMeetingCardPayload | null {
  if (!body.startsWith(LIVE_MEETING_CARD_PREFIX)) return null;
  try {
    return LiveMeetingCardPayloadSchema.parse(
      JSON.parse(body.slice(LIVE_MEETING_CARD_PREFIX.length)),
    );
  } catch {
    return null;
  }
}

export function liveMeetingRoomPath(meetingId: string, spaceId: string) {
  return `/w/live-meetings/${encodeURIComponent(meetingId)}?${new URLSearchParams({ spaceId })}`;
}

export { LIVE_MEETING_API_BASE };
