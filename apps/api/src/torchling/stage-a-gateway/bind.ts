import { createHash, randomUUID } from "node:crypto";
import type { Scope } from "@rakazo/contracts/stage-a";
import { HarnessTargetSchema, IdSchema, isWriteMode } from "@rakazo/contracts/stage-a";
import type { Pool, PoolClient } from "@rakazo/db";
import {
  issuePair,
  liveSession,
  lockRuntimeTarget,
  nativeT23,
  profileDigest,
  RuntimeFailure,
  readProfile,
  requireBindingRole,
  requireHome,
  revokeRuntimeDevice,
  runtimeDigest,
  runtimeScope,
  saveProfile,
  tenantKeys,
} from "@rakazo/db/stage-a/runtime";
import { getLogger } from "@rakazo/logging";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { parseJson, readBoundedBody } from "../../http/http-body.js";
import type { Mount } from "../stage-a-composition/status.js";
import { transact } from "../stage-a-composition/status.js";
import { approvalRoute } from "./approval-routes.js";
import { botScope, catalog, ownedBots } from "./catalog.js";
import type { ReadonlyOperations } from "./operations.js";

const endpoint = "/api/v1/torchling/stage-a/runtime";
const keys = { botId: IdSchema, requestId: z.uuid(), expectedRevision: z.int().nonnegative() };
const preview = z.strictObject({ ...keys, target: HarnessTargetSchema.nullable() });
const unbind = z.strictObject({ ...keys, confirmationId: z.uuid() });
const commit = unbind
  .extend({
    target: HarnessTargetSchema,
    confirmFullAccess: z.literal(true).optional(),
    confirmWrite: z.literal(true).optional(),
  })
  .refine((i) => isWriteMode(i.target.permissionMode) === (i.confirmWrite === true))
  .refine((i) => (i.target.permissionMode === "full_access") === (i.confirmFullAccess === true));
type Input = z.infer<typeof preview> & {
  confirmationId?: string;
  confirmFullAccess?: true;
  confirmWrite?: true;
};
type Active = (deviceId: string) => { sessionId: string; connectionId: string } | undefined;
export async function bindRuntime(
  db: PoolClient,
  directory: Pool,
  home: Scope,
  session: string,
  input: Input,
  active: Active,
  fullAccess?: ReadonlyOperations["fullAccess"],
  writeRoute?: ReadonlyOperations["writeRoute"],
) {
  await requireBindingRole(db);
  const { botId, requestId, expectedRevision, target, confirmationId } = input;
  const scope = await transact(directory, home, (app) => botScope(app, home, botId)),
    args = [...tenantKeys(scope), botId];
  const { orgId: org, spaceId, userId } = scope;
  await runtimeScope(db, scope);
  if (
    (
      await db.query(
        `SELECT id FROM public.bots WHERE id=$1 AND "spaceId"=$2 AND "userId"=$3 AND "archivedAt" IS NULL FOR UPDATE`,
        [botId, spaceId, userId],
      )
    ).rowCount !== 1 ||
    (await transact(directory, scope, (app) => ownedBots(app, scope, botId))).length !== 1
  )
    throw new RuntimeFailure("FORBIDDEN");
  if (!(await liveSession(db, userId, session))) throw new RuntimeFailure("UNAUTHORIZED");
  const full = target?.permissionMode === "full_access";
  if (confirmationId && full !== (input.confirmFullAccess === true))
    throw new RuntimeFailure("CONFIRMATION_INVALID");
  const restricted = isWriteMode(target?.permissionMode);
  const writer = restricted && target ? writeRoute?.(scope, target) : undefined;
  if (restricted && (!writer || (confirmationId && !input.confirmWrite)))
    throw new RuntimeFailure("DIRECTORY_FORBIDDEN");
  const resolve = () => (full ? fullAccess?.(target.deviceId, target.agentId, scope) : undefined);
  const grant = resolve();
  if (full && !grant) throw new RuntimeFailure("DIRECTORY_FORBIDDEN");
  const coveredWork = async () => {
    if (!grant) return [];
    const { rows } = await db.query<{ id: string; state: string; lead_bot_id: string }>(
      `SELECT id,state,lead_bot_id FROM torchling_governance.work_orders
      WHERE org=$1 AND space_id=$2 AND (lead_bot_id=$3 OR default_bot_id=$3)
      AND showcase_archived_at IS NULL AND state<>'approved' ORDER BY id LIMIT 101`,
      [org, spaceId, botId],
    );
    if (
      rows.length > 100 ||
      rows.some(
        (w) =>
          w.lead_bot_id !== botId ||
          !["open", "returned"].includes(w.state) ||
          (grant.workId && grant.workId !== w.id),
      )
    )
      throw new RuntimeFailure("BINDING_IN_USE");
    return rows;
  };
  const work = await coveredWork();
  const risk = grant
    ? {
        fullAccessRef: grant.fullAccessRef,
        riskVersion: 1,
        rootAlias: "授权目录 · " + runtimeDigest({ alias: grant.rootRef }).slice(0, 8),
        workIds: work.map((w) => w.id),
      }
    : undefined;
  const sid = createHash("sha256").update(session).digest();
  const spec = JSON.stringify({
    spaceId,
    target,
    profileDigest: target ? profileDigest(target) : null,
    action: target ? "commit" : "unbind",
    ...(writer
      ? {
          writeProof: writer.write.bindingProof,
          connectionId: writer.peer.connectionId,
          factsDigest: writer.factsDigest,
        }
      : {}),
    ...(grant
      ? { risk, work, connectionId: grant.peer.connectionId, factsDigest: grant.factsDigest }
      : {}),
  });
  const params = [org, userId, requestId, botId, expectedRevision, sid, spec];
  const {
    rows: [ticket],
  } = await db.query(
    `SELECT confirmation,expires,result,expires>clock_timestamp() valid,
 (bot=$4 AND expected=$5 AND sid_hash=$6 AND target=$7::jsonb) matches
 FROM torchling_governance.harness_requests WHERE org=$1 AND uid=$2 AND request_id=$3 FOR UPDATE`,
    params,
  );
  if (ticket && !ticket.matches) throw new RuntimeFailure("REQUEST_CONFLICT");
  if (confirmationId && ticket?.confirmation !== confirmationId)
    throw new RuntimeFailure("CONFIRMATION_INVALID");
  if (ticket?.result) {
    if (!confirmationId) throw new RuntimeFailure("REQUEST_CONFLICT");
    return { ...ticket.result, replayed: true };
  }
  const {
    rows: [previous],
  } = await db.query(
    `SELECT id,device_id,binding_version,proof_ref,
 num_nonnulls(harness_host_id,harness_bot_id,instance_key,orca_bot_key)>0 AS legacy
 FROM torchling_governance.bot_device_binding WHERE org=$1 AND space_id=$2 AND user_id=$3 AND bot_id=$4 AND ends_at IS NULL FOR UPDATE`,
    args,
  );
  const {
    rows: [last],
  } = await db.query(
    `SELECT version,new_id FROM torchling_governance.device_binding_events
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND bot_id=$4 AND action<>'prepare-replace' ORDER BY version DESC LIMIT 1`,
    args,
  );
  if (
    Number(last?.version ?? 0) !== expectedRevision ||
    (previous?.id ?? null) !== (last?.new_id ?? null) ||
    (!previous && !target) ||
    expectedRevision === Number.MAX_SAFE_INTEGER
  )
    throw new RuntimeFailure("VERSION_CONFLICT");
  if (previous?.legacy && target) throw new RuntimeFailure("FORBIDDEN");
  // A terminal writer is independent of the trusted workspace/port release.
  // Plain reads only, while the bot and open binding are already locked.
  const requireReleasedRuns = async () => {
    const { rows } = await db.query(
      `SELECT 1 FROM torchling_governance.a_local_run
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND bot_id=$4
 AND (state NOT IN ('stopped','failed','completed') OR lock_released_at IS NULL) LIMIT 1`,
      args,
    );
    if (rows.length) throw new RuntimeFailure("BINDING_IN_USE");
  };
  await requireReleasedRuns();
  if (ticket && !ticket.valid) throw new RuntimeFailure("CONFIRMATION_INVALID");
  let before = null;
  if (previous) {
    const {
      rows: [old],
    } = await db.query(
      `SELECT name,'user_devices/'||id||'/'||extract(epoch FROM "createdAt")::text AS proof FROM public.user_devices WHERE id=$1 AND "userId"=$2`,
      [previous.device_id, userId],
    );
    if (!previous.legacy && previous.proof_ref !== old?.proof)
      throw new RuntimeFailure("FORBIDDEN");
    const stored = await readProfile(
      db,
      scope,
      botId,
      previous.id,
      previous.binding_version,
      previous.device_id,
    );
    before = {
      deviceId: previous.device_id,
      deviceName: old?.name ?? "旧版绑定",
      agentId: null,
      modelId: null,
      reasoningEffort: null,
      permissionMode: null,
      ...stored?.target,
    };
  }
  // A known binding may always be released after all writer locks have cleared.
  const confirmedPrior =
    previous &&
    isWriteMode(before?.permissionMode) &&
    (
      await db.query(
        "SELECT 1 FROM torchling_governance.harness_requests WHERE org=$1 AND uid=$2 AND bot=$3 AND target ? 'writeProof' AND result->>'bindingId'=$4 AND result->>'revision'=$5",
        [org, userId, botId, previous.id, String(previous.binding_version)],
      )
    ).rowCount === 1;
  const known =
    !previous ||
    (!previous.legacy &&
      (before?.permissionMode === "read_only" ||
        before?.permissionMode === "full_access" ||
        confirmedPrior));
  const readOnly = known && (!target || target.permissionMode === "read_only");
  const requireIdleWork = async () => {
    if (readOnly) return;
    if (writer && known) {
      const current = await db.query(
        "SELECT 1 FROM torchling_governance.work_orders WHERE org=$1 AND space_id=$2 AND lead_bot_id=$3 AND id=$4 AND state IN ('open','returned') AND showcase_archived_at IS NULL",
        [org, spaceId, botId, writer.workId],
      );
      if (current.rowCount !== 1) throw new RuntimeFailure("DIRECTORY_FORBIDDEN");
      return;
    }
    if (known && grant) {
      if (runtimeDigest(await coveredWork()) !== runtimeDigest(work))
        throw new RuntimeFailure("REQUEST_CONFLICT");
      return;
    }
    const { rows } = await db.query(
      `SELECT 1 FROM torchling_governance.work_orders
 WHERE org=$1 AND space_id=$2 AND (lead_bot_id=$3 OR default_bot_id=$3)
 AND showcase_archived_at IS NULL AND state<>'approved' LIMIT 1`,
      [org, spaceId, botId],
    );
    if (rows.length) throw new RuntimeFailure("BINDING_IN_USE");
  };
  await requireIdleWork();
  const peer = target ? active(target.deviceId) : undefined;
  const paired = target ? await lockRuntimeTarget(db, home, target, peer) : null;
  await runtimeScope(db, scope);
  const fresh = () => {
    if (writer && target) {
      const live = writeRoute?.(scope, target);
      if (
        !paired ||
        !live ||
        live.peer !== writer.peer ||
        peer?.connectionId !== live.peer.connectionId ||
        live.write.bindingProof !== writer.write.bindingProof ||
        live.factsDigest !== writer.factsDigest ||
        runtimeDigest(paired.facts) !== writer.factsDigest
      )
        throw new RuntimeFailure("DIRECTORY_FORBIDDEN");
    }
    if (grant) {
      const live = resolve();
      if (
        !paired ||
        !live ||
        grant.peer.connectionId !== peer?.connectionId ||
        live.peer !== grant.peer ||
        live.fullAccessRef !== grant.fullAccessRef ||
        live.factsDigest !== grant.factsDigest ||
        runtimeDigest(paired.facts) !== grant.factsDigest
      )
        throw new RuntimeFailure("DIRECTORY_FORBIDDEN");
    }
    if (target && (!peer || active(target.deviceId)?.connectionId !== peer.connectionId))
      throw new RuntimeFailure("NODE_OFFLINE");
  };
  fresh();
  if (!confirmationId) {
    const row =
      ticket ??
      (
        await db.query(
          `INSERT INTO torchling_governance.harness_requests(org,uid,request_id,bot,expected,sid_hash,target)
 VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT DO NOTHING RETURNING confirmation,expires`,
          params,
        )
      ).rows[0];
    if (!row) throw new RuntimeFailure("REQUEST_CONFLICT");
    return {
      confirmationId: row.confirmation,
      expiresAt: grant
        ? new Date(Math.min(Date.parse(grant.expiresAt), new Date(row.expires).getTime()))
        : row.expires,
      action: target ? (previous ? "replace" : "bind") : "unbind",
      before,
      after: target ? { ...target, deviceName: paired?.deviceName } : null,
      ...risk,
      ...(writer
        ? {
            writeProof: writer.write.bindingProof,
            worktreeRef: writer.write.isolation.worktreeRef,
            workIds: [writer.workId],
          }
        : {}),
      activeWorkCount: writer ? 1 : work.length,
      blockingRuns: [],
    };
  }
  const result = {
    botId,
    bindingId: null as string | null,
    revision: expectedRevision + 1,
    result: target ? (previous ? "replaced" : "bound") : "unbound",
    replayed: false,
  };
  const identity = (id: string, proofRef: string) => ({
    deviceId: id,
    installationId: id,
    accountRef: userId,
    engines: [],
    proofRef,
  });
  await nativeT23(
    db,
    {
      tenant: { org, spaceId, userId },
      sessionDigest: sid,
      alreadyLocked: true,
      allowLegacyUnbind: true,
      async authorize() {
        fresh();
      },
      async currentProof(proof) {
        if (!previous || previous.proof_ref !== proof) throw new RuntimeFailure("VERSION_CONFLICT");
        return identity(previous.device_id, proof);
      },
      async pairing(device) {
        if (!paired || target?.deviceId !== device) throw new RuntimeFailure("FORBIDDEN");
        return identity(device, paired.proofRef);
      },
      async pending() {
        await requireReleasedRuns();
        await requireIdleWork();
        return [];
      },
      async prepare() {
        throw new RuntimeFailure("CONFIRMATION_INVALID");
      },
      async consumeConfirmation(_, id) {
        fresh();
        const used = await db.query(
          `UPDATE torchling_governance.harness_requests SET expires=clock_timestamp()
 WHERE org=$1 AND uid=$2 AND request_id=$3 AND bot=$4 AND expected=$5 AND sid_hash=$6 AND target=$7::jsonb AND confirmation=$8 AND expires>clock_timestamp() AND result IS NULL`,
          [...params, id],
        );
        if (used.rowCount !== 1) throw new RuntimeFailure("CONFIRMATION_INVALID");
      },
      async saveProfile(id, version, device) {
        if (!target || target.deviceId !== device) throw new RuntimeFailure("REQUEST_CONFLICT");
        await saveProfile(db, scope, botId, id, version, target, grant?.fullAccessRef);
        result.bindingId = id;
      },
      async invalidateTicketsAndDelayed() {
        await db.query(
          `UPDATE torchling_governance.harness_requests SET expires=clock_timestamp() WHERE org=$1 AND uid=$2 AND bot=$3 AND request_id<>$4 AND result IS NULL`,
          [org, userId, botId, requestId],
        );
        const saved = await db.query(
          `UPDATE torchling_governance.harness_requests SET result=$4::jsonb WHERE org=$1 AND uid=$2 AND request_id=$3 AND result IS NULL`,
          [org, userId, requestId, JSON.stringify(result)],
        );
        if (saved.rowCount !== 1) throw new RuntimeFailure("REQUEST_CONFLICT");
        fresh();
      },
    },
    { botId, deviceId: target?.deviceId ?? null, requestId, revision: String(expectedRevision) },
    confirmationId,
  );
  return result;
}
export function mountRuntime(app: Hono, m: Mount) {
  const { native, nativeDb } = m.live;
  async function route(c: Context) {
    c.header("Cache-Control", "no-store");
    const req = c.req.raw;
    let audit: { requestId: string; stage: string; scopeRef: string } | undefined;
    try {
      if (!req.headers.get("cookie")) throw new RuntimeFailure("UNAUTHORIZED");
      if (
        new URL(req.url).search ||
        req.headers.has("authorization") ||
        (req.method === "POST" && req.headers.get("origin") !== m.origin)
      )
        throw new RuntimeFailure("FORBIDDEN");
      const session = await m.session(req);
      if (!session) throw new RuntimeFailure("UNAUTHORIZED");
      const { userId, spaceId } = session.actor;
      if (req.headers.get("x-rakazo-space-id") !== spaceId) throw new RuntimeFailure("FORBIDDEN");
      const s: Scope = {
        orgId: m.org,
        userId,
        spaceId,
        channel: "local",
        threadId: "runtime",
        botId: "directory",
      };
      const active = (id: string) => {
        const slot = native?.find(id);
        return slot?.gateway.online() &&
          slot.peer.scope.spaceId === spaceId &&
          slot.peer.userId === userId
          ? slot.peer
          : undefined;
      };
      const view = () =>
        catalog(
          m.pool,
          s,
          session.sessionId,
          nativeDb,
          (id, sid) => active(id)?.sessionId === sid,
          !!native,
          native?.policy,
          native?.admitted,
          native?.operations?.fullAccess?.bind(native.operations),
        );
      if (c.req.path === endpoint + "/approvals/decide") {
        if (!nativeDb || !native?.operations) throw new RuntimeFailure("RUNTIME_UNAVAILABLE");
        return c.json(await approvalRoute(req, s, nativeDb, session.sessionId, native.operations));
      }
      if (req.method === "GET") {
        const data = await view();
        const pending = native?.operations?.approvals?.list(s) ?? [];
        return c.json(
          data.canMutate && pending.length
            ? { ...data, approvals: pending.map((card) => ({ card, digest: runtimeDigest(card) })) }
            : data,
        );
      }
      if (!native || !nativeDb) throw new RuntimeFailure("RUNTIME_UNAVAILABLE");
      if (c.req.path === `${endpoint}/runs/cancel-subagent`) {
        if (
          !native.operations ||
          req.method !== "POST" ||
          req.headers.get("content-type")?.split(";")[0] !== "application/json"
        )
          throw new RuntimeFailure("FORBIDDEN");
        const { runId, subagentId } = z
          .strictObject({ runId: IdSchema, subagentId: IdSchema })
          .parse(parseJson((await readBoundedBody(req, 4096)) ?? "{}"));
        await native.operations.replies.cancel(userId, spaceId, runId, subagentId);
        return c.json({ ok: true });
      }
      await transact(m.pool, s, (db) => requireHome(db, s));
      const raw = await readBoundedBody(req, 4096);
      if (raw && req.headers.get("content-type")?.split(";")[0] !== "application/json")
        throw new RuntimeFailure("FORBIDDEN");
      const body = raw ? parseJson(raw) : {};
      const op = c.req.path.slice(endpoint.length);
      if (op === "/nodes/pair-token") {
        const { nodeKind, label } = z
          .strictObject({
            nodeKind: z.enum(["local", "remote"]),
            label: z
              .string()
              .trim()
              .max(128)
              .regex(/^[^\p{Cc}]*$/u)
              .default(""),
          })
          .parse(body);
        const origin = new URL(m.origin);
        if (
          !(native.loopback === m.origin && nodeKind === "local") &&
          (origin.protocol !== "https:" ||
            origin.origin !== m.origin ||
            !/^https:\/\/[a-zA-Z0-9.:[\]-]+$/.test(m.origin))
        )
          throw new RuntimeFailure("RUNTIME_UNAVAILABLE");
        const value = await transact(m.pool, s, (db) =>
          issuePair(db, s, session.sessionId, nodeKind, label),
        );
        native.changed(userId);
        return c.json({
          pairCode: value.code,
          expiresAt: value.expiresAt,
          command: `torchling-runtime pair --server ${m.origin}`,
        });
      }
      if (op.startsWith("/bindings/")) {
        const meta = z
          .object({
            requestId: z.uuid(),
            botId: IdSchema,
            target: z.object({ permissionMode: z.literal("full_access") }),
          })
          .safeParse(body);
        if (meta.success)
          audit = {
            requestId: meta.data.requestId,
            stage: op === "/bindings/commit" ? "commit" : "preview",
            scopeRef: runtimeDigest({ org: m.org, userId, spaceId, botId: meta.data.botId }),
          };
        let input: Input;
        if (op === "/bindings/preview") input = preview.parse(body);
        else if (op === "/bindings/commit") input = commit.parse(body);
        else if (op === "/bindings/unbind") input = { ...unbind.parse(body), target: null };
        else throw new RuntimeFailure("FORBIDDEN");
        if (
          input.target &&
          (!native.admitted(input.target.deviceId, input.target.agentId, input.target) ||
            !native.find(input.target.deviceId)?.gateway.readyForDispatch(true) ||
            (!["read_only", "full_access"].includes(input.target.permissionMode) &&
              !isWriteMode(input.target.permissionMode)))
        )
          throw new RuntimeFailure("AGENT_NOT_DISPATCHABLE");
        const result = await transact(nativeDb, s, (db) =>
          bindRuntime(
            db,
            m.pool,
            s,
            session.sessionId,
            input,
            (id) =>
              input.target &&
              native.admitted(id, input.target.agentId, input.target) &&
              native.find(id)?.gateway.readyForDispatch(true)
                ? active(id)
                : undefined,
            native.operations?.fullAccess?.bind(native.operations),
            native.operations?.writeRoute?.bind(native.operations),
          ),
        );
        if (audit) getLogger().info("runtime.binding", { ...audit, result: "allowed" });
        if (input.confirmationId) native.changed(userId);
        return c.json(result);
      }
      const deviceId = IdSchema.parse(c.req.param("deviceId"));
      if (c.req.param("action") === "probe") {
        z.strictObject({}).parse(body);
        if (!active(deviceId)) throw new RuntimeFailure("NODE_OFFLINE");
        const probeRequestId = randomUUID();
        const unchanged = await native.requestProbe(deviceId, probeRequestId);
        const node = (await view()).nodes.find((n) => n.deviceId === deviceId);
        if (!node) throw new RuntimeFailure("FORBIDDEN");
        return c.json({
          deviceId,
          probeRequestId,
          unchanged,
          lastCapabilitiesAt: node.lastCapabilitiesAt,
          capabilitiesFresh: node.capabilitiesFresh,
          node,
        });
      }
      if (c.req.param("action") === "toggle") {
        const { enabled } = z.strictObject({ enabled: z.boolean() }).parse(body);
        const result = await transact(m.pool, s, (db) =>
          db.query(
            `UPDATE torchling_governance.a_runtime_nodes n SET enabled=$5,updated_at=clock_timestamp()
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND device_id=$4 AND EXISTS(SELECT FROM public.user_devices d WHERE d.id=n.device_id AND d."userId"=$3 AND d."revokedAt" IS NULL)
 RETURNING updated_at`,
            [...tenantKeys(s), deviceId, enabled],
          ),
        );
        if (!result.rowCount) throw new RuntimeFailure("FORBIDDEN");
        native.changed(userId);
        if (!enabled) native.disable(deviceId);
        return c.json({ deviceId, enabled, updatedAt: result.rows[0].updated_at });
      }
      if (c.req.param("action") === "revoke") {
        z.strictObject({ confirmation: z.literal(true) }).parse(body);
        await transact(nativeDb, s, async (db) => {
          await requireBindingRole(db);
          await revokeRuntimeDevice(db, s, deviceId);
        });
        native.disconnectDevice(deviceId);
        native.changed(userId);
        return c.json({ deviceId, revoked: true, disconnected: !native.find(deviceId) });
      }
      throw new RuntimeFailure("FORBIDDEN");
    } catch (error) {
      const failure =
        error instanceof RuntimeFailure
          ? error
          : new RuntimeFailure(
              error instanceof z.ZodError ? "REQUEST_CONFLICT" : "RUNTIME_UNAVAILABLE",
            );
      if (audit)
        getLogger().warn("runtime.binding", { ...audit, result: "denied", reason: failure.code });
      return c.json(failure.body(), failure.status);
    }
  }
  app.get(endpoint, route);

  app.post(endpoint + "/approvals/decide", route);
  for (const path of [
    "/nodes/pair-token",
    "/nodes/:deviceId/:action",
    "/bindings/:action",
    "/runs/cancel-subagent",
  ])
    app.post(endpoint + path, route);
}
