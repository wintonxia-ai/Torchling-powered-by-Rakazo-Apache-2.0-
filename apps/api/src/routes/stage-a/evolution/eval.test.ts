import { randomUUID } from "node:crypto";
import type { Pool } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { evolutionBase, mountEvolutionProposals } from "./index.js";
import type { Session } from "./schemas.js";

const teamId = randomUUID(),
  caseId = randomUUID();
const origin = "https://fixture.invalid";
const base = `${evolutionBase}/eval/`;
const headers = {
  Cookie: "session=fixture",
  "x-rakazo-space-id": "space",
  Origin: origin,
  "Content-Type": "application/json",
};
const sample = {
  subjectKind: "bot",
  targetBotId: "bot",
  caseKind: "control",
  sourceRef: "run:control",
  sanitizedInput: { summary: "复核后交接" },
  expectedCriteria: ["完成交接"],
};
const run = {
  evaluatorBotId: "judge",
  proposerBotId: "lead",
  caseId,
  runStage: "baseline_eval",
  costFen: 200,
  verdict: "pass",
  scoresJson: {
    role_fulfillment: 3,
    goal_attainment: 4,
    task_quality: 5,
    proactivity: 2,
    collaboration: 4,
    resource_efficiency: 5,
  },
};

const expired = ["knowledge_patch", "policy_model_hint"].map((kind) => ({
  id: randomUUID(),
  kind,
  state: "expired",
  scope_kind: "ai_org",
  ai_org_id: teamId,
  proposer_bot_id: "lead",
  thread_id: "thread",
  owner_id: "owner",
  original_human_id: "owner",
  required_approver_id: "owner",
  diff_summary: { kind },
  created_at: new Date(0),
  expires_at: new Date(1),
}));

function setup(enabled = true) {
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
  const app = new Hono();
  const release = vi.fn();
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes("AS revoked"))
      return { rows: [{ id: teamId, leader: "lead", thread: "thread", revoked: false }] };
    if (
      sql.includes("FROM torchling_governance.a_evolution_proposals") &&
      !sql.includes("a_bot_eval_cases")
    ) {
      if (sql.startsWith("SELECT *"))
        return { rows: expired.filter((row) => row.id === params?.[0]) };
      const kinds = params?.[4];
      const rows =
        sql.includes("kind = ANY($5::text[])") && Array.isArray(kinds)
          ? expired.filter((row) => kinds.includes(row.kind))
          : expired;
      return { rows: sql.startsWith("SELECT count") ? [{ total: rows.length }] : rows };
    }
    if (sql.includes("current_user=session_user")) return { rowCount: enabled ? 1 : 0 };
    if (sql.includes("SELECT c.human_wait_exempt"))
      return { rows: params?.[5] === "judge" ? [{ human_wait_exempt: false }] : [] };
    if (sql.includes("INSERT INTO torchling_governance.a_bot_eval"))
      return { rows: [{ id: caseId }] };
    return { rows: [] };
  });
  const connect = vi.fn(async () => ({ query, release }));
  mountEvolutionProposals(app, {
    org: "org",
    origin,
    pool: { connect } as unknown as Pool,
    session: async () =>
      ({ actor: { userId: "owner", spaceId: "space" }, sessionId: "live" }) as Session,
    policies: {
      evolutionRollout: {
        orgIds: ["org"],
        spaceIds: ["space"],
        aiOrgIds: [teamId],
        allowedKinds: ["skill"],
      },
    },
  });
  const post = (path: string, input: unknown, extra = {}) =>
    app.request(base + path, {
      method: "POST",
      headers: { ...headers, ...extra },
      body: JSON.stringify(input),
    });
  return { app, post, query, release, connect };
}

it("uses the proposal session, origin and tenant checks before connecting", async () => {
  const { app, post, connect } = setup();
  expect((await app.request(`${base}cases`)).status).toBe(403);
  for (const change of [
    { Origin: "https://other.invalid" },
    { "x-rakazo-space-id": "other" },
    { "x-rakazo-bot-id": "judge" },
  ])
    expect((await post("cases", sample, change)).status).toBe(403);
  expect(connect).not.toHaveBeenCalled();
});
it("binds all three GUCs and releases a rolled-back connection on a rollout denial", async () => {
  const { post, query, release } = setup(false);
  expect((await post("cases", sample)).status).toBe(403);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("app.user_id"), [
    "org",
    "space",
    "owner",
  ]);
  expect(query).toHaveBeenLastCalledWith("ROLLBACK");
  expect(release).toHaveBeenCalledOnce();
});
it.each(["cases", "runs", "summary"])("reads %s with no shared cache", async (resource) => {
  const { app } = setup();
  const response = await app.request(base + resource, { headers });
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ items: [] });
});
it("accepts only session-scoped inserts and never mounts writes for summary", async () => {
  const { post, query } = setup();
  expect((await post("cases", sample)).status).toBe(201);
  expect((await post("runs", run)).status).toBe(201);
  expect((await post("summary", run)).status).toBe(404);
  for (const [, params] of query.mock.calls.filter(([sql]) => sql.includes("INSERT INTO")))
    expect(params?.slice(0, 4)).toEqual(["org", "space", "owner", teamId]);
});
it.each([
  { subjectKind: "human" },
  { targetBotId: undefined },
  { ownerId: "other" },
  { sourceRef: "https://example.invalid" },
  { sanitizedInput: { summary: "ok", raw: { body: "source" } } },
  { sanitizedInput: { summary: "contact@example.invalid" } },
  { expectedCriteria: ["电话 13800000000"] },
])("rejects non-Bot or unsanitized evidence %#", async (patch) => {
  const { post } = setup();
  expect((await post("cases", { ...sample, ...patch })).status).toBe(400);
});
it.each([
  [{ costFen: 201 }, 400],
  [{ evaluatorBotId: "lead" }, 403],
  [{ evaluatorBotId: "other" }, 403],
  [{ vetoTriggered: true, vetoReasons: ["security"] }, 400],
  [{ scoresJson: { ...run.scoresJson, other: 0 } }, 400],
  [{ scoresJson: { ...run.scoresJson, collaboration: "4" } }, 400],
  [{ runStage: "regression_verify" }, 400],
] as const)("rejects invalid assessments before insert %#", async (patch, status) => {
  const { post, query } = setup();
  expect((await post("runs", { ...run, ...patch })).status).toBe(status);
  expect(query.mock.calls.some(([sql]) => sql.includes("INSERT INTO"))).toBe(false);
});

it("excludes expired recommendation kinds from both the history count and page", async () => {
  const { app } = setup();
  const res = await app.request(`${evolutionBase}/history?teamId=${teamId}`, { headers });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ total: 0, items: [], nextCursor: null });
});
it.each(expired)("denies an expired $kind record before parsing the legacy diff", async (row) => {
  const { app, query } = setup();
  const res = await app.request(`${evolutionBase}/${row.id}/record`, { headers });
  expect(res.status).toBe(403);
  expect(await res.json()).toMatchObject({ code: "ACCESS_REVOKED" });
  expect(query.mock.calls.some(([sql]) => sql.includes("a_evolution_decisions"))).toBe(false);
});
it.each([
  ["cases", sample],
  ["runs", run],
] as const)(
  "enforces the UTF-8 body limit on %s before opening a transaction",
  async (resource, payload) => {
    const { app, connect } = setup();
    const json = JSON.stringify(payload);
    const body = json + " ".repeat(16 * 1024 - Buffer.byteLength(json));
    const send = (data: string) =>
      app.request(base + resource, { method: "POST", headers, body: data });
    expect((await send(`${body} `)).status).toBe(413);
    expect(connect).not.toHaveBeenCalled();
    expect((await send(body)).status).toBe(201);
  },
);
