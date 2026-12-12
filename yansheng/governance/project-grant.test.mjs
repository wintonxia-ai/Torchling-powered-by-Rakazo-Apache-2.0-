import assert from "node:assert/strict";
import { test } from "node:test";
import { checkProjectGrant } from "./project-grant.mjs";

function fixture() {
  const identity = { principal: "agent:a", owner: "user:a", platform: "test", account: "a", bot: "a", organization: "yansheng" };
  const operation = { resource: "report:a", tool: "documents", action: "read" };
  return {
    now: 10, policyVersion: "candidate",
    actor: { ...identity, status: "active", type: "private_ai" },
    request: { ...operation, grantId: "grant:a", project: "project:a", task: "task:a" },
    grant: { ...identity, policyVersion: "candidate", id: "grant:a", status: "active", validFrom: 10, expiresAt: 20,
      project: "project:a", task: "task:a", operations: [operation], prohibitions: [] },
  };
}
for (const [name, change, expected] of [
  ["inclusive start", () => {}, "SCOPE_MATCH"],
  ["unregistered", x => { x.actor = null; }, "IDENTITY_INACTIVE"],
  ["no grant", x => { x.grant = null; }, "GRANT_INACTIVE"],
  ["another project", x => { x.request.project = "other"; }, "TASK_OUT_OF_SCOPE"],
  ["another task", x => { x.request.task = "other"; }, "TASK_OUT_OF_SCOPE"],
  ["another bot with same owner", x => { x.actor.bot = "other"; }, "IDENTITY_MISMATCH"],
  ["outbound send", x => { x.request.action = "send"; }, "ACTION_OUT_OF_SCOPE"],
  ["cannot combine tuples", x => { x.grant.operations.push({ resource: "report:b", tool: "documents", action: "write" }); x.request.action = "write"; }, "ACTION_OUT_OF_SCOPE"],
  ["exclusive expiry", x => { x.now = 20; }, "OUTSIDE_VALIDITY"],
  ["revoked", x => { x.grant.status = "revoked"; }, "GRANT_INACTIVE"],
  ["policy unavailable", x => { x.policyVersion = null; }, "POLICY_UNAVAILABLE"],
  ["policy changed", x => { x.policyVersion = "next"; }, "POLICY_VERSION_MISMATCH"],
  ["prohibition wins", x => { x.grant.prohibitions = x.grant.operations; }, "PROHIBITED"],
  ["missing prohibitions", x => { delete x.grant.prohibitions; }, "INVALID_SCOPE"],
  ["bad server clock", x => { x.now = NaN; }, "POLICY_UNAVAILABLE"],
]) {
  test(name, () => { const x = fixture(); change(x); assert.equal(checkProjectGrant(x), expected); });
}
