import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  LIVE_MEETING_TOKEN_MIN_TTL_SECONDS,
  LiveMeetingTokenTtlSchema,
} from "@rakazo/contracts/live-meetings";
import { ClientError } from "@rakazo/core";
import { z } from "zod";

export type LiveKitCredentials = { apiKey: string; apiSecret: string };
export type Participant = {
  meetingId: string;
  roomName: string;
  identity: string;
  sessionId: string;
  role: "human" | "bot" | "bridge";
};
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const seconds = () => Math.floor(Date.now() / 1000);
const invalid = () => new ClientError("FORBIDDEN", "会议凭证无效或已过期");
function mac(c: LiveKitCredentials, token: string) {
  if (!c.apiKey || Buffer.byteLength(c.apiSecret) < 32) throw invalid();
  return createHmac("sha256", c.apiSecret).update(token).digest();
}
function sign(c: LiveKitCredentials, claims: object) {
  const token = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ iss: c.apiKey, jti: randomUUID(), ...claims })}`;
  return `${token}.${mac(c, token).toString("base64url")}`;
}
export function issueParticipantToken(
  c: LiveKitCredentials,
  p: Participant,
  ttl = LIVE_MEETING_TOKEN_MIN_TTL_SECONDS,
) {
  const ttlSeconds = LiveMeetingTokenTtlSchema.parse(ttl);
  const now = seconds();
  if (!p.identity.startsWith(`${p.role}:`) || !p.meetingId || !p.roomName || !p.sessionId)
    throw invalid();
  const metadata = JSON.stringify({
    meetingId: p.meetingId,
    role: p.role,
    sessionId: createHash("sha256").update(p.sessionId).digest("hex"),
  });
  const token = sign(c, {
    sub: p.identity,
    nbf: now,
    iat: now,
    exp: now + ttlSeconds,
    metadata,
    video: {
      room: p.roomName,
      roomJoin: true,
      canPublish: p.role !== "bot",
      canSubscribe: p.role !== "bot",
      canPublishData: false,
      canUpdateOwnMetadata: false,
      hidden: p.role === "bridge",
    },
  });
  return {
    token,
    participantIdentity: p.identity,
    ttlSeconds,
    expiresAt: new Date((now + ttlSeconds) * 1000).toISOString(),
  };
}
export function issueRoomGrant(c: LiveKitCredentials, room: string, admin: boolean) {
  const nbf = seconds();
  return sign(c, {
    nbf,
    exp: nbf + 60,
    video: admin ? { roomAdmin: true, room } : { roomCreate: true },
  });
}
function verify(c: LiveKitCredentials, token: string) {
  const [header, payload, sig, extra] = token.split(".");
  if (
    token.length > 8192 ||
    !header ||
    !payload ||
    !sig ||
    extra !== undefined ||
    !/^[\w-]{43}$/.test(sig)
  )
    throw invalid();
  const expected = mac(c, `${header}.${payload}`).toString("base64url");
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) throw invalid();
  const parse = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
  if (parse(header).alg !== "HS256") throw invalid();
  const claims = parse(payload);
  if (
    claims.iss !== c.apiKey ||
    !Number.isSafeInteger(claims.exp) ||
    claims.exp <= seconds() ||
    (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > seconds()))
  )
    throw invalid();
  return claims;
}
const participant = z.object({
  sub: z.string(),
  jti: z.string(),
  metadata: z.string(),
  video: z.object({
    roomJoin: z.literal(true),
    room: z.string(),
    canSubscribe: z.boolean(),
    canPublishData: z.literal(false),
  }),
});
export function verifyParticipantToken(c: LiveKitCredentials, token: string) {
  const claims = participant.parse(verify(c, token));
  const meta = z
    .object({
      meetingId: z.string(),
      sessionId: z.string(),
      role: z.enum(["human", "bot", "bridge"]),
    })
    .strict()
    .parse(JSON.parse(claims.metadata));
  if (!claims.sub.startsWith(`${meta.role}:`)) throw invalid();
  return {
    ...meta,
    identity: claims.sub,
    roomName: claims.video.room,
    canSubscribe: claims.video.canSubscribe,
    jti: claims.jti,
  };
}
export function verifyWebhook(c: LiveKitCredentials, authorization: string, raw: Uint8Array) {
  const claims = verify(c, authorization.replace(/^Bearer /i, ""));
  if (!claims.sha256 || claims.sha256 !== createHash("sha256").update(raw).digest("base64"))
    throw invalid();
}
