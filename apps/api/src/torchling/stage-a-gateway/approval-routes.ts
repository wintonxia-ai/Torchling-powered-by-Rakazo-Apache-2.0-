import type { Scope } from "@rakazo/contracts/stage-a";
import { DigestSchema } from "@rakazo/contracts/stage-a";
import type { Pool } from "@rakazo/db";
import {
  liveSession,
  RuntimeFailure,
  requireBindingRole,
  requireHome,
} from "@rakazo/db/stage-a/runtime";
import { z } from "zod";
import { parseJson, readBoundedBody } from "../../http/http-body.js";
import { transact } from "../stage-a-composition/status.js";
import type { ReadonlyOperations } from "./operations.js";

// mountRuntime has already authenticated the cookie, origin and workspace header.
export async function approvalRoute(
  req: Request,
  home: Scope,
  pool: Pool,
  sid: string,
  ops: ReadonlyOperations,
) {
  await transact(pool, home, async (db) => {
    await requireBindingRole(db);
    await requireHome(db, home);
    if (!(await liveSession(db, home.userId, sid))) throw new RuntimeFailure("UNAUTHORIZED");
  });
  if (
    req.method !== "POST" ||
    req.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    throw new RuntimeFailure("FORBIDDEN");
  const body = z
    .strictObject({
      approvalId: z.uuid(),
      digest: DigestSchema,
      decision: z.enum(["allow", "deny"]),
    })
    .parse(parseJson((await readBoundedBody(req, 2048)) ?? "{}"));
  await ops.decide(home, body.approvalId, body.digest, body.decision);
  return body;
}
