import type { DebugRecord, Scope } from "@rakazo/contracts/stage-a";
import {
  DebugRecordSchema,
  IdSchema,
  PositionSixFieldsSchema,
  ScopeSchema,
} from "@rakazo/contracts/stage-a";
import type { Hono } from "hono";

type Target = {
  // Only set by a tenant-scoped resolver after checking the exact stored association.
  lookupId?: string;
  scope: Scope;
  turnId: string;
  replyId: string;
  inferenceId: string;
  ordinal: number;
};
type Approval = {
  approvedBy: string;
  validUntil: string;
  scope: Scope;
  inferences: readonly string[];
};
export interface DebugReader {
  verifiedFragment?: (record: DebugRecord) => boolean;
  actor: string;
  orgId: string;
  admin: boolean;
  approvals: readonly Approval[];
  // Resolves only in this actor's current tenant and personal thread.
  resolve: (query: { turnId?: string; replyId?: string }) => Promise<readonly Target[]>;
  canRead: (target: Target) => Promise<boolean>;
  read: (target: Target) => Promise<DebugRecord>;
  audit: (
    target: Target,
    entry: DebugRecord["entry"],
    result: "allowed" | "denied",
  ) => Promise<void>;
  // Refresh session, grant epoch and target ACLs after any awaited reads.
  current: (targets: readonly Target[]) => Promise<boolean>;
}
export type DebugSession = (
  request: Request,
  read: (session: DebugReader) => Promise<unknown>,
) => Promise<unknown>;
function active(s: DebugReader, a: Approval) {
  return (
    a.approvedBy.trim() !== "" &&
    a.approvedBy !== s.actor &&
    Date.parse(a.validUntil) > Date.now() &&
    a.scope.orgId === s.orgId &&
    a.scope.userId === s.actor &&
    a.inferences.length > 0
  );
}
function matches(s: DebugReader, t: Target) {
  const scope = ScopeSchema.parse(t.scope);
  return (
    scope.orgId === s.orgId &&
    scope.userId === s.actor &&
    (s.admin ||
      s.approvals.some(
        (a) =>
          active(s, a) &&
          a.inferences.includes(t.inferenceId) &&
          a.scope.spaceId === scope.spaceId &&
          a.scope.botId === scope.botId &&
          a.scope.threadId === scope.threadId &&
          a.scope.channel === scope.channel,
      ))
  );
}
export function mountScheduleDebug(app: Hono, sameSession: DebugSession) {
  app.use("/api/v1/torchling/workspaces", async (c, next) => {
    await next();
    if (c.req.method !== "GET" || !c.res.ok) return;
    c.header("Cache-Control", "private, no-store");
    c.header("X-Torchling-Debug-View", undefined);
    try {
      const eligible = await sameSession(
        c.req.raw,
        async (s) => (s.admin || s.approvals.some((a) => active(s, a))) && (await s.current([])),
      );
      if (eligible === true) c.header("X-Torchling-Debug-View", "management");
    } catch {
      /* No proof, no additional menu. */
    }
  });
  const base = "/api/v1/torchling/stage-a/debug";
  const turns = `${base}/turns/:turnId/inferences`;
  app.on(
    "GET",
    [
      `${base}/entry`,
      `${base}/replies/:replyId/action`,
      `${base}/replies/:replyId/turn`,
      turns,
      `${turns}/:inferenceId`,
    ],
    async (c) => {
      c.header("Cache-Control", "private, no-store, max-age=0");
      c.header("Pragma", "no-cache");
      c.header("Vary", "Cookie, Authorization");
      const deny = () => c.json({ error: "无权查看" }, 403);
      try {
        const q = c.req.queries();
        if (
          Object.entries(q).some(
            ([name, values]) => !["entry", "replyId"].includes(name) || values.length !== 1,
          )
        )
          return deny();
        const isAction = Boolean(c.req.param("replyId")) && !c.req.path.endsWith("/turn");
        const entry = isAction ? "bubble" : (c.req.query("entry") ?? "management");
        if (entry !== "management" && entry !== "bubble") return deny();
        const missing = Symbol("missing");
        const restricted = Symbol("restricted");
        const output = await sameSession(c.req.raw, async (s) => {
          if (!s.admin && (entry === "bubble" || !s.approvals.some((a) => active(s, a))))
            return null;
          if (c.req.path === `${base}/entry`)
            return (await s.current([])) ? { management: true, legacy: s.admin } : null;
          const lookup =
            !isAction &&
            !c.req.param("turnId") &&
            entry === "management" &&
            c.req.path.endsWith("/turn");
          if (lookup && !IdSchema.safeParse(c.req.param("replyId")).success)
            return (await s.current([])) ? missing : null;
          const turnId = IdSchema.optional().parse(c.req.param("turnId"));
          const replyId = IdSchema.optional().parse(
            c.req.param("replyId") ?? c.req.query("replyId"),
          );
          const inferenceId = IdSchema.optional().parse(c.req.param("inferenceId"));
          if (!turnId && !replyId) return null;
          const rows = await s.resolve({ turnId, replyId });
          const allowed: Target[] = [];
          for (const t of rows) {
            if (
              (turnId && t.turnId !== turnId && t.lookupId !== turnId) ||
              (replyId && t.replyId !== replyId && t.lookupId !== replyId) ||
              (inferenceId && t.inferenceId !== inferenceId)
            )
              continue;
            if (!matches(s, t) || !(await s.canRead(t))) {
              await s.audit(t, entry, "denied");
              continue;
            }
            allowed.push(t);
          }
          const first = allowed[0];
          if (!first && lookup && (await s.current([]))) return rows.length ? restricted : missing;
          if (
            !first ||
            allowed.some(
              (t) =>
                t.replyId !== first.replyId ||
                t.turnId !== first.turnId ||
                t.scope.spaceId !== first.scope.spaceId ||
                t.scope.threadId !== first.scope.threadId ||
                t.scope.botId !== first.scope.botId,
            ) ||
            new Set(allowed.map((t) => t.ordinal)).size !== allowed.length ||
            new Set(allowed.map((t) => t.inferenceId)).size !== allowed.length
          )
            return null;
          let value: unknown;
          if (inferenceId) {
            const record = DebugRecordSchema.parse(await s.read(first));
            if (record.metrics.injectedText !== null) {
              const text = record.metrics.injectedText;
              if (
                record.observation !== "sent" ||
                (!s.verifiedFragment?.(record) &&
                  JSON.stringify(PositionSixFieldsSchema.parse(JSON.parse(text))) !== text)
              )
                return null;
            }
            if (
              record.replyId !== first.replyId ||
              record.turnId !== first.turnId ||
              record.inferenceId !== inferenceId ||
              record.ordinal !== first.ordinal
            )
              return null;
            value = DebugRecordSchema.parse({ ...record, entry });
          } else if (!turnId)
            value = {
              replyId: first.replyId,
              turnId: first.turnId,
              ...(first.lookupId ? { lookupId: first.lookupId, spaceId: first.scope.spaceId } : {}),
              ...(isAction ? { action: "positionDebug" } : {}),
            };
          else
            value = allowed
              .sort((a, b) => a.ordinal - b.ordinal)
              .map(({ turnId, replyId, inferenceId, ordinal }) => ({
                turnId,
                replyId,
                inferenceId,
                ordinal,
              }));
          for (const t of allowed) await s.audit(t, entry, "allowed");
          if (!(await s.current(allowed)) || allowed.some((t) => !matches(s, t))) return null;
          return value;
        });
        if (output === missing) return c.json({ error: "未找到可查看的调试记录" }, 404);
        if (output === restricted) {
          c.header("X-Torchling-Debug-Denial", "record");
          return deny();
        }
        return output == null ? deny() : c.json(output);
      } catch {
        return deny();
      }
    },
  );
}
