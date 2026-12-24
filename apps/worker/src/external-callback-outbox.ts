import { createHash, sign } from "node:crypto";
import type { Signer } from "@rakazo/adapters/external-ai-org";
import {
  allowedUrl,
  deploymentForWire,
  pinned,
  signatureBytes,
} from "@rakazo/adapters/external-ai-org";
import {
  callbackHeaders,
  conflictNotice,
  ExternalError,
  etag,
  jobComplete,
  noPrecheckedDisclaimer,
} from "@rakazo/contracts/external-ai-org";
import { abortableDelay } from "@rakazo/core";
import type { Pool } from "@rakazo/db";
import type { Delivery, DeliveryResult } from "@rakazo/db/external-ai-org";
import { claimDelivery, settleDelivery } from "@rakazo/db/external-ai-org";

const delays = [1, 3, 10, 30, 120, 600, 600];
export function deliveryResult(
  attempt: number,
  http: number | null,
  permanent?: string,
): DeliveryResult {
  if (http === 412) return { status: "conflict_412", http, error: "VERSION_CONFLICT", delay: 0 };
  if (http !== null && http >= 200 && http < 300)
    return { status: "succeeded", http, error: null, delay: 0 };
  const retry =
    !permanent && attempt < 8 && (http === null || http === 429 || (http >= 500 && http < 600));
  return {
    status: retry ? "pending" : "dead_letter",
    http,
    error: permanent ?? (http === null ? "NETWORK" : `HTTP_${http}`),
    delay: retry ? (delays[attempt - 1] ?? 600) : 0,
  };
}
const paths = {
  job_complete: "/ai-jobs/complete",
  decision_writeback: "/decisions/apply",
  microgrid_deploy: "/microgrid/deploy",
};
export function signedDelivery(d: Delivery, signer: Signer) {
  const url = allowedUrl(d.url, d.hosts);
  if (
    signer.key.asymmetricKeyType !== "ed25519" ||
    url.search ||
    !url.pathname.endsWith(paths[d.kind]) ||
    !noPrecheckedDisclaimer(d.payload)
  )
    throw new Error("INVALID_CALLBACK");
  const body = JSON.stringify(
    d.kind === "microgrid_deploy"
      ? deploymentForWire(d.payload, signer, d.key, d.version)
      : d.payload,
  );
  let key: string;
  if (d.kind === "job_complete") {
    const report = jobComplete.parse(d.payload);
    if (report.jobId !== d.key || report.clientId !== d.clientId)
      throw new Error("INVALID_RECEIPT");
    key = `${d.key}:${createHash("sha256").update(body).digest("hex")}`;
  } else {
    etag.parse(d.version);
    key = (d.kind === "decision_writeback" ? "decision:" : "microgrid:") + d.key;
  }
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = sign(null, signatureBytes(url.pathname, timestamp, key, body), signer.key);
  const headers = callbackHeaders.parse({
    "Idempotency-Key": key,
    "X-Torchling-Timestamp": timestamp,
    "X-Torchling-Key-Id": signer.kid,
    "X-Torchling-Signature": `ed25519=${signature.toString("base64url")}`,
    ...(d.version !== null ? { "If-Match": `"${etag.parse(d.version)}"` } : {}),
  });
  return { url, body, headers: { "Content-Type": "application/json", ...headers } };
}

export async function deliver(d: Delivery, signer: Signer, stop: AbortSignal, send = pinned) {
  let delivery: ReturnType<typeof signedDelivery>;
  try {
    delivery = signedDelivery(d, signer);
  } catch {
    return deliveryResult(d.attempts, null, "INVALID_CALLBACK");
  }
  const { url, headers, body } = delivery;
  let status: number | null = null;
  try {
    await send(
      url,
      AbortSignal.any([stop, AbortSignal.timeout(15000)]),
      0,
      headers,
      body,
      (code) => {
        status = code;
      },
    );
  } catch (e) {
    if (e instanceof ExternalError) return deliveryResult(d.attempts, null, "UNSAFE_HOST");
  }
  return deliveryResult(d.attempts, status);
}

export type CallbackAlert = (notice: {
  key: string;
  status: "conflict_412" | "dead_letter";
  message: string;
}) => void | Promise<void>;
export async function processDelivery(
  pool: Pool,
  d: Delivery & { exhausted: boolean },
  signer: Signer,
  stop: AbortSignal,
  alert: CallbackAlert,
  send = pinned,
) {
  const result = d.exhausted
    ? deliveryResult(8, null, "LEASE_EXPIRED")
    : await deliver(d, signer, stop, send);
  if (!d.exhausted && !(await settleDelivery(pool, d, result, signer.kid))) return;
  if (result.status === "conflict_412" || result.status === "dead_letter")
    await alert({
      key: d.key,
      status: result.status,
      message:
        result.status === "conflict_412"
          ? conflictNotice
          : "外部回调投递失败，已转入死信，请人工核查。",
    });
}
export async function runExternalCallbacks(
  pool: Pool,
  org: string,
  signer: Signer,
  stop: AbortSignal,
  alert: CallbackAlert,
  warn: () => void,
) {
  while (!stop.aborted) {
    try {
      const d = await claimDelivery(pool, org, signer.kid);
      if (d) await processDelivery(pool, d, signer, stop, alert);
      else await abortableDelay(1000, stop);
    } catch {
      if (!stop.aborted) warn();
      await abortableDelay(2500, stop);
    }
  }
}
