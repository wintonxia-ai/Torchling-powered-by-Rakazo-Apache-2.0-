import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  companyWorkspaceOrg,
  openDebugPayload,
  runAsSystem,
  storedMessageBlocks,
} from "@rakazo/db";
import { bestEffort, redactSensitiveText } from "@rakazo/logging";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";

const path = "/api/v1/torchling/bot-debug";
const filter = z.strictObject({
  action: z.enum(["view", "start", "stop", "detail", "copy", "export", "search", "transcript"]),
  reason: z.string().trim().min(1).max(500),
  thread: z.string().min(1).max(220).optional(),
  turns: z.number().int().min(1).max(50).optional(),
  mode: z.enum(["history", "live"]).optional(),
  captureId: z.uuid().optional(),
  message: z.string().max(220).optional(),
  phase: z.enum(["dispatch", "sdk_result"]).optional(),
  run: z.string().trim().max(220).optional(),
  attempt: z.uuid().optional(),
});
type Grant = {
  can_view_payload: boolean;
  can_export_payload: boolean;
  capture_until: Date | null;
  capture_id: string | null;
  capture_thread: string | null;
  capture_rounds: number | null;
  capture_after_seq: number | null;
};
export function mountBotDebug(
  app: Hono,
  db: PrismaClient,
  origin: string,
  sessionFor: (r: Request) => Promise<{ actor: Actor; sessionId: string } | null>,
  adminEmails: string[] = [],
) {
  // Only the mounted governance service owns this retention loop. Expired payloads
  // are inaccessible immediately; deletion and its audit entry commit together.
  const expire = () =>
    runAsSystem(
      "Expire retained Bot debug snapshots",
      () => db.$executeRaw`WITH due AS (
    SELECT org,attempt,phase FROM torchling_governance.provider_dispatch_events
    WHERE payload_sealed IS NOT NULL AND payload_expires<=now() ORDER BY payload_expires LIMIT 256 FOR UPDATE SKIP LOCKED
  ), cleared AS (
    UPDATE torchling_governance.provider_dispatch_events e SET payload_sealed=NULL,payload_state='expired'
    FROM due WHERE e.org=due.org AND e.attempt=due.attempt AND e.phase=due.phase RETURNING e.org,e.uid,e.space,e.attempt,e.run
  ) INSERT INTO torchling_governance.bot_debug_accesses(org,uid,space,operation,reason,attempt,run,result)
    SELECT org,uid,space,'expire','快照保留期结束',attempt,run,'expired' FROM cleared`,
    );
  const cleanup = () =>
    bestEffort(
      "Expire retained Bot debug snapshots",
      expire().catch(() => {
        // Raw database errors can contain debug data.
        throw new Error("Debug retention transaction failed");
      }),
    );
  setInterval(cleanup, 60_000).unref();
  app.use(path, requestBodyLimit(4096));
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录" }, 401);
    const a = session.actor;
    const write = c.req.method === "POST";
    if (
      write &&
      (c.req.header("origin") !== origin ||
        c.req.header("content-type")?.split(";")[0] !== "application/json")
    )
      return c.json({ error: "请求来源无效" }, 403);
    const parsed = write ? filter.safeParse(parseJson(await c.req.text())) : null;
    if (parsed && !parsed.success) return c.json({ error: "请填写用途并选择有效的请求" }, 400);
    const op = parsed?.data;
    const needsAttempt = op && ["detail", "copy", "export", "search"].includes(op.action);
    if (needsAttempt && !op?.attempt) return c.json({ error: "请选择单次请求" }, 400);
    try {
      const result = await db.$transaction(async (tx) => {
        const org = companyWorkspaceOrg();
        if (!org || (c.req.query("org") ?? org) !== org) return { allowed: false };
        const debugSession = (command: "access" | "start" | "stop" | "renew") =>
          tx.$queryRaw<Grant[]>`SELECT * FROM torchling_governance.debug_session(
            ${session.sessionId},${org},${adminEmails}::text[],${command},
            ${op?.thread ?? null},${op?.turns ?? null}::int,${op?.captureId ?? null}::uuid)`;
        const [grant] = await debugSession("access");
        if (!grant) return { allowed: false };
        const settings = {
          canView: grant.can_view_payload,
          canExport: grant.can_view_payload && grant.can_export_payload,
          captureUntil: grant.capture_until,
          captureId: grant.capture_id,
          captureThread: grant.capture_thread,
          captureRounds: grant.capture_rounds,
        };
        if (!op) {
          const conversations =
            await tx.$queryRaw`SELECT t.id,b.id AS bot,b.name FROM public.threads t
            JOIN public.bots b ON b.id=t."botId" AND b."userId"=t."userId" AND b."spaceId"=t."spaceId"
            WHERE t."userId"=${a.userId} AND t."spaceId"=${a.spaceId} AND t."groupId" IS NULL
            AND t."externalConversationId" IS NULL AND b."archivedAt" IS NULL ORDER BY b.name,t.id`;
          return { allowed: true, ...settings, conversations };
        }
        const attempt = op.attempt ?? null,
          run = op.run || null;
        const audit = (
          outcome: string,
        ) => tx.$executeRaw`INSERT INTO torchling_governance.bot_debug_accesses(org,uid,space,operation,reason,attempt,run,result)
          VALUES(${org},${a.userId},${a.spaceId},${op.action},${op.reason},${attempt}::uuid,${run},${outcome})`;
        if (op.thread) {
          const ownThread = await tx.$queryRaw<{ id: string }[]>`SELECT t.id FROM public.threads t
            JOIN public.bots b ON b.id=t."botId" AND b."userId"=t."userId" AND b."spaceId"=t."spaceId"
            WHERE t.id=${op.thread} AND t."userId"=${a.userId} AND t."spaceId"=${a.spaceId}
              AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND b."archivedAt" IS NULL`;
          if (!ownThread.length) {
            await audit("denied");
            return { allowed: false };
          }
        }
        if (op.action === "view") {
          let turns: { message: string; seq: number; at: Date }[] = [];
          let preview: string | undefined;
          let linkedRuns: string[] = [];
          const timeline: { kind: string; at: Date; data: unknown }[] = [];
          let message: string | null = null;
          if (op.thread) {
            const live = op.mode === "live";
            if (live && (op.thread !== grant.capture_thread || op.captureId !== grant.capture_id))
              return { allowed: true, ...settings, turns, timeline, rows: [], delegations: [] };
            turns = live
              ? await tx.$queryRaw`SELECT * FROM torchling_governance.debug_window_turns(${a.userId},${a.spaceId},
              ${op.thread},${grant.capture_after_seq}::int,${grant.capture_until}::timestamptz,${grant.capture_rounds}::int) ORDER BY seq DESC`
              : await tx.$queryRaw`SELECT m.id AS message,m.seq,m."createdAt" AS at FROM public.messages m
                JOIN public.threads t ON t.id=m."threadId" JOIN public.bots b ON b.id=t."botId" AND b."spaceId"=t."spaceId" AND b."userId"=t."userId"
                WHERE t.id=${op.thread} AND t."spaceId"=${a.spaceId} AND t."userId"=${a.userId} AND b."archivedAt" IS NULL
                AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND m.role='user' AND m."authorUserId"=${a.userId}
                ORDER BY m.seq DESC LIMIT ${op.turns ?? 5}`;
            // The open monitor renews its lease while waiting for the requested turns.
            // An expired or explicitly stopped session cannot be reactivated by a late poll.
            if (
              live &&
              grant.capture_rounds &&
              turns.length < grant.capture_rounds &&
              grant.can_view_payload
            ) {
              const [renewed] = await debugSession("renew");
              if (renewed) settings.captureUntil = renewed.capture_until;
            }
            message =
              turns.find((t) => t.message === op.message)?.message ?? turns[0]?.message ?? null;
            if (!message) {
              await audit("allowed");
              return { allowed: true, ...settings, turns, timeline, rows: [], delegations: [] };
            }
            if (grant.can_view_payload) {
              const original = await tx.message.findFirst({
                where: { id: message, threadId: op.thread, authorUserId: a.userId, role: "user" },
                select: { id: true, blocks: true },
              });
              if (original)
                preview = redactSensitiveText(
                  storedMessageBlocks(original)
                    .flatMap((block) =>
                      block.kind === "text"
                        ? [block.text]
                        : block.kind === "image"
                          ? ["[图片]"]
                          : block.kind === "file"
                            ? ["[文件]"]
                            : [],
                    )
                    .join(" "),
                ).slice(0, 200);
            }
            const runs = await tx.$queryRaw<
              {
                id: string;
                status: string;
                createdAt: Date;
                startedAt: Date | null;
                completedAt: Date | null;
              }[]
            >`SELECT id,status,"createdAt","startedAt","completedAt"
              FROM public.runs WHERE "threadId"=${op.thread} AND "spaceId"=${a.spaceId} AND "userId"=${a.userId} AND "sourceMessageId"=${message}`;
            const children = await tx.$queryRaw<
              { child_run: string | null; return_run: string | null }[]
            >`SELECT child_run,return_run FROM torchling_governance.task_delegations
              WHERE org=${org} AND space=${a.spaceId} AND uid=${a.userId} AND thread=${op.thread} AND source_message=${message}`;
            linkedRuns = [
              ...runs.map((r) => r.id),
              ...children.flatMap((r) =>
                [r.child_run, r.return_run].filter((s): s is string => !!s),
              ),
            ];
            for (const r of runs) {
              timeline.push({ kind: "运行排队", at: r.createdAt, data: { run: r.id } });
              if (r.startedAt)
                timeline.push({ kind: "开始执行", at: r.startedAt, data: { run: r.id } });
              if (r.completedAt)
                timeline.push({
                  kind: "运行结束",
                  at: r.completedAt,
                  data: { run: r.id, status: r.status },
                });
            }
            const workflows = await tx.$queryRaw<
              typeof timeline
            >`SELECT '生成工作流草稿' AS kind, created_at AS at,jsonb_build_object('draft',draft_id,'revision',revision,'run',run) AS data
              FROM torchling_governance.workflow_design_events WHERE org=${org} AND owner_id=${a.userId} AND thread=${op.thread} AND run=ANY(${linkedRuns}::text[])
              UNION ALL SELECT '关联版本的工作流事件',e.created_at,jsonb_build_object('instance',i.id,'node',e.node,'actor',e.actor,'event',e.kind,'draft',i.draft_id,'revision',i.revision)
              FROM torchling_governance.workflow_design_events de JOIN torchling_governance.workflow_instances i USING(org,owner_id,draft_id,revision)
              JOIN torchling_governance.workflow_events e ON e.instance=i.id WHERE de.org=${org} AND de.owner_id=${a.userId} AND i.space_id=${a.spaceId} AND de.thread=${op.thread}
              AND de.run=ANY(${linkedRuns}::text[]) ORDER BY at DESC LIMIT 200`;
            timeline.push(...workflows);
            const decisions = await tx.$queryRaw<
              {
                at: Date;
                mode: string;
                state: string;
                intent: string | null;
                fallback: boolean;
                recipient: string | null;
              }[]
            >`
              SELECT * FROM torchling_governance.debug_decisions(
                ${session.sessionId},${org},${adminEmails}::text[],${op.thread},${message})`;
            for (const d of decisions)
              timeline.push({
                kind: "路由判断",
                at: d.at,
                data: {
                  mode: d.mode,
                  state: d.state,
                  fallback: d.fallback,
                  recipient: d.recipient,
                  intent: d.intent && redactSensitiveText(d.intent).slice(0, 200),
                },
              });
          }
          const rows =
            await tx.$queryRaw`SELECT e.bot,b.name,e.task,e.run,e.parent_run,e.conversation,e.message_ref,e.attempt,e.phase,e.provider,e.model,e.status,e.bytes,e.digest,e.fields,e.provenance,e.wire_info,e.at,
            CASE WHEN e.payload_expires<=now() THEN 'expired' ELSE e.payload_state END AS payload_state
            FROM torchling_governance.provider_dispatch_events e JOIN public.bots b ON b.id=e.bot AND b."spaceId"=e.space AND b."userId"=e.uid
            WHERE e.org=${org} AND e.uid=${a.userId} AND e.space=${a.spaceId} AND b."archivedAt" IS NULL
            AND (${op.thread ?? null}::text IS NULL OR (e.conversation=${op.thread ?? null} AND e.message_ref=${message}) OR e.run=ANY(${linkedRuns}::text[]) OR e.parent_run=ANY(${linkedRuns}::text[]))
            AND (${run}::text IS NULL OR ${run} IN(e.run,e.parent_run,e.conversation,e.task,e.message_ref)) ORDER BY e.at DESC LIMIT 100`;
          const delegations =
            await tx.$queryRaw`SELECT d.id,d.kind,d.plan_version,d.decision,d.decision_reason,d.role_name,d.origin_task,d.created_at,d.parent_run,d.source_message,d.thread,d.child_run,d.result_message,d.return_run,d.returned_at,
            coalesce(owner.name,d.uid) AS requester,coalesce(main.name,d.initiator) AS initiator,coalesce(peer.name,d.executor) AS executor,
            child."startedAt" AS started_at,child.status AS child_state,reply.status AS summary_state,
            q.task_id::text AS external_task,q.accepted_at,q.terminal_status,coalesce(q.state,t.state) AS gateway_state
            FROM torchling_governance.task_delegations d JOIN public."user" owner ON owner.id=d.uid
            JOIN public.bots main ON main.id=d.initiator AND main."userId"=d.uid AND main."spaceId"=d.space
            LEFT JOIN public.bots peer ON peer.id=d.executor AND peer."spaceId"=d.space AND peer."userId"=d.uid
            LEFT JOIN public.runs child ON child.id=d.child_run AND child."spaceId"=d.space AND child."userId"=d.uid
            LEFT JOIN public.runs reply ON reply.id=d.return_run AND reply."spaceId"=d.space AND reply."userId"=d.uid
            LEFT JOIN torchling_governance.bot_dm_turn t ON t.seq=d.engineering_turn
              AND EXISTS(SELECT 1 FROM torchling_governance.bot_dm dm WHERE dm.id=t.conversation AND dm.org=d.org AND dm.member_id=d.uid AND dm.bot=d.executor)
            LEFT JOIN torchling_governance.engineering_requests q ON q.turn_seq=d.engineering_turn AND q.org=d.org AND q.uid=d.uid AND q.bot=d.executor
            WHERE d.org=${org} AND d.uid=${a.userId} AND d.space=${a.spaceId}
            AND (${op.thread ?? null}::text IS NULL OR (d.thread=${op.thread ?? null} AND (d.source_message=${message} OR d.parent_run=ANY(${linkedRuns}::text[]))))
            AND (${run}::text IS NULL OR ${run} IN(d.id::text,d.parent_run,d.child_run,d.return_run,d.thread,d.source_message,q.task_id::text,d.result_message)) ORDER BY d.created_at DESC LIMIT 50`;
          await audit("allowed");
          return {
            allowed: true,
            ...settings,
            rows,
            delegations,
            turns,
            timeline,
            message,
            preview,
          };
        }
        if (
          !grant.can_view_payload ||
          ((op.action === "copy" || op.action === "export") && !grant.can_export_payload)
        ) {
          await audit("denied");
          return { allowed: false };
        }
        if (op.action === "start" || op.action === "stop") {
          if (op.action === "start") {
            if (!op.thread || !op.turns) return { allowed: false };
            const [g] = await debugSession("start");
            await audit(g ? "allowed" : "denied");
            return g
              ? {
                  allowed: true,
                  ...settings,
                  captureUntil: g.capture_until,
                  captureId: g.capture_id,
                  captureRounds: g.capture_rounds,
                  captureThread: g.capture_thread,
                }
              : { allowed: false };
          }
          const [updated] = await debugSession("stop");
          await audit("allowed");
          return {
            allowed: true,
            ...settings,
            captureUntil: updated ? updated.capture_until : grant.capture_until,
          };
        }
        if (op.action === "transcript") {
          if (!op.thread || !op.message) return { allowed: false };
          const [root] = await tx.$queryRaw<
            { id: string }[]
          >`SELECT m.id FROM public.messages m JOIN public.threads t ON t.id=m."threadId"
            JOIN public.bots b ON b.id=t."botId" AND b."spaceId"=t."spaceId" AND b."userId"=t."userId"
            WHERE t."userId"=${a.userId} AND t."spaceId"=${a.spaceId} AND t.id=${op.thread} AND b."archivedAt" IS NULL
            AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND m.id=${op.message} AND m.role='user' AND m."authorUserId"=${a.userId}`;
          if (!root) {
            await audit("denied");
            return { allowed: false };
          }
          const associated = await tx.run.findMany({
            where: {
              threadId: op.thread,
              userId: a.userId,
              spaceId: a.spaceId,
              sourceMessageId: root.id,
            },
            select: { id: true },
          });
          const messages = await tx.message.findMany({
            where: {
              threadId: op.thread,
              OR: [{ id: root.id }, { role: "bot", runId: { in: associated.map((r) => r.id) } }],
            },
            select: { id: true, role: true, blocks: true, createdAt: true },
            orderBy: { seq: "asc" },
            take: 100,
          });
          await audit("allowed");
          return {
            allowed: true,
            transcript: messages.map((m) => ({
              id: m.id,
              role: m.role,
              at: m.createdAt,
              text: storedMessageBlocks(m)
                .filter((b) => b.kind === "text")
                .map((b) => redactSensitiveText(b.text))
                .join("\n")
                .slice(0, 200000),
            })),
          };
        }
        const [row] = await tx.$queryRaw<
          { sealed: string }[]
        >`SELECT e.payload_sealed AS sealed FROM torchling_governance.provider_dispatch_events e
          JOIN public.bots b ON b.id=e.bot AND b."userId"=e.uid AND b."spaceId"=e.space AND b."archivedAt" IS NULL
          WHERE (EXISTS(SELECT 1 FROM public.threads t WHERE t.id=e.conversation AND t."botId"=b.id AND t."userId"=e.uid AND t."spaceId"=e.space AND t."groupId" IS NULL AND t."externalConversationId" IS NULL)
            OR EXISTS(SELECT 1 FROM torchling_governance.workflow_instances i
              JOIN torchling_governance.workflow_releases rel USING(org,owner_id,draft_id,revision)
              CROSS JOIN LATERAL jsonb_array_elements(rel.definition->'nodes') n
              WHERE i.org=e.org AND i.owner_id=e.uid AND i.space_id=e.space AND e.conversation=e.task
                AND e.task=i.id::text||'/'||(n->>'id') AND n->>'kind'='BOT_TASK' AND n->>'botId'=b.id))
          AND e.org=${org} AND e.uid=${a.userId} AND e.space=${a.spaceId} AND e.attempt=${attempt}::uuid AND phase=${op.phase ?? "dispatch"}
          AND e.payload_state='captured' AND e.payload_expires>now() AND e.payload_sealed IS NOT NULL`;
        if (!row) {
          await audit("unavailable");
          return { allowed: true, unavailable: true };
        }
        let payload: unknown;
        try {
          payload = JSON.parse(
            await openDebugPayload(
              db,
              { org, uid: a.userId, space: a.spaceId, attempt: attempt! },
              row.sealed,
            ),
          );
        } catch {
          await audit("unavailable");
          return { allowed: true, unavailable: true };
        }
        await audit("allowed");
        return { allowed: true, payload };
      });
      if (!result.allowed) return c.json({ allowed: false, error: "没有当前调试操作权限" }, 403);
      if ("unavailable" in result)
        return c.json({ error: "快照已过期或无法读取，请重新采集" }, 410);
      return c.json(result);
    } catch (e) {
      if (e instanceof ClientError) return c.json({ allowed: false }, 403);
      throw e;
    }
  });
}

// Register once at the same-session composition root, independently of legacy capture.
export { mountScheduleDebug } from "../stage-a/schedule/debug.js";
