import { digest, readDefaultMode, readEvidence, reference } from "@rakazo/adapters/stage-a";
import {
  DecimalSchema,
  IdSchema,
  PersonalitySixDimsSchema,
  RefSchema,
  ScopeSchema,
  StageAConfigSchema,
  sameRef,
  UtcSchema,
} from "@rakazo/contracts/stage-a";
import { append, bindSchedule, readable } from "@rakazo/db/stage-a";
import type { Hono } from "hono";
import { z } from "zod";
import { mountApprovers } from "../../routes/stage-a/live/approvers.js";
import type { DebugReader } from "../../routes/stage-a/schedule/debug.js";
import { mountScheduleDebug } from "../../routes/stage-a/schedule/debug.js";
import { boundPresets } from "../../routes/torchling-org/public-library/modes.js";
import { registerPolicies } from "../../routes/torchling-org/public-library/positions.js";
import { mountContent } from "./content.js";
import type { Mount } from "./status.js";
import { transact } from "./status.js";
import { modeSpace, owned, stillOwned, visible } from "./targets.js";

const approved = z.object({
  scope: ScopeSchema,
  approvedBy: IdSchema,
  validUntil: UtcSchema,
  inferences: z.array(IdSchema).min(1),
  grant: IdSchema,
});
const policy = z.object({
  org: IdSchema,
  configuration: StageAConfigSchema,
  approvals: z.array(approved).default([]),
  fragments: z.record(z.string(), z.string()).default({}),
  approvers: z
    .array(z.object({ space: IdSchema, principal: IdSchema, account: IdSchema.optional() }))
    .default([]),
});
const save = z.strictObject({
  previous: DecimalSchema,
  dims: PersonalitySixDimsSchema,
  source: RefSchema.nullable(),
});
const base = "/api/v1/torchling/stage-a";
export function mountViews(app: Hono, m: Mount) {
  mountContent(app, m);
  const { pool, org } = m;
  registerPolicies(org, m.live.policies);
  const catalog = policy.safeParse(m.live.policies);
  const config = catalog.success && catalog.data.org === org ? catalog.data : undefined;
  async function readConfiguration(req: Request, botId: string) {
    const session = await m.session(req);
    if (!session || !config) return null;
    const { userId } = session.actor;
    const spaceId = await modeSpace(pool, org, userId, session.actor.spaceId, botId);
    if (!spaceId) return null;
    const scope = ScopeSchema.parse({
      orgId: org,
      userId,
      spaceId,
      botId,
      channel: "native",
      threadId: "mode",
    });
    return transact(pool, scope, async (db) => {
      const bot = await db.query(
        `select 1 from public.bots b join torchling_governance.visible_workspaces($4,$3) v on v.id=b."spaceId"
          join public.member m on m."organizationId"=$4 and m."userId"=$3
          where b.id=$1 and b."spaceId"=$2 and b."archivedAt" is null
          and b."parentBotId" is null and b."spawnKey" is null
          and torchling_governance.bot_access_workspace($4,$3,b.id,v.id)=v.id
          and not exists(select from torchling_governance.representative_posts p where p.bot=b.id)
          and ((v.kind='project' and (v.manager or m.role in ('owner','admin'))
                 and not torchling_governance.project_read_only($4,v.id))
            or (v.kind in ('private','ai-organization') and b."userId"=$3
                and torchling_governance.workspace_private_bot($4,$3,v.id,b.id)
                and not exists(select from public.space_members other where other."spaceId"=v.id and other."userId"<>$3)))
          for share of b`,
        [botId, spaceId, userId, org],
      );
      if (bot.rowCount !== 1) return null;
      const repo = await bindSchedule(db, scope);
      const presets = (await boundPresets(db, scope)) ?? config.configuration.presets;
      if (req.method === "POST" || req.method === "PUT") {
        const input = save.parse(await req.json());
        const source = input.source;
        if (
          source &&
          !presets.some((p) => sameRef(p.source, source) && digest(p.dims) === digest(input.dims))
        )
          return null;
        await repo.appendMode(
          input.dims,
          source ?? reference(botId, input.previous, input.dims),
          input.previous,
        );
      }
      const current = (await repo.currentMode()) ?? (await readDefaultMode(db, scope));
      return {
        mode: {
          value: current.dims,
          source: current.source,
          presets,
          revision: current.revision,
          phase: "phase1",
        },
      };
    });
  }
  app.on(["GET", "POST", "PUT"], `${base}/modes/:bot`, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const bot = c.req.param("bot");
    if (!bot) return c.body(null, 403);
    try {
      const data = await readConfiguration(c.req.raw, bot);
      return data ? c.json(data) : c.body(null, 403);
    } catch {
      return c.body(null, 409);
    }
  });
  app.get(`${base}/reviews/:work`, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const user = await m.session(c.req.raw);
    const work = c.req.param("work");
    if (!user || !work) return c.body(null, 403);
    const { userId, spaceId } = user.actor;
    const result = await transact(
      pool,
      {
        orgId: org,
        userId,
        spaceId,
        channel: "workflow",
        botId: "review",
        threadId: work,
      },
      (db) =>
        db.query(
          `select r.status,r.findings_ref,r.constraints_ref,f.detail_ref as findings,c.detail_ref as constraints
 from torchling_governance.a_intent_review r join torchling_governance.work_orders w on w.org=r.org and w.space_id=r.space_id and w.creator_id=r.actor and w.confirm_id::text=r.subject_id and w.preview_revision::text=r.subject_rev
 join torchling_governance.a_event f on f.stream_id=r.findings_ref->>'id' and f.kind='review-fragment'
 join torchling_governance.a_event c on c.stream_id=r.constraints_ref->>'id' and c.kind='review-fragment'
 where r.org=$1 and r.space_id=$2 and r.actor=$3 and w.id::text=$4 and r.subject_kind='task' and r.status='pass'
 and exists(select from torchling_governance.a_event e where e.stream_id=r.subject_id and e.kind='review-confirmed' and e.detail_ref=r.id) limit 1`,
          [org, spaceId, userId, work],
        ),
    );
    const row = result.rows[0];
    if (!row || !config) return c.body(null, 403);
    const read = (r: unknown, value: string) => {
      const ref = RefSchema.parse(r);
      if (!value || digest(JSON.parse(value)) !== ref.digest) throw Error("审查摘要不可用");
      return JSON.parse(value);
    };
    return c.json({
      summary: {
        review: {
          status: row.status,
          confirmed: true,
          summary: z
            .array(z.string())
            .parse(read(row.findings_ref, row.findings))
            .map((x) => x.replace(/^(动机|目标|价值|边界|路径|一致性) · /, "")),
          conditions: z
            .array(z.object({ passWhen: z.string() }))
            .parse(read(row.constraints_ref, row.constraints))
            .map((x) => x.passWhen),
        },
      },
    });
  });
  mountApprovers(app, async (req) => {
    const session = await m.session(req);
    if (!session || !config) return null;
    const { spaceId, userId } = session.actor;
    const principals = config.approvers.filter((p) => p.space === spaceId);
    // The signed directory links platform account IDs to mandate UUIDs.
    // Approval itself still rechecks workspace_bot_approver at decision time.
    const eligible = await pool.query(
      `SELECT DISTINCT m."userId" AS person_id
       FROM jsonb_to_recordset($2::jsonb) AS allowed(principal text,account text)
       JOIN torchling_governance.eligible_approvers p ON p.principal_id::text=allowed.principal
       JOIN public.member m ON m."userId"=coalesce(allowed.account,p.person_id::text)
       JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
       JOIN torchling_governance.company_workspaces w ON w.org=m."organizationId"
       JOIN public.space_members s ON s."spaceId"=w.shared AND s."organizationId"=w.org AND s."userId"=u.id
       WHERE m."organizationId"=$1 AND m.role IN ('admin','owner')`,
      [org, JSON.stringify(principals)],
    );
    return { applicant: userId, eligible: eligible.rows.map((p) => p.person_id) };
  });
  // Only the current administrator who issued the unexpired signed approval can suspend
  // or restore its debug read access. Neither tenant nor recipient scope comes from JSON.
  const remote = z.strictObject({
    grant: z.uuid(),
    operation: z.uuid(),
    action: z.enum(["revoke", "restore"]),
  });
  app.post(base + "/access/debug", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const admin = await m.session(c.req.raw);
    if (
      !admin ||
      c.req.header("origin") !== m.origin ||
      c.req.header("content-type")?.split(";")[0] !== "application/json"
    )
      return c.body(null, 403);
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      return c.body(null, 400);
    }
    const cmd = remote.safeParse(input);
    if (!cmd.success) return c.body(null, 400);
    const { grant, operation, action } = cmd.data,
      issuer = admin.actor.userId;
    const a = config?.approvals.find(
      (x) =>
        x.grant === grant &&
        x.approvedBy === issuer &&
        x.scope.orgId === org &&
        x.scope.userId !== issuer &&
        Date.parse(x.validUntil) > Date.now(),
    );
    if (!a) return c.body(null, 403);
    const s = a.scope;
    const result = await transact(pool, s, async (db) => {
      const stream = "access:debug:" + s.userId,
        kind = action === "restore" ? "debug-granted" : "debug-revoked";
      await db.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
        JSON.stringify([org, s.spaceId, stream]),
      ]);
      const valid = await db.query(
        `select 1 from torchling_governance.bot_debug_grants g
        join public.member m on m."organizationId"=g.org and m."userId"=$3 and m.role in ('owner','admin')
        join public."user" u on u.id=m."userId" and u."deactivatedAt" is null
        join public.member t on t."organizationId"=g.org and t."userId"=g.uid
        where g.org=$1 and g.uid=$2 and g.active and g.capture_id::text=$4 and g.capture_thread=$5 and g.capture_until>clock_timestamp() for share of m,t,u`,
        [org, s.userId, issuer, grant, s.threadId],
      );
      if (valid.rowCount !== 1 || Date.parse(a.validUntil) <= Date.now()) return null;
      const prior = (
        await db.query(
          "select operation_id,kind,rev_after::text as epoch from torchling_governance.a_event where stream_id=$1 order by seq desc",
          [stream],
        )
      ).rows;
      const existing = prior.find((x) => x.operation_id === operation);
      if (existing) return existing.kind === kind ? { epoch: existing.epoch } : null;
      if (action === "restore" && prior[0]?.kind !== "debug-revoked") return null;
      const epoch = String(BigInt(prior[0]?.epoch ?? 0) + 1n);
      const hint = await append(
        db,
        s,
        stream,
        operation,
        kind,
        reference(grant, epoch, [issuer, s.userId, action, operation]),
        JSON.stringify({ issuer, grant }),
      );
      return { epoch, eventId: hint.event_id };
    });
    return result ? c.json(result) : c.body(null, 403);
  });
  const revoke = z.strictObject({
    domain: z.enum(["conversation", "execution", "debug"]),
    operation: z.uuid(),
  });
  app.post(`${base}/access/revoke`, async (c) => {
    const session = await m.session(c.req.raw);
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      return c.body(null, 400);
    }
    const command = revoke.safeParse(input);
    if (!session || !command.success || c.req.header("origin") !== m.origin)
      return c.body(null, 403);
    const { spaceId, userId } = session.actor;
    const { domain, operation } = command.data;
    const scope = ScopeSchema.parse({
      orgId: org,
      userId,
      spaceId,
      botId: "workspace",
      threadId: "access",
      channel: "native",
    });
    const result = await transact(pool, scope, async (db) => {
      const stream = `access:${domain}:${userId}`;
      await db.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
        JSON.stringify([org, spaceId, stream]),
      ]);
      const old = await db.query(
        "select rev_after::text as epoch from torchling_governance.a_event where stream_id=$1 and operation_id=$2 and kind=$3",
        [stream, operation, `${domain}-revoked`],
      );
      if (old.rowCount) return old.rows[0];
      const prior = await db.query(
        "select coalesce(max(rev_after),0)+1 as epoch from torchling_governance.a_event where stream_id=$1",
        [stream],
      );
      const epoch = String(prior.rows[0].epoch);
      await append(
        db,
        scope,
        stream,
        operation,
        `${domain}-revoked`,
        reference(domain, epoch, [org, spaceId, userId, operation]),
      );
      return { epoch };
    });
    return c.json(result);
  });
  mountScheduleDebug(app, async (req, read) => {
    const session = await m.session(req);
    if (!session) return null;
    const { spaceId, userId } = session.actor;
    async function state(spaceId: string) {
      return transact(
        pool,
        { orgId: org, spaceId, userId, botId: "workspace", threadId: "access", channel: "native" },
        async (db) =>
          (
            await db.query(
              "select kind,seq::text from torchling_governance.a_event where stream_id=$1 and recipient_ref=$2 order by seq desc limit 1",
              [`access:debug:${userId}`, userId],
            )
          ).rows[0] ?? null,
      );
    }
    async function grants() {
      const spaces = await visible(pool, org, userId);
      const member = await pool.query(
        "select role from public.member where \"organizationId\"=$1 and \"userId\"=$2 and role in ('owner','admin','member')",
        [org, userId],
      );
      const root = await state(spaceId);
      const role = root?.kind === "debug-revoked" ? null : member.rows[0]?.role;
      const admin = role === "owner" || role === "admin";
      const approvals = [];
      for (const a of config?.approvals ?? []) {
        if (
          !role ||
          a.scope.userId !== userId ||
          a.scope.orgId !== org ||
          !spaces.some((s) => s.id === a.scope.spaceId) ||
          Date.parse(a.validUntil) <= Date.now() ||
          a.approvedBy === userId
        )
          continue;
        const check = await transact(pool, a.scope, (db) =>
          db.query(
            'select 1 from torchling_governance.bot_debug_grants g join public.member m on m."organizationId"=g.org and m."userId"=$4 join public."user" u on u.id=m."userId" and u."deactivatedAt" is null where g.org=$1 and g.uid=$2 and g.active and g.capture_id::text=$3 and g.capture_thread=$5 and g.capture_until>now() and m.role in (\'owner\',\'admin\')',
            [org, userId, a.grant, a.approvedBy, a.scope.threadId],
          ),
        );
        if (check.rowCount === 1 && (await state(a.scope.spaceId))?.kind !== "debug-revoked")
          approvals.push(a);
      }
      return { admin, approvals, spaces, root };
    }
    const rights = await grants();
    const epochs = new Map<string, string>();
    const fragments = new Set<string>();
    const reader: DebugReader = {
      verifiedFragment(record) {
        return !!record.metrics.injectedText && fragments.has(record.metrics.injectedText);
      },
      ...rights,
      orgId: org,
      actor: userId,
      async resolve({ turnId, replyId }) {
        const targets = [];
        const lookup = turnId ?? replyId;
        if (!lookup) return [];
        const spaces = rights.spaces.filter(
          (s) => rights.admin || rights.approvals.some((a) => a.scope.spaceId === s.id),
        );
        for (const item of await owned(pool, org, userId, spaces, lookup)) {
          if (
            !rights.admin &&
            !rights.approvals.some(
              (a) =>
                a.scope.spaceId === item.space &&
                a.scope.threadId === item.id &&
                a.scope.botId === item.bot,
            )
          )
            continue;
          const scope = ScopeSchema.parse({
            orgId: org,
            spaceId: item.space,
            userId,
            botId: item.bot,
            threadId: item.id,
            channel: item.service ? "service" : "native",
          });
          const rows = await transact(pool, scope, async (db) => {
            await bindSchedule(db, scope);
            return (
              await db.query(
                "select distinct inference_id,turn_id,reply_id,ordinal from torchling_governance.a_inference_trace where org=$1 and space_id=$2 and uid=$3 and thread_id=$4 and bot_id=$5 and (($6::text is not null and run_id=$6) or ($6 is null and (turn_id=$7 or reply_id=$7)))",
                [org, item.space, userId, item.id, item.bot, item.run, lookup],
              )
            ).rows;
          });
          for (const row of rows)
            targets.push({
              lookupId: lookup,
              scope,
              inferenceId: row.inference_id,
              turnId: row.turn_id,
              replyId: row.reply_id,
              ordinal: row.ordinal,
            });
        }
        const first = targets[0];
        if (
          !first ||
          targets.some(
            (t) =>
              t.turnId !== first.turnId ||
              t.replyId !== first.replyId ||
              t.scope.threadId !== first.scope.threadId ||
              t.scope.spaceId !== first.scope.spaceId ||
              t.scope.botId !== first.scope.botId ||
              t.scope.channel !== first.scope.channel,
          )
        )
          return [];
        return targets;
      },
      async canRead(t) {
        const { spaceId: target, threadId, botId, channel } = t.scope;
        const latest = await state(target);
        const epoch = latest?.seq ?? "0";
        if (
          latest?.kind === "debug-revoked" ||
          (epochs.has(target) && epochs.get(target) !== epoch)
        )
          return false;
        epochs.set(target, epoch);
        if (channel === "native") return stillOwned(pool, userId, target, threadId, botId);
        const message = t.turnId.slice(t.turnId.lastIndexOf(":") + 1);
        return transact(pool, t.scope, (db) => readable(db, t.scope, message));
      },
      async read(t) {
        return transact(pool, t.scope, async (db) => {
          const repo = await bindSchedule(db, t.scope);
          const records = await repo.readTurn(
            t.turnId,
            t.replyId,
            async (ref) => {
              if (!ref.id.startsWith("fragment:")) return config?.fragments[ref.id] ?? "";
              const result = await readEvidence(db, m.live.key, ref);
              fragments.add(result);
              return result;
            },
            t.inferenceId,
          );
          if (records.length !== 1) throw Error("定位失败");
          // readTurn validates the sent row's snapshot_ref and only merges usage counters.
          return records[0]!;
        });
      },
      async audit(t, entry, result) {
        await transact(pool, t.scope, (db) =>
          db.query(
            "insert into torchling_governance.bot_debug_accesses(org,uid,space,operation,reason,run,result) values($1,$2,$3,$4,$5,$6,$7)",
            [org, userId, t.scope.spaceId, "positionDebug", entry, t.inferenceId, result],
          ),
        );
      },
      async current(targets) {
        const current = await m.session(req);
        if (
          !current ||
          current.sessionId !== session.sessionId ||
          digest(await grants()) !== digest(rights)
        )
          return false;
        for (const t of targets) if (!(await reader.canRead(t))) return false;
        return true;
      },
    };
    return read(reader);
  });
}
