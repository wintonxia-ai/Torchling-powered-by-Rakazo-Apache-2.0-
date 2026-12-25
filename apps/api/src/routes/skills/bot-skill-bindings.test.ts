import type { Pool } from "@rakazo/db";
import { officeSkillCatalog } from "@rakazo/db/stage-a";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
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

    const client = {
      query: async (sql: string, params: unknown[] = []) => {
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

    // Privileged builtins are rejected before hitting DB (400 for evolution/harness/aliases, 403 for platform_builtin/gov)
    for (const blocked of [
      "builtin:evolution:diagnose-propose",
      "builtin:harness:engineering-gate",
      "builtin:Rakazo",
      "builtin:Interrogate",
    ]) {
      const res = await post({
        action: "mount",
        botId,
        skill: blocked,
        version: "a".repeat(64),
        sourceKind: "official",
        expectedRevision: 2,
      });
      expect(res.status).toBe(400);
    }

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
      (s) => s.id === "builtin:torchling:owner-plain-briefing",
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
      slotSummary: { used: number; limit: number; remaining: number };
      items: { skill: string; lifecycleState: string; canEvict: boolean }[];
    };
    expect(listData.slotSummary).toEqual({ used: 4, limit: 5, remaining: 1 });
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

    // Security: privileged builtins in swap rejected with 400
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
    expect(privRes.status).toBe(400);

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
