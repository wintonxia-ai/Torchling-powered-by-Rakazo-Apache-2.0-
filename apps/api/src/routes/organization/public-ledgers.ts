import type { Auth } from "@rakazo/auth";
import { appendFields, monthlyRow, policyFields } from "@rakazo/contracts/public-ledger";
import type { Pool } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson, readBoundedBody } from "../../http/http-body.js";
import type { SessionFor } from "../torchling-customer/http.js";

const id = z.uuid(),
  name = z.string().trim().min(1).max(160);
const version = z.int().positive();
const link = { publicBotId: name, aliasRole: z.string().trim().max(80).optional() };
const links = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("link"), ...link }),
  z.strictObject({ action: z.literal("unlink"), publicBotId: name, version }),
  z.strictObject({ action: z.literal("replace"), ...link, replacementId: name, version }),
]);
const mutation = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("configure"),
    version: z.int().nonnegative(),
    ...policyFields,
    writeMode: z.enum(["none", "scoped_ledger_write"]),
  }),
  z.strictObject({
    action: z.literal("finalize_draft"),
    draftId: id,
    idempotencyKey: id,
    type: z.enum(["purchase", "sale"]),
    contractNo: name,
    counterparty: name,
    subject: name,
    payment: z.string().trim().min(1).max(500),
    amount: z.string().regex(/^\d{1,14}(\.\d{1,2})?$/),
  }),
  z.strictObject({
    action: z.literal("confirm"),
    entries: z
      .array(z.strictObject({ confirmsEntryId: id, idempotencyKey: id }))
      .min(1)
      .max(200),
  }),
  z.strictObject({
    action: z.literal("correct"),
    ...appendFields,
    reversesEntryId: id,
    replacement: z.strictObject({
      row: appendFields.row,
      idempotencyKey: id,
      sourceNote: appendFields.sourceNote,
    }),
  }),
  z.strictObject({ action: z.literal("import"), rows: z.array(monthlyRow).min(1).max(200) }),
]);
const query = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("draft"), draftId: id }),
  z.strictObject({ action: z.enum(["policy", "drafts"]) }),
]);
const prefix = "/api/v1/torchling/";
export function mountPublicLedgers(
  app: Hono,
  pool: Pool,
  org: string,
  origin: string,
  sessionFor: SessionFor,
  auth: Pick<Auth, "hasRecentIdentityConfirmation">,
) {
  app.on(
    ["GET", "POST"],
    [`${prefix}public-bots/:botId/ledger`, `${prefix}ai-orgs/:team/linked-public-bots`],
    async (c) => {
      c.header("Cache-Control", "private, no-store");
      const request = c.req.raw,
        write = request.method === "POST",
        team = c.req.param("team");
      if (
        request.headers.has("x-api-key") ||
        request.headers.has("x-bot-token") ||
        ((write || request.headers.has("origin")) && request.headers.get("origin") !== origin) ||
        (write && request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
      )
        return c.json({ error: "请求来源无效" }, 403);
      const session = await sessionFor(request);
      if (!session?.sessionId) return c.json({ error: "请先登录" }, 401);
      const { userId, spaceId } = session.actor;
      if ((request.headers.get("x-rakazo-space-id") ?? spaceId) !== spaceId)
        return c.json({ error: "工作空间不匹配" }, 403);
      const target = team ? id.safeParse(team) : name.safeParse(c.req.param("botId"));
      const text = write ? await readBoundedBody(request, 2097152) : "";
      if (text === null) return c.json({ error: "请求过大，请分批提交" }, 413);
      const body = write ? parseJson(text) : c.req.query();
      const parsed = (
        team
          ? write
            ? links
            : z.strictObject({ action: z.enum(["list", "candidates"]) })
          : write
            ? mutation
            : query
      ).safeParse(body);
      if (!target.success || !parsed.success)
        return c.json({ error: "请检查岗位、单据或请求字段" }, 400);
      const { action, ...input } = parsed.data;
      if (
        action === "configure" &&
        !(await auth.hasRecentIdentityConfirmation({ userId, sessionId: session.sessionId }))
      )
        return c.json({ error: "请先验证身份" }, 403);
      const tx = await pool.connect();
      let discard = false;
      try {
        await tx.query("BEGIN");
        await tx.query("SET LOCAL lock_timeout='4s'");
        await tx.query(
          "SELECT set_config('app.org_id',$1,true),set_config('app.user_id',$2,true),set_config('app.space_id',$3,true),set_config('app.rls_bypass','off',true)",
          [org, userId, spaceId],
        );
        const result = await tx.query<{ data: object }>(
          team
            ? "SELECT torchling_governance.linked_public_bots($1,$2,$3::uuid,$4,$5::jsonb) AS data"
            : "SELECT torchling_governance.post_ledger_write($1,$3,$4,$5::jsonb,$2) AS data",
          [org, session.sessionId, target.data, action, JSON.stringify(input)],
        );
        if (!result.rows[0]?.data) throw Error("缺少岗位回执");
        await tx.query("COMMIT");
        return c.json(result.rows[0].data);
      } catch (e) {
        try {
          await tx.query("ROLLBACK");
        } catch {
          discard = true;
        }
        const code = z.object({ code: z.string() }).safeParse(e).data?.code;
        if (code === "42501") return c.json({ error: "无权访问或岗位已停用" }, 403);
        if (["23505", "40001", "40P01", "55P03"].includes(code ?? ""))
          return c.json({ error: "记录已存在或版本已变更，请刷新核对" }, 409);
        if (["23514", "22P02", "22023", "23502", "22003"].includes(code ?? ""))
          return c.json({ error: "台账格式、金额或文件大小不符合要求" }, 400);
        throw e;
      } finally {
        tx.release(discard);
      }
    },
  );
}
