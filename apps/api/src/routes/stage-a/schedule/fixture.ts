import { execFileSync } from "node:child_process";
import { DebugRecordSchema } from "@rakazo/contracts/stage-a";

import { multiPositionAfterTool as ex } from "@rakazo/contracts/stage-a/fixtures";
import { Hono } from "hono";
import type { DebugReader } from "./debug.js";
import { mountScheduleDebug } from "./debug.js";

const samples = JSON.parse(
  execFileSync(
    process.execPath,
    ["--import", "tsx", "packages/adapters/src/stage-a/schedule/trace.test-support.mjs"],
    { encoding: "utf8", windowsHide: true, timeout: 20000 },
  ),
);

// Offline fixture, never registered by the application.
export function scenario() {
  const app = new Hono();
  const log: string[] = ["allow/I1/v7", "reserve/I1", "receipt/I1"];
  const auditTrail = (actor: string) => {
    if (actor !== "approved-auditor") throw Error("Unapproved audit");
    return Object.freeze([...log]);
  };
  const scope = ex.before.scope;
  let revoked = false,
    edited = false,
    finished = false,
    epoch = 0;
  const targets = [ex.before, ex.after].map((item, i) => ({
    scope,
    replyId: "R",
    turnId: "turn",
    ordinal: i + 1,
    inferenceId: item.trace.inferenceId,
  }));
  mountScheduleDebug(app, async (req, read) => {
    const role = req.headers.get("fixture");
    const initial = epoch;
    const admin = role === "admin" && !revoked;
    const audit = role === "audit";
    const allowed = () => initial === epoch && (audit || !revoked);
    const session: DebugReader = {
      actor: scope.userId,
      orgId: scope.orgId,
      admin,
      approvals:
        role === "admin" || role === "member"
          ? []
          : [
              {
                approvedBy: "independent",
                scope,
                validUntil: role === "expired" ? "2000-01-01" : "2099-01-01",
                inferences: audit ? ["I1", "I2"] : ["I1"],
              },
            ],
      resolve: async () =>
        targets
          .slice(0, role === "empty" ? 0 : finished ? 2 : 1)
          .map((t) => (role === "other" ? { ...t, scope: { ...scope, userId: "other" } } : t)),
      canRead: async () => role !== "denied" && allowed(),
      current: async () => allowed(),
      audit: async (t, entry, outcome) => {
        log.push([role, entry, t.inferenceId, outcome].join("/"));
      },
      read: async (t) => {
        const pin = t.inferenceId === "I1" ? ex.before.position : ex.after.position;
        if (!pin) throw Error();
        log.push(`read/${role}/${t.inferenceId}/v${pin.primary.rev}/${pin.contentDigest}`);
        return DebugRecordSchema.parse(samples[t.inferenceId].record);
      },
    };
    return read(session);
  });
  app.get("/api/v1/torchling/workspaces", (c) => c.json({ uid: scope.userId }));
  function request(path: string, role = "admin") {
    return app.request(path, { headers: { fixture: role } });
  }
  function edit() {
    edited = true;
    log.push("edit/v8");
  }
  function revoke() {
    epoch++;
    revoked = true;
    log.push("revoke/debug");
  }
  function tool() {
    log.push("tool/receipt");
  }
  async function next(deny?: "tool" | "data" | "disabled" | "ban" | "appointment") {
    const result = samples.outcomes[deny ?? ""];
    log.push(...result.log);
    finished = result.ok;
    return finished;
  }
  return {
    app,
    request,
    log,
    auditTrail,
    edit,
    revoke,
    tool,
    next,
    newRevision: () => (edited ? "8" : "7"),
  };
}
