import type { Scope } from "@rakazo/contracts/stage-a";
import type { Pool } from "@rakazo/db";
import { accessDenied, submitEvolution } from "@rakazo/db/stage-a";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { transact } from "../../../torchling/stage-a-composition/status.js";

export const evalBodyLimit = bodyLimit({
  maxSize: 16 * 1024,
  onError: (c) =>
    c.json({ ok: false, code: "PAYLOAD_TOO_LARGE", message: "评价请求不能超过 16 KiB。" }, 413, {
      "Cache-Control": "private, no-store",
    }),
});
export type EvalResource = "cases" | "runs" | "summary";
export async function evalResponse(
  c: Context,
  pool: Pool,
  scope: Scope,
  sessionId: string,
  policies: unknown,
  resource: EvalResource,
) {
  const method = c.req.method;
  const input = method === "POST" ? await c.req.json() : c.req.query();
  try {
    const result = await transact(pool, scope, (db) =>
      submitEvolution.evaluateBots(db, scope, sessionId, policies, resource, method, input),
    );
    return c.json(result, method === "POST" ? 201 : 200);
  } catch (error) {
    // A seat or proposal may have changed since validation. Never return SQL details.
    if (error instanceof Error && "code" in error && error.code === "42501") throw accessDenied();
    throw error;
  }
}
