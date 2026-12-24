import { verify } from "node:crypto";
import type { ClientVerification } from "@rakazo/adapters/external-ai-org";
import { signatureBytes } from "@rakazo/adapters/external-ai-org";
import type { ExternalClient } from "@rakazo/contracts/external-ai-org";
import {
  ExternalError,
  inboundEvent,
  inboundHeaders,
  noPrecheckedDisclaimer,
} from "@rakazo/contracts/external-ai-org";
import type { Pool } from "@rakazo/db";
import type { ReviewDispatch } from "@rakazo/db/external-ai-org";
import { receiveEvent } from "@rakazo/db/external-ai-org";
import type { Hono } from "hono";
import { readBoundedBytes } from "../../http/http-body.js";
import type { GatewayEnv } from "./auth.js";
import { checkTransport } from "./auth.js";

export async function signedEvent(req: Request, verification: ClientVerification) {
  checkTransport(req);
  const url = new URL(req.url);
  const invalid = new ExternalError(401, "INVALID_SIGNATURE");
  const h = inboundHeaders.safeParse({
    "X-Nexus-Key-Id": req.headers.get("X-Nexus-Key-Id"),
    "X-Nexus-Timestamp": req.headers.get("X-Nexus-Timestamp"),
    "X-Nexus-Signature": req.headers.get("X-Nexus-Signature"),
    "Idempotency-Key": req.headers.get("Idempotency-Key"),
  });
  if (!h.success || url.search || req.method !== "POST") throw invalid;
  const timestamp = h.data["X-Nexus-Timestamp"],
    key = h.data["Idempotency-Key"];
  const timely = () => Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) <= 60;
  if (!timely()) throw invalid;
  const bytes = await readBoundedBytes(req, 65536, req.signal, {
    preallocateFromContentLength: false,
  });
  if (!bytes) throw new ExternalError(413, "BODY_TOO_LARGE");
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ExternalError(400, "INVALID_BODY");
  }
  if (!noPrecheckedDisclaimer(value)) throw new ExternalError(400, "INVALID_BODY");
  const parsed = inboundEvent.safeParse(value);
  if (!parsed.success) throw new ExternalError(400, "INVALID_BODY");
  if (parsed.data.eventId !== key) throw invalid;
  const data = signatureBytes(url.pathname, timestamp, key, bytes);
  const keyId = h.data["X-Nexus-Key-Id"];
  let clientId: string | undefined;
  try {
    clientId = verification.eventClient(keyId);
  } catch {
    throw invalid;
  }
  return {
    keyId,
    clientId,
    event: parsed.data,
    validate(client: ExternalClient) {
      try {
        const publicKey = verification.key(client, keyId);
        if (
          !timely() ||
          !publicKey ||
          publicKey.asymmetricKeyType !== "ed25519" ||
          !verify(
            null,
            data,
            publicKey,
            Buffer.from(h.data["X-Nexus-Signature"].slice(8), "base64url"),
          )
        )
          throw invalid;
      } catch {
        throw invalid;
      }
    },
  };
}
export function mountInbound(
  api: Hono<GatewayEnv>,
  org: string,
  pool: Pool,
  verification: ClientVerification,
  dispatch?: ReviewDispatch,
) {
  api.post("/events/inbound", async (c) => {
    c.header("Cache-Control", "no-store");
    const { keyId, clientId, event, validate } = await signedEvent(c.req.raw, verification);
    const { dispatchId, deduplicated } = await receiveEvent(
      pool,
      org,
      keyId,
      event,
      validate,
      dispatch,
      clientId,
    );
    return c.json(
      { accepted: true, deduped: deduplicated, deduplicated, eventId: event.eventId, dispatchId },
      deduplicated ? 200 : 202,
    );
  });
}
