import { IdSchema } from "@rakazo/contracts/stage-a";
import type { Hono } from "hono";
// The existing appointment authority is the only source of mandates. Being an
// administrator or appearing in a workspace directory does not imply eligibility.
export function mountApprovers(
  app: Hono,
  read: (req: Request) => Promise<{ applicant: string; eligible: readonly string[] } | null>,
) {
  app.get("/api/v1/torchling/stage-a/approvers", async (c) => {
    c.header("Cache-Control", "private, no-store");
    if (new URL(c.req.url).search) return c.body(null, 400);
    try {
      const current = await read(c.req.raw);
      if (!current) return c.body(null, 403);
      const uid = IdSchema.parse(current.applicant);
      return c.json({
        uid,
        approverIds: [...new Set(current.eligible.map((x) => IdSchema.parse(x)))].filter(
          (x) => x !== uid,
        ),
      });
    } catch {
      return c.body(null, 503);
    }
  });
}
