import { createPublicKey } from "node:crypto";
import {
  confidential,
  ExternalError,
  externalClient,
  externalId,
  externalNode,
  noticeDetail,
  noticeText,
  taskPolicy,
} from "@rakazo/contracts/external-ai-org";
import type { Pool } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import type { StreamSignals } from "./acl.js";
import { jsonBody } from "./auth.js";
import { allowedUrl } from "./tools-proxy.js";

const mutation = { clientId: externalId, expectedVersion: z.int().positive() };
const adminAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("policy"), botId: externalId, policy: taskPolicy }),
  z.strictObject({
    action: z.literal("create"),
    requestId: z.uuid(),
    name: z.string().trim().min(1).max(60),
    charter: z.string().min(1).max(4000),
    nodes: z.array(externalNode).min(1).max(16),
    client: externalClient,
  }),
  z.strictObject({
    action: z.literal("replace"),
    ...mutation,
    botId: externalId,
    replacementId: externalId,
    replacementName: z.string().trim().min(1).max(120),
  }),
  z.strictObject({
    action: z.literal("publish"),
    ...mutation,
    canaryPercent: z.int().min(0).max(100),
  }),
  z.strictObject({
    action: z.literal("offline"),
    ...mutation,
    offlineNotice: z.union([noticeText, z.literal("")]).optional(),
    offlineNoticeDetail: noticeDetail.optional(),
  }),
  z.strictObject({ action: z.literal("audit"), clientId: externalId }),
]);
type Identity = { sessionId: string; actor: { userId: string; spaceId: string } };
export function mountExternalAdmin(
  app: Hono,
  pool: Pool,
  org: string,
  webOrigin: string,
  session: (req: Request) => Promise<Identity | null>,
  signals?: StreamSignals,
) {
  app.post("/api/v1/torchling/org/external-services", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const { headers } = c.req.raw;
    if (
      headers.has("x-api-key") ||
      headers.has("x-bot-token") ||
      headers.get("origin") !== webOrigin ||
      headers.get("content-type")?.split(";")[0]?.trim() !== "application/json"
    )
      return c.json({ code: "FORBIDDEN" }, 403);
    const current = await session(c.req.raw);
    if (!current) return c.json({ code: "FORBIDDEN" }, 403);
    try {
      const cmd = await jsonBody(c.req.raw, adminAction);
      if (confidential(JSON.stringify(cmd), "enterprise_readonly"))
        throw new ExternalError(400, "INVALID_BODY");
      if (cmd.action === "create") {
        const { client, nodes } = cmd;
        if (
          new Set(nodes.map((n) => n.nodeId)).size !== nodes.length ||
          new Set(client.tools.map((t) => t.toolId)).size !== client.tools.length
        )
          throw new ExternalError(400, "INVALID_BODY");
        try {
          if (
            !client.publicKey.startsWith("-----BEGIN PUBLIC KEY-----") ||
            createPublicKey(client.publicKey).asymmetricKeyType !== "ed25519"
          )
            throw Error();
          for (const t of client.tools) allowedUrl(t.endpointUrl, client.allowedToolHosts);
        } catch {
          throw new ExternalError(400, "INVALID_CONFIGURATION");
        }
      }
      const db = await pool.connect();
      let broken = false;
      try {
        await db.query("BEGIN");
        await db.query(
          "SELECT set_config('app.org_id',$1,true),set_config('app.user_id',$2,true),set_config('app.space_id',$3,true),set_config('app.rls_bypass','off',true)",
          [org, current.actor.userId, current.actor.spaceId],
        );
        const result = (
          await db.query("SELECT torchling_governance.external_admin($1,$2,$3::jsonb) AS result", [
            org,
            current.sessionId,
            cmd.action === "offline" && cmd.offlineNoticeDetail
              ? {
                  action: cmd.action,
                  clientId: cmd.clientId,
                  expectedVersion: cmd.expectedVersion,
                  offlineNotice: JSON.stringify(cmd.offlineNoticeDetail),
                }
              : cmd,
          ])
        ).rows[0]?.result;
        await db.query("COMMIT");
        if (cmd.action === "offline" || cmd.action === "replace" || cmd.action === "publish")
          signals?.changed(org, cmd.clientId, result.version);
        return c.json(result);
      } catch (err) {
        try {
          await db.query("ROLLBACK");
        } catch {
          broken = true;
        }
        throw err;
      } finally {
        db.release(broken);
      }
    } catch (err) {
      if (err instanceof ExternalError) return c.json({ code: err.code }, err.status);
      const code = err && typeof err === "object" && "code" in err ? err.code : "";
      if (code === "42501") return c.json({ code: "FORBIDDEN" }, 403);
      if (code === "40001" || code === "23505") return c.json({ code: "VERSION_CONFLICT" }, 409);
      if (code === "23514") return c.json({ code: "PUBLIC_BOT_POLICY_REQUIRED" }, 400);
      return c.json({ code: "SERVICE_UNAVAILABLE" }, 503);
    }
  });
}
