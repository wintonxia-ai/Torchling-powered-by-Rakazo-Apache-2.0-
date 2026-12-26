import { createHash } from "node:crypto";
import { UserDevices } from "@rakazo/adapters";
import type { Prisma } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";
import { lockDocMembers } from "@rakazo/db/doc-engine";
import type { Context } from "hono";
import { z } from "zod";
import { finishStatusChange, writeAccountActive } from "../account/account-status.js";
import type { RouterDeps } from "../router.js";
import { afterSpaceDeparture } from "../spaces/space-departure.js";

type Dependencies = Pick<RouterDeps, "prisma" | "events" | "auth" | "env"> &
  Partial<
    Pick<
      RouterDeps,
      "jobs" | "sandbox" | "pushTokens" | "userDevices" | "meetings" | "meetingCalendar"
    >
  >;
type Identity = { actor: { userId: string; spaceId: string }; sessionId?: string | null };
const action = z.strictObject({
  action: z.enum(["deactivate", "reactivate", "sendReset"]),
  userId: z.string().min(1).max(160),
  requestId: z.uuid(),
  expectedVersion: z.string().max(90),
  reason: z.string().trim().min(1).max(240),
});
type Action = z.infer<typeof action>;
type Tx = Prisma.TransactionClient;
type Profile = {
  userId: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  managed: boolean;
  multi: boolean;
  local: boolean;
  verified: boolean;
  cleanup: boolean;
  version: string;
};
class Denied extends Error {
  constructor(readonly status: 403 | 409 | 503) {
    super("成员操作不可用");
  }
}

async function checkAccess(tx: Tx, org: string, session: Identity) {
  const { userId, spaceId } = session.actor;
  await tx.$executeRaw`SELECT set_config('app.org_id',${org},true),pg_advisory_xact_lock(hashtextextended(${"organization-members:" + org},0))`;
  const [who] = await tx.$queryRaw<
    { role: string }[]
  >`SELECT m.role FROM public.session ss JOIN public.member m ON m."userId"=ss."userId" AND m."organizationId"=${org}
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.space_members sm ON sm."organizationId"=m."organizationId" AND sm."userId"=u.id AND sm."spaceId"=${spaceId}
 JOIN public.spaces s ON s.id=sm."spaceId" AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 WHERE ss.id=${session.sessionId} AND ss."userId"=${userId} AND ss."expiresAt">now()
 AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=${org})
 AND m.role IN ('owner','admin') AND current_setting('app.user_id',true)=u.id AND current_setting('app.space_id',true)=s.id
 AND current_setting('app.rls_bypass',true)='off' FOR SHARE OF ss,m,u,sm,s`;
  if (!who) throw new Denied(403);
  return who.role;
}

async function profiles(tx: Tx, org: string, target: string | null) {
  return tx.$queryRaw<
    Profile[]
  >`SELECT u.id AS "userId",u.name,u.email,m.role,u."deactivatedAt" IS NULL AS active,
 (EXISTS(SELECT FROM public.scim_users WHERE "userId"=u.id) OR EXISTS(SELECT FROM public.scim_subjects WHERE "userId"=u.id)
 OR EXISTS(SELECT FROM public.scim_identity_tombstones WHERE "userId"=u.id)
 OR EXISTS(SELECT FROM public.account WHERE "userId"=u.id AND "providerId"<>'credential')) AS managed,
 EXISTS(SELECT FROM public.member x WHERE x."userId"=u.id AND x."organizationId"<>m."organizationId") AS multi,
 u."emailVerified" AS verified, EXISTS(SELECT FROM public.account WHERE "userId"=u.id AND "providerId"='credential' AND nullif(password,'') IS NOT NULL) AS local,
 torchling_governance.cleanup_pending(m."organizationId",u.id) AS cleanup,
 concat(m.xmin::text,'/',u.xmin::text) AS version
 FROM public.member m JOIN public."user" u ON u.id=m."userId"
 WHERE m."organizationId"=${org} AND m.role IN ('member','admin','owner') AND (${target}::text IS NULL OR u.id=${target}) ORDER BY u.id`;
}
function permitted(role: string, actor: string, p: Profile) {
  return (
    actor !== p.userId &&
    !p.multi &&
    !p.managed &&
    (p.role === "member" || (role === "owner" && p.role === "admin"))
  );
}
async function receipt(tx: Tx, org: string, cmd: Action, active: boolean, phase: string) {
  const sig = createHash("sha256").update(JSON.stringify(cmd)).digest("hex");
  const [row] = await tx.$queryRaw<
    { state: string }[]
  >`SELECT torchling_governance.member_receipt(${org},${cmd.requestId}::uuid,${cmd.userId},${cmd.action},${sig},${cmd.reason},${active},${phase}) AS state`;
  if (!row) throw new Denied(409);
  return row.state;
}
export async function memberLifecycle(
  c: Context,
  org: string,
  deps: Dependencies,
  session: Identity | null,
) {
  c.header("Cache-Control", "no-store");
  if (
    !session?.sessionId ||
    c.req.header("origin") !== new URL(deps.env.webOrigin).origin ||
    c.req.header("x-rakazo-space-id") !== session.actor.spaceId
  )
    return c.json({ error: "请重新登录" }, 403);
  const parsed = z
    .union([z.strictObject({ action: z.literal("status") }), action])
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "请核对成员和原因" }, 400);
  const cmd = parsed.data,
    actor = session.actor.userId;
  const { prisma, pushTokens, jobs, sandbox, events, userDevices, meetings, meetingCalendar } =
    deps;
  try {
    if (cmd.action === "status") {
      const members = await prisma.$transaction(async (tx) => {
        const role = await checkAccess(tx, org, session);
        return (await profiles(tx, org, null)).map((p) => ({
          userId: p.userId,
          name: p.name,
          active: p.active,
          cleanup: p.cleanup,
          version: p.version,
          hasPassword: p.local,
          canReset: p.local && p.active && p.verified && permitted(role, actor, p),
          allowed: permitted(role, actor, p),
          managed: p.managed,
          multi: p.multi,
        }));
      });
      return c.json({ members });
    }
    if (!pushTokens || !jobs || !sandbox) throw new Denied(503);
    const uid = cmd.userId,
      active = cmd.action === "reactivate";
    const state = await prisma.$transaction(async (tx) => {
      const role = await checkAccess(tx, org, session);
      if (uid === actor) throw new Denied(403);
      await tx.$queryRaw`SELECT id FROM public."user" WHERE id=${uid} FOR UPDATE`;
      const members = await lockDocMembers(tx, uid);
      await tx.$queryRaw`SELECT id FROM public.member WHERE "userId"=${uid} ORDER BY "organizationId",id FOR UPDATE`;
      const [p] = await profiles(tx, org, uid);
      if (!p || !permitted(role, actor, p)) throw new Denied(403);
      const status = await receipt(tx, org, cmd, p.active, "begin");
      if (status === "retry") return "cleanup";
      if (status !== "new") return status;
      if (p.version !== cmd.expectedVersion) throw new Denied(409);
      if (cmd.action === "sendReset") {
        if (!p.active || !p.local || !p.verified) throw new Denied(403);
        return "dispatch";
      }
      if (!active && !p.active && p.cleanup) return "cleanup";
      if (active === p.active) throw new Denied(409);
      const [admin] = await tx.$queryRaw<
        { id: string }[]
      >`SELECT m.id FROM public.member m JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL WHERE m."organizationId"=${org} AND m.role IN ('owner','admin') AND u.id<>${uid} FOR SHARE OF u,m`;
      if (!admin) throw new Denied(409);
      if (!(await writeAccountActive(tx, uid, active, members)).count) throw new Denied(409);
      if (!active)
        await tx.$executeRaw`SELECT pg_notify('a_live_meeting_revoke',${JSON.stringify({ orgId: org, userId: uid, reason: "membership" })})`;
      await tx.session.deleteMany({ where: { userId: uid } });
      await tx.verification.deleteMany({ where: { value: uid } });
      return "cleanup";
    });
    let result = state;
    if (state === "dispatch" || state === "cleanup") {
      try {
        if (state === "dispatch") {
          await prisma.$transaction(
            async (tx) => {
              const role = await checkAccess(tx, org, session);
              await tx.$queryRaw`SELECT id FROM public."user" WHERE id=${uid} FOR UPDATE`;
              const [p] = await profiles(tx, org, uid);
              if (
                !p?.active ||
                !p.local ||
                !p.verified ||
                !permitted(role, actor, p) ||
                p.version !== cmd.expectedVersion
              )
                throw new Denied(403);
              await runAsSystem("send a verified member password reset", async () => {
                await prisma.verification.deleteMany({ where: { value: uid } });
                await deps.auth.api.requestPasswordReset({
                  headers: new Headers({ "x-torchling-member-reset": "1" }),
                  body: {
                    email: p.email,
                    redirectTo: new URL("/reset-password", deps.env.webOrigin).href,
                  },
                });
              });
            },
            { timeout: 20000 },
          );
        } else {
          await runAsSystem("finish a verified company account change", () =>
            finishStatusChange(
              {
                prisma,
                pushTokens,
                events,
                meetingCalendar,
                devices:
                  userDevices instanceof UserDevices ? { prisma, devices: userDevices } : undefined,
                afterDeparture: (a, d) =>
                  afterSpaceDeparture(
                    { prisma, sandbox, jobs, events, meetings, meetingCalendar },
                    a,
                    d,
                  ),
              },
              uid,
              active,
              true,
              "operator",
            ),
          );
        }
        result = "done";
      } catch {
        result = "failed";
      }
      await prisma.$transaction(async (tx) => {
        await checkAccess(tx, org, session);
        await receipt(tx, org, cmd, !active, result);
      });
    }
    if (result !== "done")
      return c.json({ error: result === "pending" ? "操作仍在处理中" : "未完成，请重试" }, 503);
    return c.json({
      status: cmd.action === "sendReset" ? "accepted" : active ? "reactivated" : "deactivated",
    });
  } catch (err) {
    if (err instanceof Denied)
      return c.json(
        { error: err.status === 409 ? "成员状态已更新，请刷新" : "当前成员不可操作" },
        err.status,
      );
    const code = (err as { meta?: { code?: string } }).meta?.code;
    if (code === "P0429") return c.json({ error: "发送过于频繁，请稍后再试" }, 429);
    if (code === "42501") return c.json({ error: "无权限" }, 403);
    if (code === "40001" || code === "23505" || code === "40P01")
      return c.json({ error: "请刷新成员状态" }, 409);
    return c.json({ error: "成员服务暂不可用" }, 503);
  }
}
