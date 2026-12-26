import {
  ORG_SKILL_PACKS,
  RETIRED_ORG_SKILL_PACKS,
  resolveSkillGovernanceMeta,
} from "@rakazo/contracts";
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
    expect(catalogIds).toContain("builtin:office:live-meeting");
    for (const id of [
      "builtin:office:qa-checklist",
      "builtin:office:plan-review",
      ...ORG_SKILL_PACKS.map((p) => p.id),
    ])
      expect(catalogIds).not.toContain(id);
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

  it("rotates the three optional office skills through the same fifth slot", async () => {
    const db = createFakeDb();
    type Ref = { skill: string; version: string; sourceKind: string };
    const list = async () =>
      (await botSkillCommand(db, scope, "sid-1", null)) as {
        revision: number;
        catalog: Ref[];
        slotSummary: { used: number };
      };
    let previous: Ref | undefined;
    for (const skill of [
      "builtin:office:sales-visit-review",
      "builtin:office:resume-screen-interview",
      "builtin:office:ppt-publication-deck",
    ]) {
      const { catalog, revision, slotSummary } = await list();
      expect(slotSummary.used).toBe(previous ? 5 : 4);
      const entry = catalog.find((item) => item.skill === skill)!;
      expect(entry).toMatchObject({ sourceKind: "official" });
      expect(resolveSkillGovernanceMeta(skill)).toMatchObject({
        sourceLane: "official",
        mountPolicy: "free_select",
        consumesSlot: true,
      });
      const next = { skill, version: entry.version, sourceKind: entry.sourceKind };
      const command = previous
        ? {
            action: "swap" as const,
            evict: previous,
            target: { ...next, mode: "mount" as const },
            expectedRevision: revision,
          }
        : { action: "mount", ...next, expectedRevision: revision };
      expect(await botSkillCommand(db, scope, "sid-1", command)).toMatchObject({
        state: "enabled",
      });
      const { projection, readable } = await liveSkillProjection(db, scope);
      expect(projection.active).toHaveLength(5);
      expect(readable.find((x) => x.skill === skill)).toMatchObject({
        version: entry.version,
        runtime_capability: "prompt-only",
      });
      if (previous) expect(readable.map((x) => x.skill)).not.toContain(previous.skill);
      previous = next;
    }
    expect((await list()).slotSummary.used).toBe(5);
  });

  it("blocks active and retired organization packs on every direct mutation, even with a forged source", async () => {
    const db = createFakeDb();
    for (const { id } of [...ORG_SKILL_PACKS, ...RETIRED_ORG_SKILL_PACKS]) {
      for (const action of ["mount", "resume", "pause", "unbind", "update_params"]) {
        expect(
          await botSkillCommand(db, scope, "sid-1", {
            action,
            skill: id,
            version: "1",
            sourceKind: "custom",
            expectedRevision: 0,
          }),
        ).toMatchObject({
          code: "MOUNT_POLICY_DENIED",
          error: expect.stringContaining("组织技能"),
        });
      }
    }
  });

  it("uses the locked catalog and explicit sharing, not a requested kind, to decide access", async () => {
    const custom = {
      skill: "personal-note",
      name: "私人笔记",
      sourceKind: "custom",
      version: "a".repeat(64),
    };
    const gpu = { ...custom, skill: "SK-701", sourceKind: "official" };
    const tagged = { ...gpu, skill: "enterprise-gpu" };
    const mock = (options: {
      service?: boolean;
      role?: string;
      admin?: boolean;
      shared?: boolean;
      withdrawn?: boolean;
      authorized?: boolean;
    }) => {
      const db = createFakeDb(options);
      return {
        query: async (sql: string, params: unknown[] = []) => {
          if (sql.includes("bot_skill_command")) {
            if (JSON.parse(String(params[2])).action !== "list")
              return { rows: [{ value: { revision: 2, state: "enabled" } }] };
            const items = options.authorized
              ? [{ ...gpu, kind: "role_optional", state: "paused", canToggle: true }]
              : [];
            return {
              rows: [
                {
                  value: {
                    revision: 1,
                    items,
                    catalog: [gpu, tagged, custom, { ...gpu, skill: "SK-001" }],
                  },
                },
              ],
            };
          }
          if (sql.includes("restricted_role_only")) return { rows: [{ skill: tagged.skill }] };
          if (sql.includes(" AS admin")) return { rows: [{ admin: options.admin }] };
          if (options.withdrawn && sql.includes("kind='shared-skill'"))
            return {
              rows: [{ ...custom, detail: JSON.stringify({ state: "enabled" }), revision: "1" }],
            };
          if (sql.includes("JOIN public.agent_skill_spaces"))
            return { rows: options.shared ? [{ ...custom, body: "共享说明" }] : [] };
          return db.query(sql, params);
        },
      } as unknown as EvolutionDB;
    };
    const list = async (db: EvolutionDB) => {
      const result = (await botSkillCommand(db, scope, "sid-1", null)) as {
        catalog: { skill: string }[];
      };
      return result.catalog.map((item) => item.skill);
    };
    const mount = (db: EvolutionDB, ref: typeof custom, action = "mount") =>
      botSkillCommand(db, scope, "sid-1", { ...ref, action, expectedRevision: 1 });
    const own = await list(mock({}));
    expect(own).toContain(custom.skill);
    expect(own).not.toContain(gpu.skill);
    expect(own).not.toContain(tagged.skill);
    expect(own).not.toContain("SK-001");
    expect(await list(mock({ admin: true }))).toEqual(
      expect.arrayContaining([gpu.skill, tagged.skill]),
    );
    expect(await mount(mock({ authorized: true }), gpu, "resume")).toMatchObject({
      state: "enabled",
    });
    expect(await mount(mock({ authorized: true }), gpu)).toMatchObject({
      code: "MOUNT_POLICY_DENIED",
    });
    expect(await mount(mock({}), { ...tagged, sourceKind: "trained" })).toMatchObject({
      code: "MOUNT_POLICY_DENIED",
    });
    expect(await mount(mock({}), custom)).toMatchObject({ state: "enabled" });
    for (const db of [mock({ service: true }), mock({ role: "ROLE-002" })]) {
      expect(await list(db)).not.toContain(custom.skill);
      expect(await mount(db, custom)).toMatchObject({ code: "MOUNT_POLICY_DENIED" });
    }
    const shared = mock({ role: "ROLE-002", shared: true });
    expect((await list(shared)).filter((skill) => skill === custom.skill)).toHaveLength(1);
    expect(await mount(shared, custom)).toMatchObject({ state: "enabled" });
    const withdrawn = mock({ role: "ROLE-002", withdrawn: true });
    for (const action of ["mount", "resume", "pause", "unbind"]) {
      const result = await botSkillCommand(withdrawn, scope, "sid-1", {
        ...custom,
        skill: " personal-note ",
        action,
        expectedRevision: 2,
      });
      expect(result).toMatchObject(
        action === "pause" || action === "unbind"
          ? { state: action === "pause" ? "paused" : "unbound" }
          : { code: "MOUNT_POLICY_DENIED" },
      );
    }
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
      ).toMatchObject({ code: "MOUNT_POLICY_DENIED", error: expect.any(String) });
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
    expect(mountableBuiltinSkills().some((s) => s.id === "builtin:office:live-meeting")).toBe(true);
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

  it("supports three-state slotSummary, mount with initialState='paused', default builtin pause/resume, and atomic swap with rollback", async () => {
    const debate = officeSkillCatalog.find(
      (s) => s.id === "builtin:torchling:expert-panel-debate",
    )!;
    const briefing = officeSkillCatalog.find(
      (s) => s.id === "builtin:torchling:owner-plain-briefing",
    )!;
    const audit = officeSkillCatalog.find(
      (s) => s.id === "builtin:torchling:security-compliance-audit",
    )!;
    const guide = officeSkillCatalog.find((s) => s.id === "builtin:torchling:guide")!;

    type SavepointSnapshot = {
      events: EventRow[];
      sqlRev: number;
      sqlState: Map<string, { state: string; version: string; sourceKind: string; name: string }>;
    };

    function createTransactionalFakeDb(
      options: { role?: string; service?: boolean; failSqlPause?: boolean } = {},
    ) {
      const role = options.role ?? "ROLE-001";
      const service = options.service ?? false;
      let events: EventRow[] = [];
      let sqlRev = 1;
      let sqlState = new Map<
        string,
        { state: string; version: string; sourceKind: string; name: string }
      >();
      const sqlCatalog = [
        {
          skill: "ent-sql-skill-1",
          version: "b".repeat(64),
          sourceKind: "official",
          name: "企业官方测试技能",
        },
      ];
      const savepoints = new Map<string, SavepointSnapshot>();

      const query = async (sql: string, params: unknown[] = []) => {
        const trimmed = sql.trim();
        if (trimmed.startsWith("SAVEPOINT ")) {
          const name = trimmed.slice("SAVEPOINT ".length).trim();
          savepoints.set(name, {
            events: structuredClone(events),
            sqlRev,
            sqlState: structuredClone(sqlState),
          });
          return { rows: [] };
        }
        if (trimmed.startsWith("ROLLBACK TO SAVEPOINT ")) {
          const name = trimmed.slice("ROLLBACK TO SAVEPOINT ".length).trim();
          const snap = savepoints.get(name);
          if (snap) {
            events = structuredClone(snap.events);
            sqlRev = snap.sqlRev;
            sqlState = structuredClone(snap.sqlState);
          }
          return { rows: [] };
        }
        if (trimmed.startsWith("RELEASE SAVEPOINT ")) {
          const name = trimmed.slice("RELEASE SAVEPOINT ".length).trim();
          savepoints.delete(name);
          return { rows: [] };
        }
        if (sql.includes("torchling_governance.bot_skill_command")) {
          const action = JSON.parse(String(params[2] ?? "{}")) as {
            action: string;
            skill?: string;
            version?: string;
            sourceKind?: string;
            expectedRevision?: number;
          };
          const items = [...sqlState.entries()]
            .filter(([, v]) => v.state !== "unbound")
            .map(([skill, v]) => ({
              skill,
              version: v.version,
              sourceKind: v.sourceKind,
              name: v.name,
              role: "单 Bot 挂载",
              kind: "direct",
              state: v.state,
              active: true,
              canToggle: true,
              paramOverrides: {},
              botParams: {},
            }));
          if (action.action === "list") {
            return {
              rows: [
                {
                  value: {
                    revision: sqlRev,
                    items,
                    catalog: sqlCatalog.filter((c) => !sqlState.has(c.skill)),
                    affectedTasks: 0,
                  },
                },
              ],
            };
          }
          if (action.expectedRevision !== sqlRev) {
            return { rows: [{ value: { code: "VERSION_CONFLICT" } }] };
          }
          if (action.action === "mount") {
            const found = sqlCatalog.find(
              (c) =>
                c.skill === action.skill &&
                c.version === action.version &&
                c.sourceKind === action.sourceKind,
            );
            if (!found) return { rows: [{ value: { code: "SKILL_UNAVAILABLE" } }] };
            sqlRev += 1;
            sqlState.set(found.skill, {
              state: "enabled",
              version: found.version,
              sourceKind: found.sourceKind,
              name: found.name,
            });
            return { rows: [{ value: { revision: sqlRev, state: "enabled" } }] };
          }
          if (action.action === "pause") {
            if (options.failSqlPause) {
              return { rows: [{ value: { code: "INVALID_TRANSITION" } }] };
            }
            const cur = action.skill ? sqlState.get(action.skill) : undefined;
            if (cur?.state !== "enabled") {
              return { rows: [{ value: { code: "INVALID_TRANSITION" } }] };
            }
            sqlRev += 1;
            cur.state = "paused";
            return { rows: [{ value: { revision: sqlRev, state: "paused" } }] };
          }
          if (action.action === "resume") {
            const cur = action.skill ? sqlState.get(action.skill) : undefined;
            if (cur?.state !== "paused") {
              return { rows: [{ value: { code: "INVALID_TRANSITION" } }] };
            }
            sqlRev += 1;
            cur.state = "enabled";
            return { rows: [{ value: { revision: sqlRev, state: "enabled" } }] };
          }
          return { rows: [{ value: { code: "INVALID_TRANSITION" } }] };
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
            events.filter(
              (e) => e.org === org && e.space_id === space_id && e.stream_id === stream_id,
            ).length + 1;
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
      return {
        query,
        getEvents: () => events,
        getSqlState: () => sqlState,
      } as unknown as EvolutionDB & {
        getEvents: () => EventRow[];
        getSqlState: () => Map<string, { state: string }>;
      };
    }

    const db = createTransactionalFakeDb();

    // 1. Initial GET returns slotSummary + role defaults with lifecycleState/canEvict
    const init = (await botSkillCommand(db, scope, "sid-1", null)) as {
      revision: number;
      slotSummary: { used: number; limit: number; remaining: number };
      items: { skill: string; lifecycleState: string; canEvict: boolean; canToggle: boolean }[];
    };
    expect(init.slotSummary).toEqual({ used: 4, limit: 5, remaining: 1 });
    expect(init.items.find((i) => i.skill === guide.id)).toMatchObject({
      lifecycleState: "active",
      canEvict: true,
      canToggle: true,
    });

    // 2. Mount builtin with initialState="paused" -> does not consume the 5th slot
    const mPaused = await botSkillCommand(db, scope, "sid-1", {
      action: "mount",
      skill: briefing.id,
      version: briefing.version,
      sourceKind: "official",
      expectedRevision: init.revision,
      initialState: "paused",
      paramOverrides: { tone: "plain" },
    });
    expect(mPaused).toEqual({ revision: 2, state: "paused" });
    const afterPausedMount = (await botSkillCommand(db, scope, "sid-1", null)) as {
      revision: number;
      slotSummary: { used: number; limit: number; remaining: number };
      items: {
        skill: string;
        lifecycleState: string;
        canEvict: boolean;
        paramOverrides?: Record<string, unknown>;
      }[];
    };
    expect(afterPausedMount.slotSummary).toEqual({ used: 4, limit: 5, remaining: 1 });
    expect(afterPausedMount.items.find((i) => i.skill === briefing.id)).toMatchObject({
      lifecycleState: "paused",
      canEvict: false,
      paramOverrides: { tone: "plain" },
    });

    // 3. Fill the 5th slot with debate (with paramOverrides to verify preservation on eviction)
    const m5 = await botSkillCommand(db, scope, "sid-1", {
      action: "mount",
      skill: debate.id,
      version: debate.version,
      sourceKind: "official",
      expectedRevision: 2,
      paramOverrides: { rounds: 3 },
    });
    expect(m5).toEqual({ revision: 3, state: "enabled" });
    const fullList = (await botSkillCommand(db, scope, "sid-1", null)) as {
      slotSummary: { used: number; limit: number; remaining: number };
    };
    expect(fullList.slotSummary).toEqual({ used: 5, limit: 5, remaining: 0 });

    // 4. Optimistic lock conflict on swap -> VERSION_CONFLICT, no writes
    expect(
      await botSkillCommand(db, scope, "sid-1", {
        action: "swap",
        expectedRevision: 999,
        evict: { skill: debate.id, version: debate.version, sourceKind: "official" },
        target: { skill: audit.id, version: audit.version, sourceKind: "official", mode: "mount" },
      }),
    ).toEqual({ code: "VERSION_CONFLICT" });

    // 5. Swap failure rollback: evict succeeds in step 1, target fails in step 2 -> step 1 rolled back!
    const eventCountBeforeRollback = db.getEvents().length;
    const failedSwap = await botSkillCommand(db, scope, "sid-1", {
      action: "swap",
      expectedRevision: 3,
      evict: { skill: debate.id, version: debate.version, sourceKind: "official" },
      target: {
        skill: audit.id,
        version: "0".repeat(64), // wrong digest -> SKILL_UNAVAILABLE in step 2
        sourceKind: "official",
        mode: "mount",
      },
    });
    expect(failedSwap).toEqual({ code: "SKILL_UNAVAILABLE" });
    expect(db.getEvents()).toHaveLength(eventCountBeforeRollback);
    const projAfterRollback = await liveSkillProjection(db, scope);
    expect(projAfterRollback.projection.active.some((x) => x.skill === debate.id)).toBe(true);

    // 6. Atomic swap (evict debate -> resume briefing): preserves debate params, activates briefing
    const swappedResume = await botSkillCommand(db, scope, "sid-1", {
      action: "swap",
      expectedRevision: 3,
      evict: { skill: debate.id, version: debate.version, sourceKind: "official" },
      target: {
        skill: briefing.id,
        version: briefing.version,
        sourceKind: "official",
        mode: "resume",
      },
    });
    expect(swappedResume).toMatchObject({
      revision: 5,
      state: "enabled",
      evicted: { skill: debate.id, state: "paused" },
      activated: { skill: briefing.id, state: "enabled" },
    });
    const afterSwapResume = (await botSkillCommand(db, scope, "sid-1", null)) as {
      slotSummary: { used: number; limit: number; remaining: number };
      items: {
        skill: string;
        lifecycleState: string;
        canEvict: boolean;
        paramOverrides?: Record<string, unknown>;
      }[];
    };
    expect(afterSwapResume.slotSummary).toEqual({ used: 5, limit: 5, remaining: 0 });
    expect(afterSwapResume.items.find((i) => i.skill === debate.id)).toMatchObject({
      lifecycleState: "paused",
      canEvict: false,
      paramOverrides: { rounds: 3 },
    });
    expect(afterSwapResume.items.find((i) => i.skill === briefing.id)).toMatchObject({
      lifecycleState: "active",
      canEvict: true,
    });

    // 7. Pause default builtin (guide) via swap (evict guide, mount audit) -> frees default slot via inactiveIds
    const swappedDefault = await botSkillCommand(db, scope, "sid-1", {
      action: "swap",
      expectedRevision: 5,
      evict: { skill: guide.id, version: guide.version, sourceKind: "official" },
      target: {
        skill: audit.id,
        version: audit.version,
        sourceKind: "official",
        mode: "mount",
      },
    });
    expect(swappedDefault).toMatchObject({
      revision: 7,
      state: "enabled",
      evicted: { skill: guide.id, state: "paused" },
      activated: { skill: audit.id, state: "enabled" },
    });
    const projAfterDefaultPause = await liveSkillProjection(db, scope);
    expect(projAfterDefaultPause.projection.active).toHaveLength(5);
    expect(projAfterDefaultPause.projection.active.some((x) => x.skill === audit.id)).toBe(true);
    expect(projAfterDefaultPause.projection.active.some((x) => x.skill === guide.id)).toBe(false);
    expect(
      projAfterDefaultPause.projection.suspended.find((x) => x.skill === guide.id)?.reason,
    ).toBe("技能已停用");

    // Role default cannot be unbound
    expect(
      await botSkillCommand(db, scope, "sid-1", {
        action: "unbind",
        skill: guide.id,
        version: guide.version,
        sourceKind: "official",
        expectedRevision: 7,
      }),
    ).toEqual({ code: "INVALID_TRANSITION" });

    // Pause audit -> remaining becomes 1 -> resume guide restores it into active slots
    expect(
      await botSkillCommand(db, scope, "sid-1", {
        action: "pause",
        skill: audit.id,
        version: audit.version,
        sourceKind: "official",
        expectedRevision: 7,
      }),
    ).toEqual({ revision: 8, state: "paused" });
    expect(
      await botSkillCommand(db, scope, "sid-1", {
        action: "resume",
        skill: guide.id,
        version: guide.version,
        sourceKind: "official",
        expectedRevision: 8,
      }),
    ).toEqual({ revision: 9, state: "enabled" });
    const projRestored = await liveSkillProjection(db, scope);
    expect(projRestored.projection.active.some((x) => x.skill === guide.id)).toBe(true);

    // 8. SQL direct binding path: mount + initialState="paused" executes mount+pause atomically
    const sqlPaused = await botSkillCommand(db, scope, "sid-1", {
      action: "mount",
      skill: "ent-sql-skill-1",
      version: "b".repeat(64),
      sourceKind: "official",
      expectedRevision: 9,
      initialState: "paused",
    });
    expect(sqlPaused).toEqual({ revision: 11, state: "paused" });
    expect(db.getSqlState().get("ent-sql-skill-1")?.state).toBe("paused");

    // SQL mount + initialState="paused" rolls back mount if pause fails
    const failPauseDb = createTransactionalFakeDb({ failSqlPause: true });
    const failedSqlPaused = await botSkillCommand(failPauseDb, scope, "sid-1", {
      action: "mount",
      skill: "ent-sql-skill-1",
      version: "b".repeat(64),
      sourceKind: "official",
      expectedRevision: 1,
      initialState: "paused",
    });
    expect(failedSqlPaused).toEqual({ code: "INVALID_TRANSITION" });
    expect(failPauseDb.getSqlState().size).toBe(0);

    // 9. Reject swap on platform:gov:*, ROLE-012 evaluator, and public service builtins
    expect(
      await botSkillCommand(db, scope, "sid-1", {
        action: "swap",
        expectedRevision: 11,
        evict: { skill: "platform:gov:router", version: "a".repeat(64), sourceKind: "official" },
        target: { skill: audit.id, version: audit.version, sourceKind: "official", mode: "resume" },
      }),
    ).toMatchObject({ code: "PLATFORM_SKILL_READONLY" });

    const evalDb = createTransactionalFakeDb({ role: "ROLE-012" });
    const evalList = (await botSkillCommand(evalDb, scope, "sid-1", null)) as {
      slotSummary: { used: number; limit: number; remaining: number };
      items: { canEvict: boolean }[];
    };
    expect(evalList.slotSummary).toEqual({ used: 2, limit: 3, remaining: 1 });
    expect(evalList.items.every((i) => !i.canEvict)).toBe(true);
    const qa = officeSkillCatalog.find((s) => s.id === "builtin:office:qa-checklist")!;
    expect(
      await botSkillCommand(evalDb, scope, "sid-1", {
        action: "pause",
        skill: qa.id,
        version: qa.version,
        sourceKind: "official",
        expectedRevision: 1,
      }),
    ).toEqual({ code: "SKILL_UNAVAILABLE" });
    expect(
      await botSkillCommand(evalDb, scope, "sid-1", {
        action: "swap",
        expectedRevision: 1,
        evict: { skill: qa.id, version: qa.version, sourceKind: "official" },
        target: {
          skill: debate.id,
          version: debate.version,
          sourceKind: "official",
          mode: "mount",
        },
      }),
    ).toEqual({ code: "SKILL_UNAVAILABLE" });

    const svcDb = createTransactionalFakeDb({ service: true });
    const task = officeSkillCatalog.find((s) => s.id === "builtin:office:task-breakdown")!;
    expect(
      await botSkillCommand(svcDb, scope, "sid-1", {
        action: "pause",
        skill: task.id,
        version: task.version,
        sourceKind: "official",
        expectedRevision: 1,
      }),
    ).toEqual({ code: "SKILL_UNAVAILABLE" });
  });
});
