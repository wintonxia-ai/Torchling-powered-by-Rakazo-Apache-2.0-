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
});
