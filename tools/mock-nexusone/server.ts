// Development only. No code from this directory is imported by any application.
import type { KeyObject } from "node:crypto";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  sign,
  verify,
} from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

type Data = Record<string, unknown>;
type Options = {
  torchlingKey?: KeyObject;
  torchlingKeys?: ReadonlyMap<string, KeyObject>;
  torchlingKid?: string;
  issuer?: string;
  kid?: string;
  nexusKey?: KeyObject;
};
type Faults = {
  staticFail?: boolean;
  simFail?: boolean;
  slowSimulation?: boolean;
  gpsDrift?: boolean;
  dupHit90d?: boolean;
  valuationLocked?: boolean;
};
const seconds = () => Math.floor(Date.now() / 1000);
const digest = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const id = (v: unknown): v is string => typeof v === "string" && /^[\w.:@-]{1,160}$/.test(v);
const etag = (v: unknown): v is string => typeof v === "string" && /^[^"'\p{Cc}]{1,64}$/u.test(v);
const object = (v: unknown): v is Data => !!v && typeof v === "object" && !Array.isArray(v);
function prechecked(v: unknown): boolean {
  return (
    !!v &&
    typeof v === "object" &&
    Object.entries(v).some(([key, value]) => key === "disclaimerPreChecked" || prechecked(value))
  );
}
function respond(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}
function verifyTool(req: IncomingMessage, keys: ReadonlyMap<string, KeyObject>) {
  const [head, body, sig, extra] =
    req.headers.authorization?.match(/^Bearer ([\w.-]+)$/)?.[1]?.split(".") ?? [];
  if (!head || !body || !sig || extra !== undefined) return;
  const header = JSON.parse(Buffer.from(head, "base64url").toString());
  const key = keys.get(header.kid);
  if (!key || !verify(null, Buffer.from(head + "." + body), key, Buffer.from(sig, "base64url")))
    return;
  const claims = JSON.parse(Buffer.from(body, "base64url").toString());
  const { iat, exp, sub, tenant, role, acl_epoch: epoch, jti } = claims;
  if (
    header.alg !== "EdDSA" ||
    header.typ !== "JWT" ||
    claims.iss !== "torchling" ||
    claims.aud !== "nexusone:tools" ||
    !Number.isInteger(iat) ||
    !Number.isInteger(exp) ||
    iat > seconds() + 10 ||
    exp <= seconds() ||
    exp <= iat ||
    exp - iat > 60 ||
    !id(jti) ||
    !id(tenant) ||
    !id(sub) ||
    !Number.isSafeInteger(epoch) ||
    epoch < 1 ||
    ![
      "public_user",
      "enterprise_readonly",
      "enterprise_member",
      "enterprise_admin",
      "station_ops_admin",
      "parttime_bd",
    ].includes(role) ||
    (role === "parttime_bd" && tenant !== "nx_pool_parttime") ||
    req.headers["x-ext-tenant-id"] !== tenant ||
    req.headers["x-ext-user-id"] !== sub ||
    req.headers["x-ext-role"] !== role ||
    req.headers["x-ext-acl-epoch"] !== String(epoch) ||
    !req.headers["x-trace-id"]
  )
    return;
  return { sub, tenant, role, epoch, jti, exp };
}
function verifyCallback(
  req: IncomingMessage,
  keys: ReadonlyMap<string, KeyObject>,
  path: string,
  raw: Buffer,
) {
  const h = req.headers,
    k = h["idempotency-key"],
    ts = h["x-torchling-timestamp"],
    sig = h["x-torchling-signature"],
    kid = h["x-torchling-key-id"],
    key = typeof kid === "string" ? keys.get(kid) : undefined;
  if (
    typeof k !== "string" ||
    !k.trim() ||
    typeof ts !== "string" ||
    !/^\d+$/.test(ts) ||
    Math.abs(Number(ts) - seconds()) > 60 ||
    !key ||
    typeof sig !== "string" ||
    !/^ed25519=[\w-]{86}$/.test(sig)
  )
    return;
  const signed = Buffer.from(["POST", path, ts, k, digest(raw)].join("\n"));
  return verify(null, signed, key, Buffer.from(sig.slice(8), "base64url")) ? k : undefined;
}
function mint(data: Data, key: KeyObject, options: Options) {
  const { ttl = 60, expired, tampered, ...overrides } = data;
  const iat = seconds() - (expired ? 120 : 0);
  const claims = {
    iss: options.issuer ?? "nx_mock",
    aud: "torchling:external-ai-org:v1",
    tenant: "nx_ent_daqing_01",
    sub: "nx_u_981234",
    acl_epoch: 1,
    role: "enterprise_member",
    scope: ["companion:chat"],
    allowed_objects: { projectIds: ["prj_8801"] },
    iat,
    exp: iat + Number(ttl),
    jti: randomUUID(),
    ...overrides,
  };
  const kid = options.kid ?? "nx_mock_k1";
  const part = encode({ alg: "EdDSA", typ: "JWT", kid }) + "." + encode(claims);
  const sig = sign(null, Buffer.from(part), key);
  if (tampered) sig[0] = (sig[0] ?? 0) ^ 1;
  return {
    jwt: part + "." + sig.toString("base64url"),
    claims,
    kid,
    publicKey: createPublicKey(key).export({ type: "spki", format: "pem" }),
  };
}

export function mockNexusOne(options: Options = {}) {
  const nexus = options.nexusKey ?? generateKeyPairSync("ed25519").privateKey;
  const key = options.torchlingKey,
    kid = options.torchlingKid ?? "torchling-test";
  const keys = new Map(options.torchlingKeys ?? (key ? [[kid, key]] : []));
  if (
    nexus.asymmetricKeyType !== "ed25519" ||
    [...keys.values()].some((k) => k.type !== "public" || k.asymmetricKeyType !== "ed25519")
  )
    throw Error("Ed25519 keys required");
  const epochs = new Map<string, number>(),
    versions = new Map<string, string>(),
    seen = new Map<string, number>();
  const projects = new Map([
    ["prj_8801", "nx_ent_daqing_01"],
    ["prj_A", "tenant_A"],
    ["prj_B", "tenant_B"],
  ]);
  const inbox = new Map<string, Data[]>(),
    deployments: Data[] = [];
  const receipts = new Map<string, { hash: string; reply: Data }>();
  const checks = new Map<string, string>(),
    sims = new Map<string, string>();
  const policies = new Map<string, string>(),
    rollback = new Map<
      string,
      { resource: string; station: string; old: string; version: string }
    >();
  let faults: Faults = {};
  const version = (resource: string) =>
    versions.get(resource) ?? (resource.startsWith("prj_") ? "DS06@R2" : "v3");
  const advance = (resource: string) => {
    const next = "rev_" + randomUUID();
    versions.set(resource, next);
    return next;
  };
  return createServer(async (req, res) => {
    const fail = (status: number, code: string) => respond(res, status, { code });
    const ok = (data: unknown) => respond(res, 200, data);
    try {
      if (!/^127\.0\.0\.1:\d+$/.test(req.headers.host ?? "") || req.headers.origin)
        return fail(403, "LOOPBACK_ONLY");
      const url = new URL(req.url ?? "/", "http://127.0.0.1"),
        path = url.pathname,
        post = req.method === "POST";
      if (!post && req.method !== "GET") return fail(405, "METHOD");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 5 * 1024 * 1024) return fail(413, "BODY_TOO_LARGE");
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks);
      const b: unknown = raw.length ? JSON.parse(raw.toString()) : {};
      if (!object(b) || prechecked(b)) return fail(400, "INVALID_BODY");
      if (path === "/__admin/mint-jwt" && post) return ok(mint(b, nexus, options));
      if (path === "/__admin/fault" && post) {
        if (b.reset === true) faults = {};
        for (const k of [
          "staticFail",
          "simFail",
          "slowSimulation",
          "gpsDrift",
          "dupHit90d",
          "valuationLocked",
        ] as const) {
          if (typeof b[k] === "boolean") faults[k] = b[k];
        }
        if (
          id(b.tenant) &&
          id(b.sub) &&
          typeof b.acl_epoch === "number" &&
          Number.isSafeInteger(b.acl_epoch)
        ) {
          const scope = JSON.stringify([b.tenant, b.sub]);
          epochs.set(scope, Math.max(epochs.get(scope) ?? 1, b.acl_epoch));
        }
        if (id(b.resourceId) && etag(b.resourceVersion))
          versions.set(b.resourceId, b.resourceVersion);
        if (id(b.projectId) && id(b.tenant)) projects.set(b.projectId, b.tenant);
        return ok({ ok: true, faults });
      }
      if (!post && path === "/__admin/inbox") return ok({ items: [...inbox.values()].flat() });
      if (!post && path === "/__admin/deployments")
        return ok({
          items: deployments,
          policies: Object.fromEntries(policies),
          versions: Object.fromEntries(versions),
        });
      if (!keys.size) return fail(503, "TORCHLING_PUBLIC_KEY_REQUIRED");
      if (path.startsWith("/api/callbacks/") && post) {
        const k = verifyCallback(req, keys, path, raw);
        if (!k) return fail(401, "INVALID_SIGNATURE");
        const tag = req.headers["if-match"];
        const hash = digest(JSON.stringify([path, tag, digest(raw)]));
        const existing = receipts.get(k);
        if (existing)
          return existing.hash === hash ? ok(existing.reply) : fail(409, "IDEMPOTENCY_KEY_REUSED");
        const ack = (reply: Data) => {
          receipts.set(k, { hash, reply });
          return ok(reply);
        };
        if (path === "/api/callbacks/ai-jobs/complete") {
          if (
            !id(b.jobId) ||
            k !== b.jobId + ":" + digest(raw) ||
            !id(b.extTenantId) ||
            !id(b.extUserId) ||
            !id(b.projectId)
          )
            return fail(400, "INVALID_RECEIPT");
          const group = JSON.stringify([b.extTenantId, b.extUserId, b.projectId]);
          inbox.set(group, [...(inbox.get(group) ?? []), b]);
          return ack({ received: true });
        }
        if (path === "/api/callbacks/microgrid/rollback") {
          const prior = typeof b.rollbackToken === "string" ? rollback.get(b.rollbackToken) : null;
          if (
            !prior ||
            prior.station !== b.stationId ||
            typeof b.reason !== "string" ||
            !b.reason.trim()
          )
            return fail(403, "INVALID_ROLLBACK");
          if (tag !== '"' + prior.version + '"' || version(prior.resource) !== prior.version)
            return fail(412, "PRECONDITION_FAILED");
          policies.set(prior.resource, prior.old);
          rollback.delete(String(b.rollbackToken));
          const resourceVersion = advance(prior.resource);
          deployments.push({
            action: "rollback",
            stationId: b.stationId,
            resourceId: prior.resource,
            resourceVersion,
            policy: prior.old,
          });
          return ack({ rolledBack: true, resourceVersion });
        }
        const grid = path === "/api/callbacks/microgrid/deploy";
        if (!grid && path !== "/api/callbacks/decisions/apply") return fail(404, "NOT_FOUND");
        const resource = b.resourceId;
        if (
          !id(resource) ||
          !id(b.decisionId) ||
          k !== (grid ? "microgrid:" : "decision:") + b.decisionId ||
          !id(b.approvedBy) ||
          b.approved !== true
        )
          return fail(400, "INVALID_CALLBACK");
        if (tag !== '"' + version(resource) + '"' || b.baseVersion !== version(resource))
          return fail(412, "PRECONDITION_FAILED");
        if (grid) {
          const { stationId, scriptBody, rollbackToken, simulationId, staticCheckId } = b;
          if (
            !id(stationId) ||
            !id(rollbackToken) ||
            !id(simulationId) ||
            !id(staticCheckId) ||
            typeof scriptBody !== "string" ||
            digest(scriptBody) !== b.scriptSha256 ||
            resource !== b.targetResourceId ||
            sims.get(simulationId) !==
              JSON.stringify([
                staticCheckId,
                b.extTenantId,
                b.extUserId,
                stationId,
                resource,
                b.baseVersion,
                b.scriptSha256,
                b.scriptLanguage,
                b.diffUnified,
              ])
          )
            return fail(400, "MICROGRID_GATE_INCOMPLETE");
          const old = policies.get(resource) ?? "previous_policy";
          const resourceVersion = advance(resource);
          rollback.set(rollbackToken, {
            resource,
            station: stationId,
            old,
            version: resourceVersion,
          });
          policies.set(resource, scriptBody);
          deployments.push({ ...b, action: "deploy", resourceVersion, previousPolicy: old });
          return ack({ deployed: true, resourceVersion });
        }
        const resourceVersion = advance(resource);
        deployments.push({ ...b, action: "apply", resourceVersion });
        return ack({ applied: true, resourceVersion });
      }

      const claims = verifyTool(req, keys);
      if (!claims) return fail(401, "INVALID_SIGNATURE");
      const { tenant, sub, role, epoch, jti, exp } = claims;
      for (const [token, expiry] of seen) if (expiry <= seconds()) seen.delete(token);
      if (seen.has(jti)) return fail(401, "REPLAY_DETECTED");
      seen.set(jti, exp);
      if (epoch < (epochs.get(JSON.stringify([tenant, sub])) ?? 1))
        return fail(401, "ACL_EPOCH_STALE");
      const project =
        path.match(/^\/api\/read\/projects\/([\w.:@-]+)$/)?.[1] ??
        (path === "/api/read/projects" ? url.searchParams.get("projectId") : null);
      if (project && !post) {
        if (projects.get(project) !== tenant || role === "station_ops_admin")
          return fail(403, "RESOURCE_OUT_OF_SCOPE");
        return ok({
          projectId: project,
          name: "示例光储项目",
          resourceVersion: version(project),
          ...(!faults.valuationLocked && ["enterprise_member", "enterprise_admin"].includes(role)
            ? { unlockedValuationRange: "100–120 万元" }
            : {}),
        });
      }
      if (post && path === "/api/tools/verify-site-evidence") {
        if (
          !id(b.projectId) ||
          (projects.get(b.projectId) !== tenant &&
            !(role === "parttime_bd" && b.projectId === "prj_8801"))
        )
          return fail(403, "RESOURCE_OUT_OF_SCOPE");
        if (
          !id(b.leadId) ||
          !id(b.attachmentId) ||
          typeof b.claimedLat !== "number" ||
          typeof b.claimedLng !== "number" ||
          Math.abs(b.claimedLat) > 90 ||
          Math.abs(b.claimedLng) > 180 ||
          !/^[a-f0-9]{64}$/i.test(String(b.imageSha256))
        )
          return fail(400, "INVALID_EVIDENCE");
        const distanceMeters = faults.gpsDrift
          ? 2500
          : Math.round(
              Math.hypot((b.claimedLat - 46.589) * 111320, (b.claimedLng - 125.103) * 76500),
            );
        const gpsValid = distanceMeters <= 200,
          dupHit90d = !!faults.dupHit90d;
        return ok({
          gpsValid,
          distanceMeters,
          exifTimestamp: new Date().toISOString(),
          dupHit90d,
          matchedRecordId: dupHit90d ? "lead_old_88" : null,
          confidence: gpsValid ? 0.96 : 0.1,
          flags: [...(gpsValid ? [] : ["GPS_DRIFT"]), ...(dupHit90d ? ["DUP_90D"] : [])],
        });
      }
      const slow = async () => {
        if (!faults.slowSimulation) return;
        const stop = new AbortController();
        res.once("close", () => stop.abort());
        await delay(40000, undefined, { signal: stop.signal });
      };
      if (post && path === "/api/tools/simulate" && b.steps === 35040) {
        if (
          !id(b.projectId) ||
          projects.get(b.projectId) !== tenant ||
          !["enterprise_member", "enterprise_admin"].includes(role)
        )
          return fail(403, "RESOURCE_OUT_OF_SCOPE");
        await slow();
        return ok({
          draftId: randomUUID(),
          schemaId: "nx.simulation_report.v1",
          schemaVersion: "1.0.0",
          applyMode: "memory_preview_only",
          summary: "全年 35,040 步仿真完成",
          data: { steps: 35040, metrics: { irr: 0.142 } },
        });
      }
      if (
        post &&
        ["/api/tools/microgrid/static-check", "/api/tools/microgrid/simulate"].includes(path)
      ) {
        if (role !== "station_ops_admin") return fail(403, "RESOURCE_OUT_OF_SCOPE");
        const {
          stationId,
          targetResourceId,
          baseVersion,
          scriptBody,
          scriptLanguage,
          diffUnified,
        } = b;
        if (
          !id(stationId) ||
          !id(targetResourceId) ||
          !etag(baseVersion) ||
          !id(scriptLanguage) ||
          typeof scriptBody !== "string" ||
          !scriptBody ||
          typeof diffUnified !== "string" ||
          !diffUnified
        )
          return fail(400, "INVALID_SCRIPT");
        const scriptSha256 = digest(scriptBody);
        const scope = [
          tenant,
          sub,
          stationId,
          targetResourceId,
          baseVersion,
          scriptSha256,
          scriptLanguage,
          diffUnified,
        ];
        if (path.endsWith("static-check")) {
          if (b.scriptSha256 !== undefined && b.scriptSha256 !== scriptSha256)
            return fail(400, "INVALID_HASH");
          const checkId = "chk_" + randomUUID(),
            pass = !faults.staticFail;
          if (pass) checks.set(checkId, JSON.stringify(scope));
          return ok({
            checkId,
            pass,
            scriptSha256,
            violations: pass ? [] : ["SOC_LOWER_LIMIT_BREACH"],
            checkedAt: new Date().toISOString(),
          });
        }
        const { checkId } = b;
        if (
          !id(checkId) ||
          b.scriptSha256 !== scriptSha256 ||
          checks.get(checkId) !== JSON.stringify(scope)
        )
          return fail(400, "MICROGRID_GATE_INCOMPLETE");
        await slow();
        const simId = "sim_" + randomUUID(),
          pass = !faults.simFail;
        if (pass) sims.set(simId, JSON.stringify([checkId, ...scope]));
        return ok({
          simId,
          checkId,
          scriptSha256,
          pass,
          riskLevel: pass ? "low" : "high",
          impactSummary: pass ? "仿真未见越限" : "逆功率越限",
          metrics: { reversePowerKw: pass ? 0 : 120 },
          simulatedAt: new Date().toISOString(),
        });
      }
      return fail(404, "NOT_FOUND");
    } catch {
      if (!res.destroyed && !res.headersSent) fail(400, "INVALID_REQUEST");
    }
  });
}
if (import.meta.main) {
  const env = process.env;
  const port = Number(env.MOCK_NEXUSONE_PORT ?? 59180);
  if (
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    [53134, 54134, 55434, 56134].includes(port)
  )
    throw Error("Invalid test port");
  const server = mockNexusOne({
    torchlingKid: env.MOCK_TORCHLING_KID,
    torchlingKey: env.MOCK_TORCHLING_PUBLIC_KEY
      ? createPublicKey(env.MOCK_TORCHLING_PUBLIC_KEY)
      : undefined,
    nexusKey: env.MOCK_NEXUSONE_PRIVATE_KEY
      ? createPrivateKey(env.MOCK_NEXUSONE_PRIVATE_KEY)
      : undefined,
    issuer: env.MOCK_NEXUSONE_ISSUER,
    kid: env.MOCK_NEXUSONE_KID,
  });
  server.listen(port, "127.0.0.1", () =>
    process.stdout.write("Mock NexusOne http://127.0.0.1:" + port + "\n"),
  );
}
