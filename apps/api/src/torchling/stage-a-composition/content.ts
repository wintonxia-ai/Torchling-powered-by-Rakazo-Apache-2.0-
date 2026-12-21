import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { checkAction, digest, membership, reference } from "@rakazo/adapters/stage-a";
import type { ExecutionContext, StageATx } from "@rakazo/contracts/stage-a";
import { ExecutionContextSchema, sameRef } from "@rakazo/contracts/stage-a";
import type { AccessFacts } from "@rakazo/db";
import { append } from "@rakazo/db/stage-a";
import type { Hono } from "hono";
import { accessRoutes } from "../../routes/stage-a/access/access.js";
import { reject } from "../../routes/torchling-customer/http.js";
import type { Mount } from "./status.js";
import { transact } from "./status.js";

// This endpoint issues an access receipt. Only the confirmation endpoint can mutate a charter or a member.
export function mountContent(app: Hono, m: Mount) {
  const pending = new AsyncLocalStorage<{
    tx: StageATx;
    ctx: ExecutionContext;
    facts: AccessFacts;
  }>();
  app.route(
    "/",
    accessRoutes(m.origin, m.session, {
      ports: {
        async resolveExecutionContext(scope, trace, signal) {
          signal.throwIfAborted();
          const current = pending.getStore();
          if (!current || digest([scope, trace]) !== digest([current.ctx.scope, current.ctx.trace]))
            reject("FORBIDDEN");
          return current.ctx;
        },
        async checkAction(ctx, effect, tx, signal) {
          signal.throwIfAborted();
          const current = pending.getStore();
          if (!current || current.tx !== tx || current.ctx !== ctx) reject("FORBIDDEN");
          return checkAction({ ...ctx, actorMode: "delegate" }, effect, current.facts);
        },
      },
      async transaction(session, input, run) {
        const { userId, spaceId } = session.actor;
        const orgId = m.org,
          { target, operationId } = input;
        const command = input.input[0]?.body;
        if (input.input.length !== 1 || (command !== "read" && command !== "write"))
          reject("INVALID_REQUEST");
        const base = {
          orgId,
          spaceId,
          userId,
          botId: "workspace",
          threadId: "access",
          channel: "native" as const,
        };
        return transact(m.pool, base, async (db) => {
          // Lock only metadata. The client-supplied object, digest, revision and domain give no authority.
          const row = (
            await db.query(
              `select a.id::text,a.space_id,a.is_default,a.owner_id,a.leader,a.revision,a.member_revision
from torchling_governance.ai_organizations a
where a.org=$1 and a.space_id=$2 and a.owner_id=$3 and a.id::text=$4
for share of a`,
              [orgId, spaceId, userId, target.id],
            )
          ).rows[0];
          if (!row) reject("FORBIDDEN");
          const known = reference(row.id, String(row.revision), [
            orgId,
            spaceId,
            row.id,
            row.leader,
            row.revision,
            row.member_revision,
          ]);
          if (!sameRef(known, target)) reject("FORBIDDEN");
          const scope = { ...base, botId: row.leader, threadId: row.id };
          const actor = await membership(
            {
              pool: m.pool,
              org: orgId,
              key: m.live.key,
              signal: m.live.signal,
              caller: async () => session,
            },
            db,
            scope,
          );
          const link = await db.query(
            `select 1 from torchling_governance.ai_org_members am join public.bots b on b.id=am.bot
where am.ai_org=$1::uuid and b."spaceId"=$2 and b."userId"=$3 and b.id=$4 and b."archivedAt" is null for share of b`,
            [row.id, spaceId, userId, row.leader],
          );
          const gate = (
            await db.query(
              "select kind,seq::text from torchling_governance.a_event where stream_id=$1 and org=$2 and space_id=$3 and recipient_ref=$4 order by seq desc limit 1",
              [`access:conversation:${userId}`, orgId, spaceId, userId],
            )
          ).rows[0];
          const epoch = gate?.seq ?? "0",
            enabled =
              actor.space_role === "owner" &&
              !!actor.policy &&
              link.rowCount === 1 &&
              gate?.kind !== "conversation-revoked";
          const identity = reference(userId, epoch, [
            userId,
            actor.role,
            actor.space_role,
            actor.policy,
          ]);
          const requestId = randomUUID(),
            trace = {
              requestId,
              messageId: operationId,
              turnId: operationId,
              stepId: operationId,
              runId: operationId,
              inferenceId: randomUUID(),
            };
          const validUntil = new Date(Date.now() + 15000).toISOString();
          const effect = {
            operationId,
            action: command,
            target: known,
            count: 1,
            bytes: Buffer.byteLength(JSON.stringify(input.input)),
            contentDigest: digest(input.input),
            reversible: command === "read",
          };
          const grant = { orgId, spaceId, action: command, target: known, validUntil };
          const facts: AccessFacts = {
            scope,
            identity,
            actorMode: "delegate",
            membership: actor.role,
            governance: "ordinary",
            space: "ai",
            owner: row.owner_id,
            member: enabled,
            audience: enabled,
            participant: enabled,
            access: ["read"],
            domain: "conversation",
            epoch,
            revoked: [],
            enabled,
            prohibited: !enabled,
            appointments: [],
            policyRev: known.rev,
            object: { orgId, spaceId, ref: known, allowed: enabled },
            grants: [
              { ...grant, source: "bot", subject: scope.botId },
              { ...grant, source: "person", subject: userId },
            ],
            dependencies: [],
            delegateDisk: false,
            terminal: false,
            validUntil,
            classification: effect,
            confirmation: {
              enterprise: actor.policy?.mode,
              ask: command !== "read",
              exempt: false,
              required: [],
              review: enabled ? "safe" : "deny",
              reviewer: userId,
            },
          };
          const subject = {
            v: 1 as const,
            trace,
            scope,
            identity,
            position: null,
            purpose: "chat" as const,
            basis: [known],
            requiredEvidence: [],
            skills: [],
            eligibleModels: [],
            selectedPath: "conversation" as const,
            rootId: operationId,
            ancestors: [],
            authEpoch: epoch,
          };
          const permission = checkAction({ ...subject, actorMode: "delegate" }, effect, facts);
          if (!permission.allowed) reject("FORBIDDEN");
          const ctx = ExecutionContextSchema.parse({ ...subject, permission });
          const tx = Object.freeze({}) as StageATx;
          return pending.run({ tx, ctx, facts }, () =>
            run({
              tx,
              scope,
              trace,
              effect,
              organization: { owner: row.owner_id, kind: row.is_default ? "default" : "custom" },
              async commit() {
                const stream = `profile:${row.id}`;
                await db.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
                  JSON.stringify([orgId, spaceId, stream]),
                ]);
                const existing = (
                  await db.query(
                    "select event_id,digest from torchling_governance.a_event where org=$1 and space_id=$2 and actor=$3 and stream_id=$4 and operation_id=$5 and kind='profile-read'",
                    [orgId, spaceId, userId, stream, operationId],
                  )
                ).rows[0];
                if (existing && existing.digest !== known.digest) reject("CONFLICT");
                const receipt =
                  existing ?? (await append(db, scope, stream, operationId, "profile-read", known));
                return { id: receipt.event_id };
              },
            }),
          );
        });
      },
    }),
  );
}
