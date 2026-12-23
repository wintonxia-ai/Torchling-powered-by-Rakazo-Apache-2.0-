import type { Pool } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import type { Context } from "hono";
import { z } from "zod";

const input = z.strictObject({
  botId: z.string().min(1).max(180),
  requestId: z.uuid(),
  expectedVersion: z.int32().nonnegative(),
  nextMessageSeq: z.int32().nonnegative(),
});
export async function newTopic(
  c: Context,
  pool: Pool,
  org: string,
  session: { actor: { spaceId: string; userId: string }; sessionId?: string | null } | null,
) {
  c.header("Cache-Control", "no-store");
  if (
    !session?.sessionId ||
    !c.req.header("origin") ||
    c.req.header("x-rakazo-space-id") !== session.actor.spaceId
  )
    return c.json({ error: "当前会话不可用" }, 403);
  const parsed = input.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "请刷新后重试" }, 400);
  const { botId, requestId, expectedVersion, nextMessageSeq } = parsed.data;
  const { spaceId, userId } = session.actor;
  try {
    const {
      rows: [row],
    } = await runAsTenant(session.actor, () =>
      pool.query<{ generation: number; startSeq: number }>(
        `SELECT d.generation,d.start_seq AS "startSeq" FROM public.session ss
 CROSS JOIN LATERAL torchling_governance.open_topic($1,$2,ss."userId",$4,$5,$6,$7,$8) d
 WHERE ss.id=$9 AND ss."userId"=$3 AND ss."expiresAt">now() AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=$1)`,
        [
          org,
          spaceId,
          userId,
          c.req.param("threadId"),
          botId,
          requestId,
          expectedVersion,
          nextMessageSeq,
          session.sessionId,
        ],
      ),
    );
    return row ? c.json(row) : c.json({ error: "当前会话不可用" }, 403);
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      if (error.code === "42501") return c.json({ error: "仅支持本人的私人单聊" }, 403);
      if (["40001", "40P01", "23505", "55P03"].includes(String(error.code)))
        return c.json({ error: "请先停止运行或刷新会话后再试" }, 409);
    }
    throw error;
  }
}
