import { createHash } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { engineeringTrialProfiles } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { engineeringCapabilities } from "./engineering-capabilities.js";

export function mountEngineeringFiles(
  app: Hono,
  db: PrismaClient,
  sessionFor: (r: Request) => Promise<{ actor: Actor } | null>,
) {
  app.get("/api/v1/torchling/engineering-artifacts/:task/:digest", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录" }, 401);
    const task = c.req.param("task"),
      hash = c.req.param("digest");
    if (
      !z.uuid().safeParse(task).success ||
      !/^[a-f0-9]{64}$/.test(hash)
    )
      return c.notFound();
    const [subject] = await db.$queryRaw<{org:string;bot:string}[]>`SELECT org,bot FROM torchling_governance.engineering_requests WHERE task_id=${task}::uuid AND uid=${session.actor.userId} AND delivery_id IS NOT NULL`;
    const cfg = engineeringTrialProfiles().find(p => p.user === session.actor.userId && p.organization_id === subject?.org && p.bot_id === subject?.bot);
    if (!cfg) return c.notFound();
    const [ref] = await db.$queryRaw<
      { kind: string; size: number; grant_id: string }[]
    >`SELECT a->>'kind' AS kind,(a->>'bytes')::int AS size,q.grant_id FROM torchling_governance.engineering_requests q CROSS JOIN LATERAL jsonb_array_elements(q.evidence) a JOIN public.member m ON true
 JOIN public."user" u ON u.id=m."userId" WHERE q.org=${cfg.organization_id} AND q.bot=${cfg.bot_id} AND q.uid=${cfg.user} AND m."organizationId"=q.org AND m."userId"=q.uid AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL AND q.task_id=${task}::uuid AND q.delivery_id IS NOT NULL AND a->>'sha256'=${hash}
 AND (EXISTS(SELECT 1 FROM torchling_governance.public_bot_catalog w JOIN public.spaces s ON s.id=w.space JOIN public.bots b ON b.id=w.bot AND b."spaceId"=s.id LEFT JOIN torchling_governance.representative_posts p ON p.bot=b.id LEFT JOIN torchling_governance.workspace_requests ar ON ar.id=p.request AND ar.org=w.org AND ar.state='approved' AND ar.result_id=b.id WHERE w.org=q.org AND b.id=q.bot AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND (p.recipients IS NULL OR q.uid=ANY(p.recipients) OR ar.applicant=q.uid))
 OR EXISTS(SELECT 1 FROM torchling_governance.workflow_engineering_jobs j
 JOIN torchling_governance.workflow_instances i ON i.id=j.instance AND i.org=q.org AND i.owner_id=q.uid AND i.space_id=${session.actor.spaceId}
 JOIN torchling_governance.current_private_coordinators g ON g.org=i.org AND g.owner_id=i.owner_id AND g.bot=i.coordinator AND g.space_id=i.space_id AND g.revision=i.grant_revision
 JOIN torchling_governance.workflow_node_engineering_roles r ON r.org=i.org AND r.uid=i.owner_id AND r.home=i.space_id AND r.bot=q.bot AND r.role_key=j.role_key
 WHERE j.request_id=q.request_id AND j.role_key='private/ROLE-015' AND q.work_order IS NOT NULL))`;
    if (!ref || ref.size > 1024 * 1024) return c.notFound();
    try {
      const caps = await engineeringCapabilities(
        cfg.organization_id,
        cfg.bot_id,
        cfg.base_url,
        cfg.capability_bearer,
      );
      if (
        !caps.grants.some(
          (g) =>
            g.id === ref.grant_id &&
            g.state === "active" &&
            g.project === cfg.project_id &&
            g.repository === cfg.repository_ref &&
            g.branch === cfg.branch &&
            g.operations.includes("read"),
        )
      )
        return c.json({ error: "工程读取授权已失效" }, 403);
      const r = await fetch(cfg.base_url + "/api/v1/tasks/" + task + "/artifacts/" + hash, {
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: { authorization: "Bearer " + cfg.connector_bearer },
      });
      if (!r.ok || !r.body) throw Error();
      const reader = r.body.getReader(),
        chunks: Uint8Array[] = [];
      let bytes = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 6500000) {
          await reader.cancel();
          throw Error();
        }
        chunks.push(value);
      }
      const file = z
        .object({ kind: z.string(), sha256: z.string(), content: z.string() })
        .parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (
        file.kind !== ref.kind ||
        file.sha256 !== hash ||
        Buffer.byteLength(file.content) !== ref.size ||
        createHash("sha256").update(file.content).digest("hex") !== hash
      )
        throw Error();
      c.header("Content-Disposition", 'attachment; filename="' + ref.kind + '.txt"');
      c.header("X-Content-Type-Options", "nosniff");
      return c.text(file.content);
    } catch {
      return c.json({ error: "未能读取已校验的工程成果" }, 503);
    }
  });
}
