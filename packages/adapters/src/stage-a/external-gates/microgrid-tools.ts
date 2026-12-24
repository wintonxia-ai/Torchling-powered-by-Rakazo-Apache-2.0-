import { createHash, randomBytes, randomUUID, sign } from "node:crypto";
import type { GateReport } from "@rakazo/contracts/external-ai-org";
import {
  deploymentPayload,
  ExternalError,
  microgridScript,
  simulationResult,
  staticResult,
  toolConfig,
} from "@rakazo/contracts/external-ai-org";
import { z } from "zod";
import type { Signer } from "../composition/external-https.js";
import { allowedUrl, pinned, toolHeaders } from "../composition/external-https.js";

export const sha256Text = (text: string) => createHash("sha256").update(text).digest("hex");
type Config = z.infer<typeof toolConfig>;
type Script = z.infer<typeof microgridScript>;
type Transport = { signer: Signer; signal: AbortSignal; send?: typeof pinned };
const incomplete = () => new ExternalError(400, "MICROGRID_GATE_INCOMPLETE");
async function call(
  config: Config,
  id: "microgrid_static_check" | "microgrid_simulate",
  input: Script | Record<string, string>,
  io: Transport,
) {
  const endpoint = config[id];
  const url = allowedUrl(endpoint.endpointUrl, config.hosts);
  if (url.search || !endpoint.allowedRoles.includes(config.role))
    throw new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
  try {
    const data = await (io.send ?? pinned)(
      url,
      AbortSignal.any([io.signal, AbortSignal.timeout(endpoint.timeoutMs)]),
      256 * 1024,
      toolHeaders(config, io.signer, randomUUID()),
      JSON.stringify(input),
    );
    return JSON.parse(data.toString("utf8")) as unknown;
  } catch (err) {
    if (err instanceof ExternalError) throw err;
    throw new ExternalError(502, "TOOL_FAILED");
  }
}
export async function microgrid_static_check(config: Config, script: Script, io: Transport) {
  const result = staticResult.safeParse(await call(config, "microgrid_static_check", script, io));
  if (!result.success || result.data.scriptSha256 !== sha256Text(script.scriptBody))
    throw incomplete();
  return result.data;
}
export async function microgrid_simulate(
  config: Config,
  script: Script,
  check: GateReport["check"],
  io: Transport,
) {
  if (!check.pass || check.scriptSha256 !== sha256Text(script.scriptBody)) throw incomplete();
  const result = simulationResult.safeParse(
    await call(
      config,
      "microgrid_simulate",
      { ...script, checkId: check.checkId, scriptSha256: check.scriptSha256 },
      io,
    ),
  );
  if (
    !result.success ||
    result.data.checkId !== check.checkId ||
    result.data.scriptSha256 !== check.scriptSha256
  )
    throw incomplete();
  return result.data;
}
export async function runMicrogridGates<T>(
  raw: unknown,
  request: Script,
  io: Transport,
  persist: (r: GateReport) => Promise<T>,
) {
  const cfg = toolConfig.safeParse(raw);
  if (!cfg.success) throw new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
  const config = cfg.data,
    script = microgridScript.parse(request);
  if (
    script.stationId !== config.stationId ||
    script.targetResourceId !== config.targetResourceId ||
    script.baseVersion !== config.baseVersion
  )
    throw new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
  const check = await microgrid_static_check(config, script, io);
  let simulation: GateReport["simulation"] = null;
  if (check.pass) {
    try {
      simulation = await microgrid_simulate(config, script, check, io);
    } catch (err) {
      await persist({ script, check, simulation: null });
      throw err;
    }
  }
  const receipt = await persist({ script, check, simulation });
  return { receipt, check, simulation };
}

// The restricted nonce column is a capability secret. Never expose it in receipts or logs.
// A fresh 256-bit seed binds retries to one decision, independently of the transport key.
function rollbackCapability(id: string, nonce: string) {
  return createHash("sha256")
    .update(JSON.stringify(["rollback:v2", id, nonce]))
    .digest("base64url");
}

// Drain pre-upgrade deployments under their original active key before the first switch.
function legacyCapability(signer: Signer, id: string, nonce: string) {
  if (signer.key.asymmetricKeyType !== "ed25519") throw new Error("INVALID_KEY");
  return createHash("sha256")
    .update(
      sign(null, Buffer.from(JSON.stringify(["torchling:rollback:v1", id, nonce])), signer.key),
    )
    .digest("base64url");
}
export function issueRollback(id: string) {
  const nonce = randomBytes(32).toString("base64url");
  return { nonce, hash: sha256Text(rollbackCapability(id, nonce)) };
}
export function deploymentForWire(
  raw: unknown,
  signer: Signer,
  id: string,
  version: string | null,
) {
  const { rollbackNonce, rollbackHash, ...payload } = z
    .looseObject({
      rollbackNonce: z.string().regex(/^[\w-]{43}$/),
      rollbackHash: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .parse(raw);
  const candidate = rollbackCapability(id, rollbackNonce);
  const rollbackToken =
    sha256Text(candidate) === rollbackHash
      ? candidate
      : legacyCapability(signer, id, rollbackNonce);
  const result = deploymentPayload.parse({ ...payload, rollbackToken });
  if (
    result.decisionId !== id ||
    result.baseVersion !== version ||
    result.scriptSha256 !== sha256Text(result.scriptBody) ||
    sha256Text(rollbackToken) !== rollbackHash
  )
    throw new Error("INVALID_DEPLOYMENT");
  return result;
}
