import {
  editAttribution,
  evaluationReceipt,
  evidenceCitation,
  evidenceTarget,
  evolutionComponentList,
  evolutionExperience,
  experienceQuery,
  receiptFreshness,
} from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Pool } from "@rakazo/db";
import type { Hono } from "hono";
import type { z } from "zod";
import type { GovernanceEvidenceStore } from "../../../../packages/db/src/governance-evidence/index.js";
import { withGovernanceEvidence } from "../../../../packages/db/src/governance-evidence/index.js";
import { clientErrorStatus } from "../client-error-status.js";
import { parseJson, readBoundedBody } from "../http/http-body.js";
import type { SessionFor } from "../routes/torchling-customer/http.js";
import { internal } from "../routes/torchling-customer/http.js";

export function mountGovernanceEvidence(
  app: Hono,
  pool: Pool,
  org: string,
  origin: string,
  sessionFor: SessionFor,
) {
  function post<T>(
    path: string,
    schema: z.ZodType<T>,
    run: (store: GovernanceEvidenceStore, data: T) => Promise<unknown>,
  ) {
    app.post(`/api/v1/torchling/governance-evidence/${path}`, async (c) => {
      c.header("Cache-Control", "private, no-store");
      const req = c.req.raw;
      if (req.headers.get("origin") !== origin) return c.json({ code: "INVALID_ORIGIN" }, 403);
      if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
        return c.json({ code: "JSON_REQUIRED" }, 415);
      if (new URL(req.url).search) return c.json({ code: "INVALID_REQUEST" }, 400);
      try {
        return await internal(req, sessionFor, async (session) => {
          const body = await readBoundedBody(req, 64 * 1024);
          if (body === null) return c.json({ code: "TOO_LARGE" }, 413);
          const result = await withGovernanceEvidence(pool, org, session, async (store) => {
            const input = schema.safeParse(parseJson(body));
            if (!input.success) {
              const forbidden = input.error.issues.some(
                (issue) => issue.message === "FORBIDDEN_GOVERNANCE_COMPONENT",
              );
              throw new ClientError(
                "BAD_REQUEST",
                "请求内容无效",
                forbidden ? "FORBIDDEN_GOVERNANCE_COMPONENT" : "INVALID_REQUEST",
              );
            }
            return run(store, input.data);
          });
          return c.json({ ok: true, data: result });
        });
      } catch (error) {
        if (error instanceof ClientError)
          return c.json({ code: error.code }, clientErrorStatus(error.kind));
        const code = error instanceof Error && "code" in error ? error.code : null;
        if (code === "42501") return c.json({ code: "FORBIDDEN" }, 403);
        if (code === "23514" || code === "23503") return c.json({ code: "INVALID_EVIDENCE" }, 400);
        if (code === "23505") return c.json({ code: "CONFLICT" }, 409);
        return c.json({ code: "UNAVAILABLE" }, 503);
      }
    });
  }

  post("citations", evidenceCitation, (db, input) => db.addCitation(input));
  post("citations/count", evidenceTarget, async (db, input) => ({
    distinctSources: await db.countDistinctSources(org, input.targetKind, input.targetId),
  }));
  post("receipts", evaluationReceipt, (db, input) => db.appendReceipt(input));
  post("receipts/freshness", receiptFreshness, (db, input) =>
    db.checkReceiptFreshness(input.receiptId, input.currentArtifactSha256),
  );
  post("components/validate", evolutionComponentList, async (_db, input) => input);
  post("attributions", editAttribution, (db, input) => db.addAttribution(input));
  post("experiences", evolutionExperience, (db, input) => db.addExperience(input));
  post("experiences/query", experienceQuery, (db, input) => db.listExperiences(input.domain));
}
