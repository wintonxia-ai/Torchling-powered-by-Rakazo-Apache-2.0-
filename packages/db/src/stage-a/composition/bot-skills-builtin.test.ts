import type { Scope } from "@rakazo/contracts/stage-a";
import { describe, expect, it } from "vitest";
import type { EvolutionDB } from "../evolution/rollout.js";
import { botSkillCommand, equipped, liveSkillProjection } from "./bot-skills.js";
import {
  harnessSkills,
  isMountableBuiltinSkill,
  mountableBuiltinSkills,
  officeSkillCatalog,
} from "./office-skills.prompt.js";
import { PLATFORM_DEFAULT_GOVERNANCE_SKILLS } from "./platform-default-skills.js";

const scope: Scope = {
  channel: "native",
  orgId: "org-1",
  spaceId: "space-home",
  userId: "user-1",
  threadId: "thread-1",
  botId: "bot-main",
};

type EventRow = {
  org: string;
  space_id: string;
  stream_id: string;
  seq: number;
  kind: string;
  actor: string;
  object_ref: string;
  rev_after: string;
  digest: string;
  detail_ref: string;
};

function createFakeDb(options: { role?: string; service?: boolean } = {}) {
  const role = options.role ?? "ROLE-001";
  const service = options.service ?? false;
  const events: EventRow[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.includes("torchling_governance.bot_skill_command")) {
      return { rows: [{ value: { revision: 1, items: [], catalog: [], affectedTasks: 0 } }] };
    }
    if (sql.includes("INSERT INTO torchling_governance.a_event")) {
      const org = String(params[0] ?? "");
      const space_id = String(params[1] ?? "");
      const stream_id = String(params[2] ?? "");
      const kind = String(params[5] ?? "");
      const actor = String(params[6] ?? "");
      const object_ref = String(params[7] ?? "");
      const rev_after = String(params[8] ?? "");
      const digest = String(params[9] ?? "");
      const detail_ref = String(params[10] ?? "");
      const seq =
        events.filter((e) => e.org === org && e.space_id === space_id && e.stream_id === stream_id)
          .length + 1;
      events.push({
        org,
        space_id,
        stream_id,
        seq,
        kind,
        actor,
        object_ref,
        rev_after,
        digest,
        detail_ref,
      });
      return { rows: [{ event_id: `ev-${seq}`, seq: String(seq) }] };
    }
    if (sql.includes("kind='builtin-skill'")) {
      const [org, actor, space_id, stream_id] = params as string[];
      const latest = new Map<string, EventRow>();
      for (const row of events) {
        if (
          row.org === org &&
          row.actor === actor &&
          row.space_id === space_id &&
          row.stream_id === stream_id &&
          row.kind === "builtin-skill"
        ) {
          latest.set(row.object_ref, row);
        }
      }
      return {
        rows: [...latest.values()].map((row) => ({
          skill: row.object_ref,
          version: row.digest,
          detail: row.detail_ref,
          revision: row.rev_after,
        })),
      };
    }
    if (sql.includes(" AS ready")) return { rows: [{ ready: true }] };
    if (sql.includes("membership_kind") && role !== "ROLE-001" && !service) {
      return { rows: [{ team: "team-1", name: "专员", disabled: false }] };
    }
    if (sql.includes(" AS eligible")) {
      return { rows: [{ eligible: !service && (role === "ROLE-001" || role === "ROLE-011") }] };
    }
    if (sql.includes("position_revision")) {
      return service
        ? { rows: [] }
        : { rows: [{ bot: scope.botId, roles: [role], disabledBuiltinTools: [] }] };
    }
    return { rows: [] };
  };
  return { query } as unknown as EvolutionDB;
}

describe("0-SQL on-demand compliant builtin skill mounting", () => {
  it("lists compliant builtin:torchling:* / builtin:office:* skills and excludes privileged ones", async () => {
    const db = createFakeDb();
    const listing = await botSkillCommand(db, scope, "sid-1", null);
    expect(listing).not.toBeNull();
    const catalogIds = (listing as { catalog: { skill: string }[] }).catalog.map((x) => x.skill);
    expect(catalogIds).toContain("builtin:torchling:expert-panel-debate");
    expect(catalogIds).toContain("builtin:torchling:security-compliance-audit");
    expect(catalogIds).toContain("builtin:office:research-verify");
    // Already active ROLE-001 default must not duplicate in catalog
    expect(catalogIds).not.toContain("builtin:torchling:guide");
    expect(catalogIds).not.toContain("builtin:office:task-breakdown");
    // Privileged / MCP-gated builtins must never appear
    expect(catalogIds.some((id) => id.startsWith("builtin:evolution:"))).toBe(false);
    expect(catalogIds.some((id) => id.startsWith("builtin:harness:"))).toBe(false);
    expect(catalogIds).not.toContain("builtin:enterprise-norm-designer");
    expect(catalogIds).not.toContain("builtin:office:sculta-3d-parametric-cad");
    expect(JSON.stringify(listing)).not.toMatch(/"body"|"content"/);
  });

  it("mounts, overflows to suspended past 5 slots, pauses, resumes, updates params, and unbinds", async () => {
    const db = createFakeDb();
    const debate = officeSkillCatalog.find(
      (s) => s.id === "builtin:torchling:expert-panel-debate",
    )!;
    const briefing = officeSkillCatalog.find(
      (s) => s.id === "builtin:torchling:owner-plain-briefing",
    )!;

    // Mount 1st builtin (ROLE-001 has 4 defaults -> active becomes 5)
    const m1 = await botSkillCommand(db, scope, "sid-1", {
      action: "mount",
      skill: debate.id,
      version: debate.version,
      sourceKind: "official",
      expectedRevision: 1,
    });
    expect(m1).toEqual({ revision: 2, state: "enabled" });

    const eq1 = await equipped(db, scope);
    expect(eq1.some((x) => x.skill === debate.id)).toBe(true);
    const proj1 = await liveSkillProjection(db, scope);
    expect(proj1.projection.active).toHaveLength(5);
    expect(proj1.projection.active.at(-1)?.skill).toBe(debate.id);

    // Mount 2nd builtin -> succeeds in ledger, lands in suspended due to 5-slot cap
    const m2 = await botSkillCommand(db, scope, "sid-1", {
      action: "mount",
      skill: briefing.id,
      version: briefing.version,
      sourceKind: "official",
      expectedRevision: 2,
    });
    expect(m2).toEqual({ revision: 3, state: "enabled" });
    const proj2 = await liveSkillProjection(db, scope);
    expect(proj2.projection.active).toHaveLength(5);
    expect(proj2.projection.suspended.find((x) => x.skill === briefing.id)?.reason).toContain(
      "5 槽上限",
    );

    // Update params -> pause -> resume -> unbind
    const up = await botSkillCommand(db, scope, "sid-1", {
      action: "update_params",
      skill: debate.id,
      version: debate.version,
      sourceKind: "official",
      expectedRevision: 3,
      paramOverrides: { panelSize: 4 },
    });
    expect(up).toEqual({ revision: 4, state: "enabled" });

    const paused = await botSkillCommand(db, scope, "sid-1", {
      action: "pause",
      skill: debate.id,
      version: debate.version,
      sourceKind: "official",
      expectedRevision: 4,
    });
    expect(paused).toEqual({ revision: 5, state: "paused" });
    // After pausing debate, briefing promotes into the 5th active slot
    const projPaused = await liveSkillProjection(db, scope);
    expect(projPaused.projection.active.some((x) => x.skill === briefing.id)).toBe(true);
    expect(projPaused.projection.active.some((x) => x.skill === debate.id)).toBe(false);

    const resumed = await botSkillCommand(db, scope, "sid-1", {
      action: "resume",
      skill: debate.id,
      version: debate.version,
      sourceKind: "official",
      expectedRevision: 5,
    });
    expect(resumed).toEqual({ revision: 6, state: "enabled" });

    const unbound = await botSkillCommand(db, scope, "sid-1", {
      action: "unbind",
      skill: debate.id,
      version: debate.version,
      sourceKind: "official",
      expectedRevision: 6,
    });
    expect(unbound).toEqual({ revision: 7, state: "unbound" });
    const afterList = (await botSkillCommand(db, scope, "sid-1", null)) as {
      items: { skill: string }[];
      catalog: { skill: string }[];
    };
    expect(afterList.items.some((x) => x.skill === debate.id)).toBe(false);
    expect(afterList.catalog.some((x) => x.skill === debate.id)).toBe(true);
  });

  it("strictly rejects privileged skills, role defaults, wrong sourceKind, evaluator and public service bots", async () => {
    const db = createFakeDb();
    const debate = officeSkillCatalog.find(
      (s) => s.id === "builtin:torchling:expert-panel-debate",
    )!;
    const guide = officeSkillCatalog.find((s) => s.id === "builtin:torchling:guide")!;

    for (const denied of [
      "builtin:evolution:diagnose-propose",
      "builtin:evolution:independent-eval",
      ...harnessSkills.map((h) => h.id),
      "builtin:Rakazo",
      "builtin:Interrogate",
      "builtin:office:sculta-3d-parametric-cad",
    ]) {
      expect(isMountableBuiltinSkill(denied)).toBe(false);
      expect(
        await botSkillCommand(db, scope, "sid-1", {
          action: "mount",
          skill: denied,
          version: "a".repeat(64),
          sourceKind: "official",
          expectedRevision: 1,
        }),
      ).toMatchObject({ code: "SKILL_UNAVAILABLE" });
    }

    for (const readonlyId of [
      "builtin:enterprise-norm-designer",
      "platform:gov:router",
      ...PLATFORM_DEFAULT_GOVERNANCE_SKILLS.map((x) => x.skill),
    ]) {
      expect(isMountableBuiltinSkill(readonlyId)).toBe(false);
      expect(
        await botSkillCommand(db, scope, "sid-1", {
          action: "mount",
          skill: readonlyId,
          version: "a".repeat(64),
          sourceKind: "official",
          expectedRevision: 1,
        }),
      ).toMatchObject({ code: "PLATFORM_SKILL_READONLY" });
    }

    // Reject duplicate mount of an already-active role default
    expect(
      await botSkillCommand(db, scope, "sid-1", {
        action: "mount",
        skill: guide.id,
        version: guide.version,
        sourceKind: "official",
        expectedRevision: 1,
      }),
    ).toMatchObject({ code: "SKILL_UNAVAILABLE" });

    // Reject wrong sourceKind
    expect(
      await botSkillCommand(db, scope, "sid-1", {
        action: "mount",
        skill: debate.id,
        version: debate.version,
        sourceKind: "custom",
        expectedRevision: 1,
      }),
    ).toMatchObject({ code: "SKILL_UNAVAILABLE" });

    // Reject public service bots and ROLE-012 evaluator
    for (const restrictedDb of [
      createFakeDb({ service: true }),
      createFakeDb({ role: "ROLE-012" }),
    ]) {
      const list = (await botSkillCommand(restrictedDb, scope, "sid-1", null)) as {
        catalog: { skill: string }[];
      };
      expect(list.catalog).toEqual([]);
      expect(
        await botSkillCommand(restrictedDb, scope, "sid-1", {
          action: "mount",
          skill: debate.id,
          version: debate.version,
          sourceKind: "official",
          expectedRevision: 1,
        }),
      ).toMatchObject({ code: "SKILL_UNAVAILABLE" });
    }
    expect(mountableBuiltinSkills()).toHaveLength(21);
  });

  it("prioritizes personal trained skills over optional mounted builtins and bounds index description length", async () => {
    const { createHash } = await import("node:crypto");
    const debate = officeSkillCatalog.find(
      (s) => s.id === "builtin:torchling:expert-panel-debate",
    )!;
    const trainedId = "6387a6f3-232f-4447-a696-76c14e316601";
    const longWhen = "当用户询问W3D验收暗语时输出CHECK-W3D-OK。".repeat(30);
    const trainedBody = `---\nname: W3D个人技能\ndescription: ${longWhen}\n---\n\n## 操作步骤\n1. 回复 CHECK-W3D-OK\n`;
    const trainedSha = createHash("sha256").update(trainedBody, "utf8").digest("hex");
    const baseDb = createFakeDb();
    const wrappedDb = {
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes("FROM torchling_governance.bot_skill_rows")) {
          return {
            rows: [
              {
                revision: "1",
                skill: trainedId,
                version: trainedSha,
                name: "W3D个人技能",
                body: trainedBody,
                description: longWhen,
                source_kind: "trained",
                org_id: scope.orgId,
                space_id: scope.spaceId,
                owner_id: scope.userId,
                bot_id: scope.botId,
              },
            ],
          };
        }
        return (baseDb as unknown as { query: typeof wrappedDb.query }).query(sql, params);
      },
    } as unknown as EvolutionDB;

    await botSkillCommand(wrappedDb, scope, "sid-1", {
      action: "mount",
      skill: debate.id,
      version: debate.version,
      sourceKind: "official",
      expectedRevision: 1,
    });

    const eq = await equipped(wrappedDb, scope);
    const trained = eq.find((x) => x.skill === trainedId);
    expect(trained).toBeDefined();
    expect("description" in trained! && trained.description!.length).toBeLessThanOrEqual(240);
    expect(trained!.body).toBe(trainedBody);
    const mountedDebate = eq.find((x) => x.skill === debate.id);
    expect(mountedDebate && "priority" in mountedDebate ? mountedDebate.priority : undefined).toBe(
      3,
    );

    const { projection } = await liveSkillProjection(wrappedDb, scope);
    expect(projection.active).toHaveLength(5);
    expect(projection.active.some((x) => x.skill === trainedId)).toBe(true);
    expect(projection.suspended.some((x) => x.skill === debate.id)).toBe(true);
  });
});
