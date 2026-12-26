import type { Pool } from "@rakazo/db";
import { officeSkillCatalog } from "@rakazo/db/stage-a";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountPersonalPositions } from "../organization/personal-positions.js";
import { mountBotSkillBindings } from "./bot-skill-bindings.js";

const origin = "https://example.invalid";
const orgId = "org-bindings";
const spaceId = "space-home";
const userId = "user-1";
const botId = "bot-main";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("bot-skill-bindings HTTP route", () => {
  it("allows mounting compliant builtin:torchling:* skills and rejects privileged builtins", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", orgId);

    const debate = officeSkillCatalog.find(
      (s) => s.id === "builtin:torchling:expert-panel-debate",
    )!;

    const events: {
      object_ref: string;
      digest: string;
      detail_ref: string;
      rev_after: string;
    }[] = [];

    let revocations = 0;
    const client = {
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes("pg_notify('a_live_meeting_revoke'")) revocations++;
        if (sql.includes("torchling_governance.bot_skill_command")) {
          return { rows: [{ value: { revision: 1, items: [], catalog: [], affectedTasks: 0 } }] };
        }
        if (sql.includes("INSERT INTO torchling_governance.a_event")) {
          events.push({
            object_ref: String(params[7]),
            rev_after: String(params[8]),
            digest: String(params[9]),
            detail_ref: String(params[10]),
          });
          return { rows: [{ event_id: "ev-1", seq: "1" }] };
        }
        if (sql.includes("kind='builtin-skill'")) {
          return {
            rows: events.map((e) => ({
              skill: e.object_ref,
              version: e.digest,
              detail: e.detail_ref,
              revision: e.rev_after,
            })),
          };
        }
        if (sql.includes(" AS ready")) return { rows: [{ ready: true }] };
        if (sql.includes(" AS eligible")) return { rows: [{ eligible: true }] };
        if (sql.includes("position_revision")) {
          return { rows: [{ bot: botId, roles: ["ROLE-001"], disabledBuiltinTools: [] }] };
        }
        return { rows: [] };
      },
      release: () => {},
    };
    const pool = { connect: async () => client } as unknown as Pool;
    const app = new Hono();
    mountBotSkillBindings(app, pool, origin, async () => ({
      actor: { userId, spaceId } as never,
      sessionId: "sid-1",
    }));

    const post = (body: object) =>
      app.request("/api/v1/torchling/bot-skills", {
        method: "POST",
        headers: {
          cookie: "session=sid-1",
          origin,
          "x-rakazo-space-id": spaceId,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });

    // Compliant builtin:torchling:* mounts cleanly (200)
    const okRes = await post({
      action: "mount",
      botId,
      skill: debate.id,
      version: debate.version,
      sourceKind: "official",
      expectedRevision: 1,
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ revision: 2, state: "enabled" });

    const request = {
      action: "mount",
      botId,
      version: "a".repeat(64),
      sourceKind: "official",
      expectedRevision: 2,
    };
    for (const [skill, reason] of [
      ["builtin:evolution:diagnose-propose", "组织技能"],
      ["builtin:org:finance-expense-audit", "组织技能"],
      ["builtin:org:ppt-outline-deck", "组织技能"],
      ["builtin:org:sales-visit-review", "组织技能"],
      ["builtin:org:resume-screen-interview", "组织技能"],
      ["builtin:org:multi-seat-handoff-acceptance", "组织技能"],
      ["builtin:torchling:dual-bot-red-blue-review", "组织技能"],
      ["builtin:harness:engineering-gate", "限定岗位"],
      ["SK-701", "限定岗位"],
      ["torchling-bot-creator", "已归并至「建立与编入 Bot」"],
      ["torchling-routine-orchestrator", "主助手自带"],
      ["torchling/skill-engineering", "管理员专属"],
      ["builtin:Rakazo", "已归并"],
      ["builtin:Interrogate", "已归并"],
      ["builtin:office:qa-checklist", "已归并"],
      ["builtin:office:plan-review", "已归并"],
      ["SK-103", "已归并"],
    ] as const) {
      const res = await post({ ...request, skill });
      expect(res.status, skill).toBe(403);
      expect(await res.json()).toMatchObject({
        code: "MOUNT_POLICY_DENIED",
        error: expect.stringContaining(reason),
      });
    }
    for (const sourceKind of ["custom", "trained"]) {
      const res = await post({ ...request, skill: "other-private", sourceKind });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({
        code: "MOUNT_POLICY_DENIED",
        error: expect.stringContaining("私人空间"),
      });
    }
    for (const skill of ["", " ", "bad\0id", "a".repeat(161)])
      expect((await post({ ...request, skill })).status).toBe(400);
    const legacy = await post({ ...request, skill: "builtin:Interrogate", sourceKind: "custom" });
    expect(legacy.status).toBe(403);
    expect(await legacy.json()).toMatchObject({ code: "MOUNT_POLICY_DENIED" });
    expect(events).toHaveLength(1);
    const meeting = officeSkillCatalog.find((s) => s.id === "builtin:office:live-meeting")!;
    const ref = { skill: meeting.id, version: meeting.version, sourceKind: "official" };
    const rejected = await post({
      botId,
      action: "swap",
      expectedRevision: 2,
      evict: ref,
      target: { ...ref, skill: "builtin:org:finance-expense-audit", mode: "mount" },
    });
    expect(rejected.status).toBe(403);
    expect(revocations).toBe(0);
    expect((await post({ ...request, ...ref })).status).toBe(200);
    expect((await post({ ...request, ...ref, action: "pause", expectedRevision: 3 })).status).toBe(
      200,
    );
    expect(revocations).toBe(1);
    for (const readonlyId of ["builtin:enterprise-norm-designer", "platform:gov:router"]) {
      const res = await post({
        action: "mount",
        botId,
        skill: readonlyId,
        version: "a".repeat(64),
        sourceKind: "official",
        expectedRevision: 2,
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "PLATFORM_SKILL_READONLY" });
    }
  });

  it("supports GET slotSummary/lifecycleState/canEvict, mount initialState='paused', atomic swap, rollback, and security guards", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", orgId);

    const debate = officeSkillCatalog.find(
      (s) => s.id === "builtin:torchling:expert-panel-debate",
    )!;
    const briefing = officeSkillCatalog.find(
      (s) => s.id === "builtin:office:ppt-publication-deck",
    )!;
    const guide = officeSkillCatalog.find((s) => s.id === "builtin:torchling:guide")!;

    let role = "ROLE-001";
    let events: {
      object_ref: string;
      digest: string;
      detail_ref: string;
      rev_after: string;
    }[] = [];
    const savepoints = new Map<string, typeof events>();

    const client = {
      query: async (sql: string, params: unknown[] = []) => {
        const trimmed = sql.trim();
        if (trimmed.startsWith("SAVEPOINT ")) {
          savepoints.set(trimmed.slice("SAVEPOINT ".length).trim(), structuredClone(events));
          return { rows: [] };
        }
        if (trimmed.startsWith("ROLLBACK TO SAVEPOINT ")) {
          const snap = savepoints.get(trimmed.slice("ROLLBACK TO SAVEPOINT ".length).trim());
          if (snap) events = structuredClone(snap);
          return { rows: [] };
        }
        if (trimmed.startsWith("RELEASE SAVEPOINT ")) {
          savepoints.delete(trimmed.slice("RELEASE SAVEPOINT ".length).trim());
          return { rows: [] };
        }
        if (sql.includes("torchling_governance.bot_skill_command")) {
          return { rows: [{ value: { revision: 1, items: [], catalog: [], affectedTasks: 0 } }] };
        }
        if (sql.includes("INSERT INTO torchling_governance.a_event")) {
          events.push({
            object_ref: String(params[7]),
            rev_after: String(params[8]),
            digest: String(params[9]),
            detail_ref: String(params[10]),
          });
          return { rows: [{ event_id: `ev-${events.length}`, seq: String(events.length) }] };
        }
        if (sql.includes("kind='builtin-skill'")) {
          const latest = new Map<string, (typeof events)[number]>();
          for (const e of events) latest.set(e.object_ref, e);
          return {
            rows: [...latest.values()].map((e) => ({
              skill: e.object_ref,
              version: e.digest,
              detail: e.detail_ref,
              revision: e.rev_after,
            })),
          };
        }
        if (sql.includes(" AS ready")) return { rows: [{ ready: true }] };
        if (sql.includes("membership_kind") && role !== "ROLE-001") {
          return { rows: [{ team: "team-1", name: "评测官", disabled: false }] };
        }
        if (sql.includes(" AS eligible")) return { rows: [{ eligible: role === "ROLE-001" }] };
        if (sql.includes("position_revision")) {
          return { rows: [{ bot: botId, roles: [role], disabledBuiltinTools: [] }] };
        }
        return { rows: [] };
      },
      release: () => {},
    };
    const pool = { connect: async () => client } as unknown as Pool;
    const app = new Hono();
    mountBotSkillBindings(app, pool, origin, async () => ({
      actor: { userId, spaceId } as never,
      sessionId: "sid-1",
    }));

    const get = () =>
      app.request(`/api/v1/torchling/bot-skills?bot=${encodeURIComponent(botId)}`, {
        method: "GET",
        headers: {
          cookie: "session=sid-1",
          origin,
          "x-rakazo-space-id": spaceId,
        },
      });
    const post = (body: object) =>
      app.request("/api/v1/torchling/bot-skills", {
        method: "POST",
        headers: {
          cookie: "session=sid-1",
          origin,
          "x-rakazo-space-id": spaceId,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });

    // GET exposes slotSummary + lifecycleState + canEvict
    const listRes = await get();
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      revision: number;
      catalog: { skill: string; name: string; version: string; sourceKind: string }[];
      slotSummary: { used: number; limit: number; remaining: number };
      items: { skill: string; lifecycleState: string; canEvict: boolean }[];
    };
    expect(listData.slotSummary).toEqual({ used: 4, limit: 5, remaining: 1 });
    for (const id of [
      "builtin:office:sales-visit-review",
      "builtin:office:resume-screen-interview",
      briefing.id,
    ]) {
      const { name, version } = officeSkillCatalog.find((entry) => entry.id === id)!;
      expect(listData.catalog.filter((item) => item.skill === id)).toEqual([
        { skill: id, name, version, sourceKind: "official" },
      ]);
    }
    expect(listData.items.find((i) => i.skill === guide.id)).toMatchObject({
      lifecycleState: "active",
      canEvict: true,
    });

    // Mount with initialState="paused" keeps remaining=1
    const mountPaused = await post({
      action: "mount",
      botId,
      skill: debate.id,
      version: debate.version,
      sourceKind: "official",
      expectedRevision: 1,
      initialState: "paused",
    });
    expect(mountPaused.status).toBe(200);
    expect(await mountPaused.json()).toEqual({ revision: 2, state: "paused" });

    // Atomic swap: evict default guide, mount briefing -> 200
    const swapOk = await post({
      action: "swap",
      botId,
      expectedRevision: 2,
      evict: { skill: guide.id, version: guide.version, sourceKind: "official" },
      target: {
        skill: briefing.id,
        version: briefing.version,
        sourceKind: "official",
        mode: "mount",
        paramOverrides: { audience: "owner" },
      },
    });
    expect(swapOk.status).toBe(200);
    expect(await swapOk.json()).toMatchObject({
      revision: 4,
      state: "enabled",
      evicted: { skill: guide.id, state: "paused" },
      activated: { skill: briefing.id, state: "enabled" },
    });

    // Version conflict on swap -> 409 VERSION_CONFLICT
    const conflictRes = await post({
      action: "swap",
      botId,
      expectedRevision: 1,
      evict: { skill: briefing.id, version: briefing.version, sourceKind: "official" },
      target: { skill: debate.id, version: debate.version, sourceKind: "official", mode: "resume" },
    });
    expect(conflictRes.status).toBe(409);
    expect(await conflictRes.json()).toMatchObject({ code: "VERSION_CONFLICT" });

    // Step 2 failure rolls back step 1 -> 409 SKILL_UNAVAILABLE and events untouched
    const eventsBeforeFail = events.length;
    const rollbackRes = await post({
      action: "swap",
      botId,
      expectedRevision: 4,
      evict: { skill: briefing.id, version: briefing.version, sourceKind: "official" },
      target: {
        skill: debate.id,
        version: "0".repeat(64),
        sourceKind: "official",
        mode: "resume",
      },
    });
    expect(rollbackRes.status).toBe(409);
    expect(await rollbackRes.json()).toMatchObject({ code: "SKILL_UNAVAILABLE" });
    expect(events).toHaveLength(eventsBeforeFail);

    // Security: platform:gov:* & builtin:enterprise-norm-designer rejected with 403 PLATFORM_SKILL_READONLY
    for (const readonlySkill of ["platform:gov:router", "builtin:enterprise-norm-designer"]) {
      const res = await post({
        action: "swap",
        botId,
        expectedRevision: 4,
        evict: { skill: readonlySkill, version: "a".repeat(64), sourceKind: "official" },
        target: {
          skill: debate.id,
          version: debate.version,
          sourceKind: "official",
          mode: "resume",
        },
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "PLATFORM_SKILL_READONLY" });
    }

    // Security: both sides of swap must pass policy before any write
    const privRes = await post({
      action: "swap",
      botId,
      expectedRevision: 4,
      evict: {
        skill: "builtin:evolution:diagnose-propose",
        version: "a".repeat(64),
        sourceKind: "official",
      },
      target: { skill: debate.id, version: debate.version, sourceKind: "official", mode: "resume" },
    });
    expect(privRes.status).toBe(403);
    expect(await privRes.json()).toMatchObject({
      code: "MOUNT_POLICY_DENIED",
      error: expect.stringContaining("组织技能"),
    });
    const targetDenied = await post({
      action: "swap",
      botId,
      expectedRevision: 4,
      evict: { skill: briefing.id, version: briefing.version, sourceKind: "official" },
      target: { skill: "SK-702", version: debate.version, sourceKind: "trained", mode: "mount" },
    });
    expect(targetDenied.status).toBe(403);
    expect(await targetDenied.json()).toMatchObject({
      code: "MOUNT_POLICY_DENIED",
      error: expect.stringContaining("限定岗位"),
    });
    expect(events).toHaveLength(eventsBeforeFail);

    // Security: ROLE-012 evaluator rejects swap with 409 SKILL_UNAVAILABLE
    role = "ROLE-012";
    const qa = officeSkillCatalog.find((s) => s.id === "builtin:office:qa-checklist")!;
    const evalSwap = await post({
      action: "swap",
      botId,
      expectedRevision: 4,
      evict: { skill: qa.id, version: qa.version, sourceKind: "official" },
      target: { skill: debate.id, version: debate.version, sourceKind: "official", mode: "resume" },
    });
    expect(evalSwap.status).toBe(409);
    expect(await evalSwap.json()).toMatchObject({ code: "SKILL_UNAVAILABLE" });
  });
});

it("checks every personal position reference including stored refs on resume", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", orgId);
  const id = "7c1a22c2-7dcf-4f7d-b93d-5cfb4947be83";
  const own = { skill: "mine", sourceKind: "custom", version: "1" };
  const current = {
    catalog: [own],
    positions: [{ id, skillRefs: [{ skill: "SK-702", sourceKind: "official" }] }],
  };
  const writes: string[] = [];
  const client = {
    release() {},
    async query(sql: string, values: unknown[]) {
      if (sql.includes("personal_command")) {
        const { action } = JSON.parse(String(values[1]));
        if (action !== "list") writes.push(action);
        return { rows: [{ value: action === "list" ? current : { ok: true } }] };
      }
      return { rows: sql.includes("restricted_role_only") ? [{ skill: "enterprise-gpu" }] : [] };
    },
  };
  const app = new Hono();
  mountPersonalPositions(
    app,
    { connect: async () => client } as unknown as Pool,
    origin,
    async () => ({ actor: { userId, spaceId } as never, sessionId: "s" }),
  );
  const post = (body: object) =>
    app.request("/api/v1/torchling/personal-positions", {
      method: "POST",
      headers: {
        cookie: "session=s",
        origin,
        "x-rakazo-space-id": spaceId,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const create = { action: "create", name: "业务席", duties: "整理文档" };
  for (const skill of [
    "torchling-skill-creator",
    "torchling/skill-engineering",
    "builtin:org:bid-dissection-audit",
    "SK-701",
    "enterprise-gpu",
    "SK-304",
    "someone-else",
  ]) {
    const res = await post({
      ...create,
      skillRefs: [own, { skill, version: "1", sourceKind: "custom" }],
    });
    expect(res.status, skill).toBe(403);
    expect(await res.json()).toMatchObject({
      code: "MOUNT_POLICY_DENIED",
      error: expect.stringMatching(/[\u4e00-\u9fff]/),
    });
  }
  const resume = await post({ action: "resume", id, expectedRevision: 1 });
  expect(resume.status).toBe(403);
  expect(writes).toEqual([]);
  expect((await post({ ...create, skillRefs: [own] })).status).toBe(200);
  expect(writes).toEqual(["create"]);
});
