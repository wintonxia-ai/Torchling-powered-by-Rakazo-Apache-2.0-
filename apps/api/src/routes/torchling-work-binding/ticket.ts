import { workBindingOrg } from "@rakazo/adapters";
import { parseMessagingCommand } from "@rakazo/core";
import { z } from "zod";
import { hash, uuid } from "../torchling-work/model.js";
import { botWorkDeliveryEnabled } from "./switch.js";

const id = z
  .string()
  .min(1)
  .max(160)
  .refine((value) => value.trim() === value && !/[\0\p{Surrogate}]/u.test(value));
const threadId = id.refine((v) => !v.startsWith("tlt_"));
const groupId = id.refine((v) => !v.startsWith("tlg_"));
const text = z
  .string()
  .min(1)
  .max(65536)
  .refine(
    (value) =>
      !!value.trim() &&
      !/[\0\p{Surrogate}]/u.test(value) &&
      parseMessagingCommand(value) !== "stop",
  );
export const confirmation = z.strictObject({
  expectedRevision: z.int32().positive(),
  confirm: z.literal(true),
  leadBotId: id,
  threadId,
  groupId: groupId.nullable(),
  clientNonce: uuid,
  text,
});
export const manualSend = z.union([
  z.strictObject({ botId: id, threadId: threadId.optional(), clientNonce: uuid, text }),
  z.strictObject({ groupId, mentions: z.tuple([id]), clientNonce: uuid, text }),
]);

export const ticketHeader = "x-torchling-work-ticket";

export function trustedPost(request: Request, origin: string) {
  const h = request.headers;
  return (
    request.method === "POST" &&
    !new URL(request.url).search &&
    h.get("origin") === new URL(origin).origin &&
    h.get("content-type")?.split(";")[0]?.trim() === "application/json" &&
    !!h.get("cookie") &&
    !!h.get("x-rakazo-space-id") &&
    !h.has("authorization") &&
    !h.has("x-bot-token") &&
    !h.has("x-api-key")
  );
}

export function sessionDigest(digest: string, sessionId: string) {
  return hash("work-binding", digest, sessionId);
}

/** Remove the credential before auth, RPC decoding, logging or buffering the request. */
export function takeTicket(request: Request, origin: string) {
  const raw = request.headers.get(ticketHeader);
  if (raw === null) return undefined;
  request.headers.delete(ticketHeader);
  if (
    !botWorkDeliveryEnabled() ||
    !workBindingOrg() ||
    new URL(request.url).pathname !== "/rpc/threads/send" ||
    !trustedPost(request, origin) ||
    !/^[A-Za-z0-9_-]{43}$/.test(raw)
  )
    return null;
  return hash(raw);
}
