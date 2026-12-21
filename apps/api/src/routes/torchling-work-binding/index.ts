import { randomBytes, randomUUID } from "node:crypto";
import { workBindingOrg } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { GROUP_MEMBER_MIN } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import type { Hono } from "hono";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { check, hash, parse, uuid, WorkError } from "../torchling-work/model.js";
import { botWorkDeliveryEnabled } from "./switch.js";
import { confirmation, sessionDigest, ticketHeader, trustedPost } from "./ticket.js";

export { torchlingWorkCompletion } from "@rakazo/adapters";

export function mountTorchlingWorkBinding(
  app: Hono,
  pool: Pool,
  origin: string,
  _prisma: PrismaClient,
  sessionFor: (request: Request) => Promise<{ actor: Actor; sessionId: string } | null>,
) {
  const org = workBindingOrg();
  if (!org) return;
  app.post(
    "/api/torchling/work/:workId/binding-ticket",
    async (c, next) => {
      c.header("Cache-Control", "no-store");
      await next();
    },
    requestBodyLimit(64 * 1024),
    async (c) => {
      try {
        check(botWorkDeliveryEnabled(), 403);
        check(workBindingOrg() === org, 403);
        check(trustedPost(c.req.raw, origin) && !c.req.raw.headers.has(ticketHeader), 403);
        const session = await sessionFor(c.req.raw);
        check(session?.sessionId, 401);
        const { spaceId, userId } = session.actor;
        check(c.req.header("x-rakazo-space-id") === spaceId, 403);
        const workId = parse(uuid, c.req.param("workId"));
        const data = parse(
          confirmation,
          await c.req.json().catch((error: unknown) => {
            if (error instanceof SyntaxError) throw new WorkError(400);
            throw error;
          }),
        );
        const ticket = randomBytes(32).toString("base64url");
        const {
          rows: [issued],
        } = await runAsTenant(session.actor, () =>
          pool.query<{ expires_at: Date }>(
            `INSERT INTO torchling_governance.work_binding_tickets
           (id,ticket_digest,org,space_id,creator_id,work_id,revision,bot_id,thread_id,group_id,client_nonce,text_digest)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12
         FROM torchling_governance.work_binding_scope($3,$4,$6,$7,$8,$9,$10,$13)
         WHERE NOT EXISTS (SELECT 1 FROM public.messages WHERE "threadId"=$9 AND "clientNonce"=$11::uuid::text)
           AND NOT EXISTS (SELECT 1 FROM public.pruned_message_nonces WHERE "threadId"=$9 AND "clientNonce"=$11::uuid::text)
         ON CONFLICT DO NOTHING RETURNING confirmed_at+interval '5 minutes' AS expires_at`,
            [
              randomUUID(),
              sessionDigest(hash(ticket), session.sessionId),
              org,
              spaceId,
              userId,
              workId,
              data.expectedRevision,
              data.leadBotId,
              data.threadId,
              data.groupId,
              data.clientNonce,
              hash(data.text),
              GROUP_MEMBER_MIN,
            ],
          ),
        );
        check(issued);
        return c.json({ ticket, expiresAt: issued.expires_at.toISOString() });
      } catch (error) {
        if (error instanceof WorkError)
          return c.json({ error: error.message, code: error.code }, error.status);
        throw new Error("Work binding unavailable");
      }
    },
  );
}
