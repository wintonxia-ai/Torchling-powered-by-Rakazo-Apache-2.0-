import { createHash, randomUUID } from "node:crypto";
import { externalBotClass, PRIVATE_BOT_EXTERNAL_DISABLED } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Scope } from "@rakazo/core/node/torchlink-assertion";
import { configuration } from "@rakazo/core/node/torchlink-assertion";
import type { PoolClient } from "pg";
import type { Prisma } from "../database/client.js";
import { companyWorkspaceOrg } from "../spaces/company-workspace.js";

type Actor = { spaceId: string; userId: string };
type Lifecycle = Actor & {
  botId: string;
  orgId?: string;
  actorRole?: Scope["role"];
  action: "create" | "archive" | "issue_cert" | "ensure_or_retry";
};
type Tx = Prisma.TransactionClient;
interface Executor {
  $queryRaw<T>(sql: TemplateStringsArray, ...values: unknown[]): Promise<T>;
  $executeRaw(sql: TemplateStringsArray, ...values: unknown[]): Promise<number>;
}
type Action = "provision" | "approve" | "issue_cert" | "stop_and_handover";
type Binding = {
  sync_state: string;
  torchlink_bot_id: string | null;
  certificate_fingerprint: string | null;
  certificate_serial: string | null;
};

function enabled() {
  const config = configuration(process.env);
  return typeof config !== "string" && config.signingKey.alg === "EdDSA";
}

async function membership(db: Pick<Executor, "$queryRaw">, actor: Actor, orgId: string) {
  const [row] = await db.$queryRaw<{ role: Scope["role"] }[]>`
    SELECT m.role FROM public.member m
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    JOIN public.spaces s ON s."organizationId"=m."organizationId" AND s.id=${actor.spaceId}
    WHERE m."organizationId"=${orgId} AND m."userId"=${actor.userId}
      AND m.role IN ('owner','admin','member')
      AND current_setting('app.user_id',true)=${actor.userId}
      AND current_setting('app.space_id',true)=${actor.spaceId}
      AND current_setting('app.rls_bypass',true)='off'`;
  if (!row) throw new Error("Missing TorchLink tenant membership");
  return row.role;
}

export async function torchLinkArchiveScope(db: Pick<Tx, "$queryRaw">, actor: Actor) {
  if (!enabled()) return;
  const orgId = companyWorkspaceOrg();
  if (!orgId) return;
  return { orgId, actorRole: await membership(db, actor, orgId) };
}

export function enqueueBotTorchLinkLifecycle(
  tx: Tx,
  input: Lifecycle & { action: "ensure_or_retry" },
): Promise<Awaited<ReturnType<typeof enqueue>> | undefined>;
export function enqueueBotTorchLinkLifecycle(tx: Tx, input: Lifecycle): Promise<undefined>;
export async function enqueueBotTorchLinkLifecycle(tx: Tx, input: Lifecycle) {
  const orgId = input.orgId ?? companyWorkspaceOrg();
  if (!orgId) return;
  if (input.action === "archive") {
    const { spaceId, botId } = input;
    await tx.$executeRaw`SELECT pg_notify('a_live_meeting_revoke',${JSON.stringify({ orgId, spaceId, botId, reason: "archive" })}) WHERE EXISTS
    (SELECT FROM public.bots WHERE id=${botId} AND "spaceId"=${spaceId} AND "archivedAt" IS NOT NULL)`;
  }
  if (!enabled()) return;
  const result = await enqueue(tx, input, orgId);
  if (input.action === "ensure_or_retry") return result;
}

// Caller owns the transaction. Only tagged SQL literals are joined. Values
// stay separate parameters for both drivers, including JSON and identifiers.
export async function enqueueBotTorchLinkLifecycleOnClient(
  client: PoolClient,
  input: Lifecycle & { orgId: string },
) {
  const query = (parts: TemplateStringsArray, values: unknown[]) =>
    client.query(
      parts.reduce((sql, part, i) => sql + "$" + i + part),
      values,
    );
  return enqueue(
    {
      async $queryRaw<T>(parts: TemplateStringsArray, ...values: unknown[]) {
        return (await query(parts, values)).rows as T;
      },
      async $executeRaw(parts, ...values) {
        return (await query(parts, values)).rowCount ?? 0;
      },
    },
    input,
    input.orgId,
  );
}

async function enqueue(tx: Executor, input: Lifecycle, orgId: string) {
  const { botId, spaceId, userId, action } = input;
  const role = await membership(tx, input, orgId);
  if (input.actorRole && role !== input.actorRole) throw new Error("TorchLink membership changed");
  const manager = role === "owner" || role === "admin";
  if (action === "ensure_or_retry" && !manager) throw new Error("MANAGER_REQUIRED");
  if (action === "issue_cert" && !manager) throw new Error("Manager role required");
  const [previous] = await tx.$queryRaw<
    { org: string | null }[]
  >`SELECT current_setting('app.org_id',true) AS org`;
  if (previous?.org && previous.org !== orgId) throw new Error("TorchLink organization mismatch");
  await tx.$executeRaw`SELECT set_config('app.org_id',${orgId},true)`;
  if (action !== "archive") {
    const [identity] = await tx.$queryRaw<
      { kind: string }[]
    >`SELECT torchling_governance.external_bot_class(
      ${orgId},${spaceId},${userId},${botId}) AS kind`;
    if (!externalBotClass.safeParse(identity?.kind).success) {
      await tx.$executeRaw`SELECT set_config('app.org_id',${previous?.org ?? ""},true)`;
      // Creation is an automatic hook inside native bot provisioning. Keep the
      // private bot, but never create a binding or queue outbound work for it.
      if (action === "create") return { idempotent: true, syncState: undefined, queuedActions: [] };
      // The existing provision endpoint translates MANAGER_REQUIRED to HTTP 403.
      throw new ClientError(
        "FORBIDDEN",
        action === "ensure_or_retry" ? "MANAGER_REQUIRED" : "此 Bot 未开通对外身份",
        PRIVATE_BOT_EXTERNAL_DISABLED,
      );
    }
  }
  const queuedActions: Action[] = [];
  let syncState: string | undefined;
  async function append(kind: Action, body: object) {
    queuedActions.push(kind);
    const payload = JSON.stringify(body);
    const digest = createHash("sha256").update(payload).digest("hex");
    await tx.$executeRaw`INSERT INTO torchling_governance.a_bot_external_outbox
      (event_id,org_id,space_id,host_bot_id,external_bot_id,actor_user_id,actor_role,action,payload_jsonb,payload_digest,max_attempts)
      VALUES (${randomUUID()}::uuid,${orgId},${spaceId},${botId},${botId},${userId},${role},${kind},${payload}::jsonb,${digest},12)`;
  }
  async function provision(name: string) {
    const domain = process.env.TORCHLINK_BOT_MAIL_DOMAIN?.trim().toLowerCase() || "torchling.com";
    const mailbox =
      "bot-" + createHash("sha256").update(botId).digest("hex").slice(0, 32) + "@" + domain;
    await append("provision", { name, role: "Bot", mailbox, externalBotId: botId });
    if (manager) await append("approve", {});
  }
  const stop = () =>
    append("stop_and_handover", { successorType: "none", reason: "Host bot archived" });
  async function ensure() {
    // Serialize even first registration (there is no binding row to lock yet).
    const [bot] = await tx.$queryRaw<
      { name: string; archived: boolean }[]
    >`SELECT name,"archivedAt" IS NOT NULL AS archived
      FROM public.bots WHERE id=${botId} AND "spaceId"=${spaceId} FOR UPDATE`;
    if (!bot) throw new Error("BOT_NOT_FOUND");
    const [binding] = await tx.$queryRaw<
      Binding[]
    >`SELECT sync_state,torchlink_bot_id,certificate_fingerprint,certificate_serial
      FROM torchling_governance.a_bot_torchlink_bindings
      WHERE org_id=${orgId} AND space_id=${spaceId} AND host_bot_id=${botId} FOR UPDATE`;
    if (!binding) {
      if (bot.archived) throw new Error("BOT_NOT_FOUND");
      await tx.$executeRaw`INSERT INTO torchling_governance.a_bot_torchlink_bindings
        (binding_id,org_id,space_id,host_bot_id,external_bot_id)
        VALUES (${randomUUID()}::uuid,${orgId},${spaceId},${botId},${botId})`;
      syncState = "pending_provision";
      return provision(bot.name);
    }
    syncState = binding.sync_state;
    if (action === "create") return;
    const queue = await tx.$queryRaw<{ status: string; action: Action }[]>`SELECT status,action
      FROM torchling_governance.a_bot_external_outbox WHERE org_id=${orgId} AND space_id=${spaceId} AND host_bot_id=${botId}
      AND status IN ('pending','in_flight','dead_letter') ORDER BY seq DESC`;
    if (bot.archived && syncState !== "revoking") throw new Error("BOT_NOT_FOUND");
    if (queue.some((q) => q.status === "in_flight")) return;
    if (syncState === "revoking") {
      if (
        !bot.archived ||
        queue[0]?.action !== "stop_and_handover" ||
        queue[0].status !== "dead_letter"
      )
        return;
      const n =
        await tx.$executeRaw`UPDATE torchling_governance.a_bot_external_outbox SET status='superseded',updated_at=clock_timestamp()
        WHERE org_id=${orgId} AND space_id=${spaceId} AND host_bot_id=${botId} AND action='stop_and_handover' AND status='dead_letter'`;
      if (!n) throw new Error("REDRIVE_UNAVAILABLE");
      return stop();
    }
    if (syncState === "dead_letter") {
      // A pending approve behind a dead provision is blocked by seq. Replace
      // both in one transaction, or neither if the redrive policy is absent.
      const n =
        await tx.$executeRaw`UPDATE torchling_governance.a_bot_external_outbox SET status='superseded',updated_at=clock_timestamp()
        WHERE org_id=${orgId} AND space_id=${spaceId} AND host_bot_id=${botId} AND status IN ('pending','dead_letter')`;
      if (n !== queue.length) throw new Error("REDRIVE_UNAVAILABLE");
      syncState = binding.torchlink_bot_id ? "pending_approval" : "pending_provision";
      await tx.$executeRaw`UPDATE torchling_governance.a_bot_torchlink_bindings
        SET sync_state=${syncState},version=version+1,updated_at=clock_timestamp()
        WHERE org_id=${orgId} AND space_id=${spaceId} AND host_bot_id=${botId}`;
    } else if (queue.some((q) => q.status === "pending")) return;
    if (syncState === "pending_provision") await provision(bot.name);
    else if (syncState === "pending_approval") await append("approve", {});
    else if (
      syncState === "active" &&
      (!binding.certificate_fingerprint || !binding.certificate_serial)
    )
      await append("issue_cert", {});
  }
  if (action === "archive") {
    // Only a committed local retirement warrants revocation. A detached link stays alive.
    const changed = await tx.$executeRaw`UPDATE torchling_governance.a_bot_torchlink_bindings
      SET sync_state='revoking',version=version+1,updated_at=clock_timestamp()
      WHERE org_id=${orgId} AND space_id=${spaceId} AND host_bot_id=${botId}
        AND sync_state NOT IN ('revoking','revoked')
        AND EXISTS (SELECT FROM public.bots WHERE id=${botId} AND "spaceId"=${spaceId} AND "archivedAt" IS NOT NULL)`;
    if (changed) {
      await tx.$executeRaw`SELECT pg_notify('a_live_meeting_revoke',${JSON.stringify({ orgId, spaceId, botId, reason: "mailbox" })})`;
      await tx.$executeRaw`UPDATE torchling_governance.a_bot_external_outbox
        SET status='superseded',updated_at=clock_timestamp()
        WHERE org_id=${orgId} AND space_id=${spaceId} AND host_bot_id=${botId}
          AND status='pending' AND action IN ('provision','approve','issue_cert')`;
      await stop();
    }
  } else if (action === "issue_cert") {
    const [active] = await tx.$queryRaw<{ binding_id: string }[]>`SELECT binding_id
      FROM torchling_governance.a_bot_torchlink_bindings WHERE org_id=${orgId} AND space_id=${spaceId}
        AND host_bot_id=${botId} AND sync_state='active' FOR UPDATE`;
    if (!active) throw new Error("Inactive TorchLink binding");
    await append("issue_cert", {});
  } else {
    await ensure();
  }
  await tx.$executeRaw`SELECT set_config('app.org_id',${previous?.org ?? ""},true)`;
  return { idempotent: queuedActions.length === 0, syncState, queuedActions };
}
