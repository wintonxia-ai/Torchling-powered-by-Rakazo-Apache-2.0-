import { createHash } from "node:crypto";
import {
  editableEvolutionComponent,
  evidenceCitation,
  governanceStatusLabels,
} from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { mountGovernanceEvidence } from "./governance-evidence.js";

const origin = "https://example.test";
const headers = { origin, cookie: "session=fixture", "content-type": "application/json" };
const subject = { targetKind: "judgment", targetId: "J-1" };
const source = {
  ...subject,
  sourceVersion: "v1",
  sourceSha256: createHash("sha256").update("prices").digest("hex"),
  locationRef: "line:3",
  quotedExcerpt: "  35  ",
};
const session = {
  sessionId: "test-session",
  actor: {
    userId: "staff",
    spaceId: "home",
    email: "staff@example.test",
    isDeploymentOwner: false,
  },
};

function fixture(role: string | null = "admin") {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("evidence_org_role")) return { rows: [{ role }] };
    if (sql.includes("count(DISTINCT")) return { rows: [{ count: 1 }] };
    if (sql.includes("AS stale")) return { rows: [{ stale: true, statusTier: "owner_approved" }] };
    return { rows: [] };
  });
  const release = vi.fn();
  const connect = vi.fn(async () => ({ query, release }));
  const app = new Hono();
  const resolve = vi.fn(async (): Promise<typeof session | null> => session);
  mountGovernanceEvidence(app, { connect } as unknown as Pool, "org", origin, resolve);
  const post = (path: string, body: unknown, override: Record<string, string> = {}) =>
    app.request(`/api/v1/torchling/governance-evidence/${path}`, {
      method: "POST",
      headers: { ...headers, ...override },
      body: JSON.stringify(body),
    });
  return { post, connect, resolve, query, release };
}

it("distinguishes integrity, evidence, evaluation and approval", () => {
  expect(governanceStatusLabels).toEqual({
    digest_intact: "摘要完整",
    evidence_satisfied: "证据要求满足",
    independent_eval_passed: "独立评测通过",
    owner_approved: "负责人已批准",
  });
});
it("normalizes the source digest while preserving the quoted bytes", () => {
  expect(
    evidenceCitation.parse({ ...source, sourceSha256: source.sourceSha256.toUpperCase() }),
  ).toEqual(source);
  for (const invalid of [
    { sourceVersion: " " },
    { sourceSha256: "abc" },
    { locationRef: "page:0" },
    { quotedExcerpt: "\t " },
  ]) {
    expect(evidenceCitation.safeParse({ ...source, ...invalid }).success).toBe(false);
  }
});

it("rejects other origins, non-JSON, service credentials and missing sessions before checkout", async () => {
  const { post, connect, resolve } = fixture();
  expect((await post("citations", source, { origin: "https://other.test" })).status).toBe(403);
  expect((await post("citations", source, { "content-type": "text/plain" })).status).toBe(415);
  expect((await post("citations", source, { authorization: "Bearer fixture" })).status).toBe(403);
  expect((await post("citations", source, { cookie: "" })).status).toBe(401);
  resolve.mockResolvedValueOnce(null);
  expect((await post("citations", source)).status).toBe(401);
  expect(connect).not.toHaveBeenCalled();
});

it("checks database role on reads and rolls back if revoked", async () => {
  const { post, query, release } = fixture(null);
  expect((await post("citations/count", subject)).status).toBe(403);
  expect(query).toHaveBeenLastCalledWith("ROLLBACK");
  expect(release).toHaveBeenCalledOnce();
  expect(query.mock.calls.some(([sql]) => sql.includes("count(DISTINCT"))).toBe(false);
});

it("uses the authenticated organization and target for distinct counts", async () => {
  const { post, query } = fixture();
  expect(await (await post("citations/count", subject)).json()).toEqual({
    ok: true,
    data: { distinctSources: 1 },
  });
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("count(DISTINCT (source_sha256,source_version))"),
    ["org", "judgment", "J-1"],
  );
  expect(query).toHaveBeenLastCalledWith("COMMIT");
  expect((await post("citations/count", { ...subject, orgId: "other" })).status).toBe(400);
});

it("withholds the previous decision on a stale receipt", async () => {
  const { post } = fixture();
  const res = await post("receipts/freshness", {
    receiptId: "2c42799b-d3e3-48ac-a095-73cae8ba8ac3",
    currentArtifactSha256: source.sourceSha256,
  });
  expect(await res.json()).toEqual({ ok: true, data: { stale: true, statusTier: null } });
});

it("permits only declared editable components and rejects a mixed proposal as a whole", async () => {
  const { post } = fixture();
  const components = editableEvolutionComponent.options;
  expect((await post("components/validate", { components })).status).toBe(200);
  for (const blocked of [
    "guardrails",
    "permissions",
    "approvals",
    "rls_boundary",
    "audit_policy",
    "spending_cap",
    "unknown",
  ]) {
    const res = await post("components/validate", { components: ["skill_pack", blocked] });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: "FORBIDDEN_GOVERNANCE_COMPONENT" });
  }
});

it("blocks protected components on direct attribution and library writes", async () => {
  const { post, query } = fixture();
  for (const path of ["attributions", "experiences"]) {
    const res = await post(path, { componentId: "permissions" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: "FORBIDDEN_GOVERNANCE_COMPONENT" });
  }
  expect(query.mock.calls.some(([sql]) => sql.includes("INSERT"))).toBe(false);
});

it("does not accept client-supplied evaluators or an approval without a prior receipt", async () => {
  const { post } = fixture();
  const receipt = {
    runId: "r",
    subjectKind: "skill_admission",
    subjectId: "s",
    artifactSha256: source.sourceSha256,
    fixtureSha256: source.sourceSha256,
    outputSha256: source.sourceSha256,
    statusTier: "digest_intact",
  };
  expect((await post("receipts", { ...receipt, evaluatorId: "other" })).status).toBe(400);
  expect((await post("receipts", { ...receipt, statusTier: "owner_approved" })).status).toBe(400);
});
