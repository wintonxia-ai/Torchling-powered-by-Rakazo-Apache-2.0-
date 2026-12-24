import { createHash, generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";
import {
  externalSigner,
  issueRollback,
  runMicrogridGates,
  sha256Text,
  signatureBytes,
  toolHeaders,
} from "@rakazo/adapters/external-ai-org";
import { conflictNotice, jwtClaims } from "@rakazo/contracts/external-ai-org";
import type { Delivery } from "@rakazo/db/external-ai-org";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mockNexusOne } from "../../../tools/mock-nexusone/server.js";
import { deliveryResult, signedDelivery } from "./external-callback-outbox.js";

const keys = generateKeyPairSync("ed25519"),
  signer = { kid: "torchling-test", key: keys.privateKey };
const fresh = generateKeyPairSync("ed25519");
const publicKeys = new Map([
  [signer.kid, keys.publicKey],
  ["fresh", fresh.publicKey],
]);
const ringKeys = [...publicKeys].map(([kid, key]) => ({
  kid,
  publicKey: key.export({ type: "spki", format: "pem" }).toString(),
}));
function selectSigner(activeKid: string, pair = keys, nextKid?: string) {
  const result = externalSigner({
    EXTERNAL_AI_SIGNING_KEY: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    EXTERNAL_AI_SIGNING_RING: JSON.stringify({ activeKid, nextKid, keys: ringKeys }),
  });
  if (!result) throw Error("Missing signer");
  return result;
}
const rotated = selectSigner("fresh", fresh);
const mock = mockNexusOne({ torchlingKeys: publicKeys });
let base: string;
beforeAll(async () => {
  await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
  const addr = mock.address();
  if (!addr || typeof addr === "string") throw Error("No mock port");
  base = "http://127.0.0.1:" + addr.port;
});
afterAll(() => {
  mock.closeAllConnections();
  mock.close();
});
const post = (path: string, data: unknown) =>
  fetch(base + path, { method: "POST", body: JSON.stringify(data) });
const fault = async (data: unknown) =>
  expect((await post("/__admin/fault", data)).status).toBe(200);
const claims = { tenant: "tenant_A", sub: "user", acl_epoch: 3, role: "enterprise_admin" } as const;
const auth = (role: "enterprise_readonly" | "enterprise_admin" = "enterprise_admin") =>
  toolHeaders({ ...claims, role }, signer, randomUUID());
const entry = { orgId: "org", clientId: "client", seq: "1", hosts: ["cb.example"], attempts: 1 };
const cb = "https://cb.example/api/callbacks";
const send = (d: Delivery, active = signer) => {
  const { url, headers, body } = signedDelivery(d, active);
  return fetch(base + url.pathname, { method: "POST", headers, body });
};
const script = {
  stationId: "station",
  targetResourceId: "control",
  baseVersion: "v3",
  scriptLanguage: "test",
  scriptBody: "test policy",
  diffUnified: "-old\n+test policy",
};
const tool = (name: string) => ({
  endpointUrl: "https://tools.example/api/tools/microgrid/" + name,
  allowedRoles: ["station_ops_admin"],
});
const config = {
  ...claims,
  sub: "tech",
  role: "station_ops_admin",
  hosts: ["tools.example"],
  stationId: script.stationId,
  targetResourceId: script.targetResourceId,
  baseVersion: "v3",
  microgrid_static_check: tool("static-check"),
  microgrid_simulate: tool("simulate"),
};
const gates = () =>
  runMicrogridGates(
    config,
    script,
    {
      signer,
      signal: AbortSignal.timeout(5000),
      send: async (url, signal, max, headers, body) => {
        const r = await fetch(base + url.pathname, { method: "POST", headers, body, signal });
        expect(r.ok).toBe(true);
        const data = Buffer.from(await r.arrayBuffer());
        expect(data.length).toBeLessThan(max);
        return data;
      },
    },
    async (r) => r,
  );
it("mints verifiable Ed25519 short-lived tickets with a reusable jti for replay tests", async () => {
  const jti = randomUUID();
  const r = await (await post("/__admin/mint-jwt", { ...claims, jti, ttl: 30 })).json();
  const [head, body, sig] = r.jwt.split(".");
  expect(
    verify(null, Buffer.from(head + "." + body), r.publicKey, Buffer.from(sig, "base64url")),
  ).toBe(true);
  expect(jwtClaims.parse(JSON.parse(Buffer.from(body, "base64url").toString())).jti).toBe(jti);
  expect(r.claims.exp - r.claims.iat).toBe(30);
});
it("binds read claims to the tenant, role, project and current epoch", async () => {
  const path = base + "/api/read/projects/prj_A";
  expect((await fetch(path)).status).toBe(401);
  expect((await fetch(base + "/api/read/projects/prj_B", { headers: auth() })).status).toBe(403);
  const readonly = await (await fetch(path, { headers: auth("enterprise_readonly") })).json();
  expect(Object.keys(readonly).sort()).toEqual(["name", "projectId", "resourceVersion"]);
  expect(await (await fetch(path, { headers: auth() })).json()).toHaveProperty(
    "unlockedValuationRange",
  );
  await fault({ valuationLocked: true });
  expect(await (await fetch(path, { headers: auth() })).json()).not.toHaveProperty(
    "unlockedValuationRange",
  );
  await fault({ reset: true, tenant: claims.tenant, sub: "stale", acl_epoch: 4 });
  const headers = toolHeaders({ ...claims, sub: "stale" }, signer, randomUUID());
  expect(await (await fetch(path, { headers })).json()).toMatchObject({ code: "ACL_EPOCH_STALE" });
});
it("reports GPS drift and a duplicate in the last 90 days", async () => {
  await fault({ gpsDrift: true, dupHit90d: true });
  const res = await fetch(base + "/api/tools/verify-site-evidence", {
    method: "POST",
    headers: auth(),
    body: JSON.stringify({
      projectId: "prj_A",
      leadId: "lead",
      attachmentId: "a",
      imageSha256: "a".repeat(64),
      claimedLat: 46.589,
      claimedLng: 125.103,
    }),
  });
  expect(await res.json()).toMatchObject({
    gpsValid: false,
    dupHit90d: true,
    matchedRecordId: "lead_old_88",
  });
  await fault({ reset: true });
});
it("stops on gate one and records gate two over-limit results", async () => {
  await fault({ staticFail: true });
  expect((await gates()).receipt).toMatchObject({
    check: { pass: false, violations: ["SOC_LOWER_LIMIT_BREACH"] },
    simulation: null,
  });
  await fault({ staticFail: false, simFail: true });
  expect((await gates()).receipt.simulation).toMatchObject({
    pass: false,
    metrics: { reversePowerKw: 120 },
  });
  await fault({ reset: true });
});
it("deduplicates signed job receipts and rejects modified bytes", async () => {
  const key = randomUUID();
  const d: Delivery = {
    ...entry,
    kind: "job_complete",
    key,
    url: cb + "/ai-jobs/complete",
    version: null,
    payload: {
      jobId: key,
      clientId: entry.clientId,
      extTenantId: claims.tenant,
      extUserId: claims.sub,
      projectId: "prj_A",
      sessionId: randomUUID(),
      baseVersion: "v3",
      status: "canceled",
      error: null,
      resultType: null,
      payload: null,
      completedAt: new Date().toISOString(),
    },
  };
  const { headers, body, url } = signedDelivery(d, signer);
  expect(
    (await fetch(base + url.pathname, { method: "POST", headers, body: body + " " })).status,
  ).toBe(401);
  for (const alg of ["HS256", "hmac-sha256", "none"]) {
    expect(
      (
        await fetch(base + url.pathname, {
          method: "POST",
          body,
          headers: {
            ...headers,
            "X-Torchling-Signature": headers["X-Torchling-Signature"].replace("ed25519", alg),
          },
        })
      ).status,
    ).toBe(401);
  }
  expect((await send(d, selectSigner(signer.kid, keys, "fresh"))).status).toBe(200);
  expect((await send(d, rotated)).status).toBe(200);
  expect((await (await fetch(base + "/__admin/inbox")).json()).items).toHaveLength(1);
});
const approved = (resourceId: string) => ({
  decisionId: randomUUID(),
  resourceId,
  baseVersion: "v3",
  approved: true,
  approvedBy: "human",
  eventId: randomUUID(),
  extTenantId: claims.tenant,
  extUserId: "tech",
});
it("stops at a real 412 without overwriting the new version", async () => {
  const payload = approved("lead");
  const d: Delivery = {
    ...entry,
    kind: "decision_writeback",
    url: cb + "/decisions/apply",
    version: "v3",
    key: payload.decisionId,
    payload,
  };
  await fault({ resourceId: "lead", resourceVersion: "v4" });
  expect(deliveryResult(1, (await send(d)).status)).toMatchObject({
    status: "conflict_412",
    delay: 0,
  });
  expect(conflictNotice).toContain("已停止自动回写");
  const next = approved("lead");
  expect(
    (
      await send({
        ...d,
        key: next.decisionId,
        version: "v4",
        payload: { ...next, baseVersion: "v4" },
      })
    ).status,
  ).toBe(200);
});
it("delivers the same rollback capability on retry and restores the previous policy", async () => {
  const { check, simulation } = await gates();
  const common = approved("control"),
    key = common.decisionId,
    proof = issueRollback(key);
  const payload = {
    ...common,
    ...script,
    scriptSha256: check.scriptSha256,
    staticCheckId: check.checkId,
    simulationId: simulation?.simId,
    rollbackNonce: proof.nonce,
    rollbackHash: proof.hash,
  };
  const d: Delivery = {
    ...entry,
    kind: "microgrid_deploy",
    key,
    version: "v3",
    url: cb + "/microgrid/deploy",
    payload,
  };
  const { headers, body } = signedDelivery(d, signer);
  expect(headers["If-Match"]).toBe('"v3"');
  expect(headers["Idempotency-Key"]).toBe("microgrid:" + key);
  const legacyToken = createHash("sha256")
    .update(
      sign(
        null,
        Buffer.from(JSON.stringify(["torchling:rollback:v1", key, proof.nonce])),
        signer.key,
      ),
    )
    .digest("base64url");
  const legacy = { ...d, payload: { ...payload, rollbackHash: sha256Text(legacyToken) } };
  expect(JSON.parse(signedDelivery(legacy, signer).body).rollbackToken).toBe(legacyToken);
  expect(() =>
    signedDelivery({ ...d, payload: { ...payload, rollbackHash: "0".repeat(64) } }, rotated),
  ).toThrow("INVALID_DEPLOYMENT");
  const retry = signedDelivery(d, rotated);
  expect(body).toBe(retry.body);
  expect(retry.headers["X-Torchling-Key-Id"]).toBe("fresh");
  const { rollbackToken } = JSON.parse(body);
  expect(sha256Text(rollbackToken)).toBe(proof.hash);
  expect(body).not.toContain("rollbackHash");
  expect(JSON.stringify(payload)).not.toContain(rollbackToken);
  const result = await (await send(d)).json();
  expect(result.deployed).toBe(true);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 4 * 3600000);
  expect(await (await send(d, rotated)).json()).toEqual(result);
  const path = "/api/callbacks/microgrid/rollback",
    ts = String(Math.floor(Date.now() / 1000));
  const rollback = (token: string) => {
    const id = randomUUID(),
      data = JSON.stringify({
        stationId: script.stationId,
        rollbackToken: token,
        reason: "operator request",
      });
    return fetch(base + path, {
      method: "POST",
      body: data,
      headers: {
        "Idempotency-Key": id,
        "If-Match": '"' + result.resourceVersion + '"',
        "X-Torchling-Timestamp": ts,
        "X-Torchling-Key-Id": rotated.kid,
        "X-Torchling-Signature":
          "ed25519=" +
          sign(null, signatureBytes(path, ts, id, data), rotated.key).toString("base64url"),
      },
    });
  };
  expect((await rollback("invalid")).status).toBe(403);
  expect((await rollback(rollbackToken)).status).toBe(200);
  const state = await (await fetch(base + "/__admin/deployments")).json();
  expect(state.policies.control).toBe("previous_policy");
  expect((await rollback(rollbackToken)).status).toBe(403);
  clock.mockRestore();
});
it("rejects private key mismatch, missing next keys and non-Ed25519 signers", () => {
  expect(() => selectSigner("fresh", keys)).toThrow("Invalid external key configuration");
  expect(() => selectSigner(signer.kid, keys, "unknown")).toThrow();
  const other = generateKeyPairSync("ed448");
  expect(() =>
    externalSigner({
      EXTERNAL_AI_SIGNING_KID: "bad",
      EXTERNAL_AI_SIGNING_KEY: other.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    }),
  ).toThrow();
  expect(() => mockNexusOne({ torchlingKeys: new Map([["bad", other.publicKey]]) })).toThrow();
});
