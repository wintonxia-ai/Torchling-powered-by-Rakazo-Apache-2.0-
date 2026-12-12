import { createHash, createPublicKey, verify } from "node:crypto";
import type { Pool } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../http/request-body-limit.js";

const eventSchema = z.strictObject({
  source: z.literal("NexusOne"),
  project: z.string().min(1).max(200),
  owner: z.string().min(1).max(200),
  version: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  state: z.enum(["active", "closed"]),
  id: z.uuid(),
  trace: z.uuid(),
  issuedAt: z.number().int().safe(),
  validUntil: z.number().int().safe(),
});
const path = "/api/v1/torchling/events/nexusone-project";
export function mountProjectAuthority(app: Hono, pool: Pool) {
  app.use(path, requestBodyLimit(8192));
  app.post(path, async (c) => {
    const raw = Buffer.from(await c.req.raw.arrayBuffer());
    let parsed: ReturnType<typeof eventSchema.safeParse>;
    try {
      parsed = eventSchema.safeParse(JSON.parse(raw.toString("utf8")));
    } catch {
      return c.json({ error: "Invalid event" }, 400);
    }
    if (!parsed.success) return c.json({ error: "Invalid event" }, 400);
    const e = parsed.data,
      sig = c.req.header("x-torchling-signature") ?? "";
    const signed = Buffer.concat([Buffer.from("POST " + path + "\n"), raw]);
    const digest = createHash("sha256").update(signed).digest("hex");
    const tx = await pool.connect();
    let discard = false;
    let committed = false;
    try {
      await tx.query("BEGIN");
      await tx.query("SET LOCAL lock_timeout='1s'");
      const {
        rows: [s],
      } = await tx.query(
        "SELECT *,extract(epoch FROM clock_timestamp()) AS now FROM torchling_governance.project_sources WHERE project_id=$1 FOR UPDATE",
        [e.project],
      );
      const key = s?.enabled ? createPublicKey(s.public_key_pem) : null;
      if (
        key?.asymmetricKeyType !== "ed25519" ||
        !/^[A-Za-z0-9_-]{86}$/.test(sig) ||
        !verify(null, signed, key, Buffer.from(sig, "base64url"))
      )
        return c.json({ error: "Unauthorized source" }, 401);
      const now = Number(s.now);
      if (
        Math.abs(now - e.issuedAt) > 120 ||
        e.validUntil <= now ||
        e.validUntil > e.issuedAt + 300
      )
        return c.json({ error: "Stale assertion" }, 403);
      const prior = (
        await tx.query(
          "SELECT digest FROM torchling_governance.project_events WHERE event_id=$1 OR (project_id=$2 AND version=$3)",
          [e.id, e.project, e.version],
        )
      ).rows;
      if (prior.length)
        return prior.length === 1 && prior[0].digest === digest
          ? c.json({ state: "duplicate", trace: e.trace })
          : c.json({ error: "Conflicting event" }, 409);
      const version = Number(s.version);
      if (e.version <= version) return c.json({ error: "Old event" }, 409);
      if (e.version > version + 1) {
        await tx.query(
          "UPDATE torchling_governance.project_sources SET highest_seen=greatest(highest_seen,$2) WHERE project_id=$1",
          [e.project, e.version],
        );
        await tx.query("COMMIT");
        committed = true;
        return c.json({ error: "Missing predecessor", trace: e.trace }, 409);
      }
      const {
        rows: [owner],
      } = await tx.query(
        "SELECT human_id FROM torchling_governance.source_owners o JOIN torchling_governance.principals p ON p.principal_id=o.human_id WHERE o.project_id=$1 AND o.external_id=$2 AND p.kind='human' AND p.status='active' FOR SHARE OF o,p",
        [e.project, e.owner],
      );
      await tx.query(
        `UPDATE torchling_governance.project_sources SET version=$2,highest_seen=greatest(highest_seen,$2),
        authority_epoch=authority_epoch+CASE WHEN owner_id IS DISTINCT FROM $3::uuid OR state<>$4 THEN 1 ELSE 0 END,
        owner_id=$3,state=$4,valid_until=to_timestamp($5) WHERE project_id=$1`,
        [e.project, e.version, owner?.human_id ?? null, owner ? e.state : "unknown", e.validUntil],
      );
      await tx.query("INSERT INTO torchling_governance.project_events VALUES($1,$2,$3,$4,$5)", [
        e.id,
        e.project,
        e.version,
        digest,
        e.trace,
      ]);
      await tx.query("COMMIT");
      committed = true;
      return c.json({ state: owner ? "applied" : "owner-unverified", trace: e.trace });
    } finally {
      try {
        if (!committed) await tx.query("ROLLBACK");
      } catch {
        discard = true;
      } finally {
        tx.release(discard);
      }
    }
  });
}
