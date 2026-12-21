import { createPrivateKey } from "node:crypto";
import { jsonCompletion } from "@rakazo/adapters/external-ai-org";
import type { ReviewDispatch } from "@rakazo/db/external-ai-org";
import { gatewayPool } from "@rakazo/db/external-ai-org";
import type { Hono } from "hono";
import { StreamSignals } from "./acl.js";
import { hasInternalHeader } from "./auth.js";
import { externalRoutes } from "./sessions.js";
export function mountGateway(
  app: Hono,
  org: string,
  shutdown?: AbortSignal,
  dispatch?: ReviewDispatch,
) {
  const prefix = "/api/v1/external-ai-org";
  const {
    EXTERNAL_AI_DATABASE_URL: db,
    EXTERNAL_AI_AUDIT_KEY: secret,
    EXTERNAL_AI_SIGNING_KEY: pem,
    EXTERNAL_AI_SIGNING_KID: kid,
    EXTERNAL_AI_COMPLETION_URL: url,
    EXTERNAL_AI_COMPLETION_MODEL: model,
    EXTERNAL_AI_COMPLETION_TOKEN: token,
    EXTERNAL_AI_TURN_MICROS: rate,
  } = process.env;
  const price = Number(rate);
  if (
    !db ||
    !secret ||
    !pem ||
    !kid ||
    !url ||
    !model ||
    !token ||
    !Number.isSafeInteger(price) ||
    price < 1
  ) {
    app.all(`${prefix}/*`, (c) =>
      hasInternalHeader(c.req.raw)
        ? c.json({ code: "FORBIDDEN_INTERNAL_HEADER" }, 403)
        : c.json({ code: "SERVICE_OFFLINE" }, 503),
    );
    return;
  }
  const key = Buffer.from(secret, "base64"),
    signer = { key: createPrivateKey(pem), kid };
  if (key.length !== 32 || signer.key.asymmetricKeyType !== "ed25519")
    throw Error("Invalid external gateway keys");
  const pool = gatewayPool(db),
    signals = new StreamSignals(pool);
  shutdown?.addEventListener(
    "abort",
    () => {
      signals.close();
      void pool.end();
    },
    { once: true },
  );
  app.route(
    prefix,
    externalRoutes(
      org,
      {
        pool,
        signals,
        price,
        key,
        signer,
        complete: jsonCompletion(url, model, token),
      },
      dispatch,
    ),
  );
  return signals;
}
