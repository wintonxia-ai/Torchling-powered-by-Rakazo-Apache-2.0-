import { randomUUID } from "node:crypto";
import { governanceSkillCatalog } from "@rakazo/contracts/stage-a";
import {
  createDb,
  createPool,
  runAsSystem,
  runAsTenant,
  setOrganizationMemberRole,
} from "@rakazo/db";
import {
  bindScope,
  evolutionPersonalHome,
  evolutionTeam,
  inspectPersonalGovernance,
  submitEvolution,
} from "@rakazo/db/stage-a";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { createAgentSkillsService } from "../../../bots/agent-skills.js";
import { mountEnterpriseStandards } from "../../organization/enterprise-standards.js";
import { mountPersonalPositions } from "../../organization/personal-positions.js";
import { mountBotSkillBindings } from "../../skills/bot-skill-bindings.js";
import { evolutionBase, mountEvolutionProposals, readbackOf } from "./index.js";
import type { Session } from "./schemas.js";
import { evolutionDiffSummary, listInput } from "./schemas.js";
import { archiveStandards, revokeDemotedEnterpriseProposals } from "./standard-apply.js";

const admin = "pgpa-admin",
  orgId = "pgpa-org",
  home = admin + "-home",
  team = "08d94998-e16d-4e97-a55b-fdfead8b5810";
const origin = "http://localhost";
const creation = {
  name: "网站设计中心",
  orgKind: "custom",
  positioning: "负责网站设计",
  charter: "重视可用性",
  leader: { templateId: "BOT-004", name: "网站设计主 Bot", initialDuties: "统筹设计" },
  initialMembers: [{ templateId: "BOT-005", name: "前端实现专员" }],
  summary: "建立网站设计组织",
};
const revision = {
  mode: "publish",
  baseRevision: 0,
  version: "V1",
  content: "统一授权",
  rationale: "明确边界",
  summary: "发布企业规范",
};
it("keeps personal history independent of a team and removes rollback data", () => {
  expect(listInput.parse({ scopeKind: "personal_home", spaceId: home }).teamId).toBeUndefined();
  expect(
    readbackOf({
      receipt: { teamId: team, orgKind: "custom", rollbackSnapshot: "私有" },
      rollbackSnapshot: "私有",
    }),
  ).toEqual({ teamId: team, orgKind: "custom" });
});
it("rejects incomplete governance diffs", () => {
  for (const kind of ["org_charter", "create_ai_org", "enterprise_standard"])
    expect(evolutionDiffSummary.safeParse({ kind }).success).toBe(false);
});

it("denies platform writes before opening a database transaction", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", orgId);
  const actor = { userId: admin, spaceId: home } as Session["actor"];
  const session = async () => ({ actor, sessionId: "test" });
  const app = new Hono();
  expect(governanceSkillCatalog).toHaveLength(7);
  const expected = { code: "PLATFORM_SKILL_READONLY" };
  try {
    mountBotSkillBindings(app, {} as ReturnType<typeof createPool>, origin, session);
    mountPersonalPositions(app, {} as ReturnType<typeof createPool>, origin, session);
    for (const { skill } of governanceSkillCatalog) {
      for (const [path, body] of [
        ["bot-skills", { skill, action: "unbind", sourceKind: "custom" }],
        ["bot-skills", { skill: "shadow", sourceKind: "platform_builtin", action: "mount" }],
        ["personal-positions", { action: "update", skillRefs: [{ skill }] }],
      ] as const) {
        const response = await app.request("/api/v1/torchling/" + path, {
          method: "POST",
          headers: {
            cookie: "local",
            origin,
            "x-rakazo-space-id": home,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        });
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject(expected);
      }
      const svc = createAgentSkillsService({} as Parameters<typeof createAgentSkillsService>[0]);
      for (const op of [
        svc.remove(actor, skill),
        svc.update(actor, { skillId: skill } as Parameters<typeof svc.update>[1]),
      ])
        await expect(op).rejects.toMatchObject({ ...expected, status: 403 });
      await expect(
        submitEvolution(
          {} as Parameters<typeof submitEvolution>[0],
          "skill",
          { skillId: skill },
          "run",
          "propose_skill_draft",
          "id",
        ),
      ).rejects.toMatchObject({ ...expected, status: 403 });
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

// An isolated clone of phase 0 of platform-governance-owner-check.sql, never a configured app database.
const disposable = process.env.PGP_TEST_DATABASE;
it.runIf(!!disposable)(
  "applies three governance kinds with independent PG15 roles, locks and replay",
  async () => {
    const port = Number(process.env.PGP_TEST_PORT);
    if (
      !disposable ||
      !/^ep_pgpa_[a-z0-9]+$/.test(disposable) ||
      port < 58000 ||
      port > 65535 ||
      !Number.isInteger(port)
    )
      throw Error("需要隔离测试库");
    const url = (role: string) => "postgresql://" + role + "@127.0.0.1:" + port + "/" + disposable;
    const appUrl = new URL(url("rakazo_app"));
    if (process.env.PGP_TEST_APP_PASSWORD) appUrl.password = process.env.PGP_TEST_APP_PASSWORD;
    const appDb = createDb(appUrl.href, { encryptContent: false });
    const pool = createPool(url("rakazo_app")),
      evo = createDb(url("rakazo_stage_a_evolution"), { encryptContent: false, poolMax: 10 }),
      fixture = createPool(url("pgp_fixture"));
    const sql = async (query: string, params: unknown[] = []) =>
      runAsSystem(
        "synthetic governance fixture",
        async () => (await fixture.query(query, params)).rows,
      );
    const app = new Hono();
    const policy = {
      evolutionRollout: {
        mode: "allowlist",
        orgIds: [orgId],
        spaceIds: [admin + "-team"],
        aiOrgIds: [team],
        allowedKinds: ["org_charter"],
        personalSpaceIds: [home, "pgpa-member-home"],
        personalAllowedKinds: ["create_ai_org", "org_charter", "enterprise_standard"],
      },
    };
    const scope = (spaceId = home, userId = admin) => ({
      orgId,
      userId,
      spaceId,
      botId: spaceId + "-bot",
      threadId: spaceId + "-thread",
      channel: "native" as const,
    });
    mountEvolutionProposals(app, {
      pool,
      evolutionPool: evo.prisma,
      origin,
      org: orgId,
      policies: policy,
      session: async (r) => {
        const userId = r.headers.get("cookie") === admin ? admin : "pgpa-member";
        return {
          actor: { userId, spaceId: r.headers.get("x-rakazo-space-id") },
          sessionId: userId,
        } as Session;
      },
    });
    const submit = (
      kind: "create_ai_org" | "enterprise_standard" | "org_charter",
      input: object,
      spaceId = home,
      userId = admin,
    ) =>
      runAsTenant({ userId, spaceId }, async () => {
        const db = await pool.connect();
        try {
          await db.query("BEGIN");
          const s = scope(spaceId, userId);
          await bindScope(db, s);
          const t = await (spaceId.endsWith("-home") ? evolutionPersonalHome : evolutionTeam)(
            db,
            s,
            { sessionId: userId },
          );
          const c = { s, db, team: t, policies: policy };
          if (t.personal) {
            const view = await inspectPersonalGovernance(c);
            expect(view.ownedAiOrganizations.every((x) => !("charter" in x))).toBe(true);
          }
          const card = await submitEvolution(c, kind, input, randomUUID(), kind, randomUUID());
          await db.query("COMMIT");
          return String(card.proposalId);
        } catch (e) {
          await db.query("ROLLBACK");
          throw e;
        } finally {
          db.release();
        }
      });
    const request = async (path: string, body?: object, spaceId = home, user = admin) => {
      const response = await app.request(evolutionBase + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin,
          cookie: user,
          "content-type": "application/json",
          "x-rakazo-space-id": spaceId,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json();
      return { status: response.status, ...data };
    };
    const preview = async (id: string, space = home) =>
      request("/" + id + "/preview", undefined, space);
    const command = async (id: string, space = home) => {
      const data = await preview(id, space);
      expect(data).toMatchObject({ status: 200, id });
      return {
        requestId: randomUUID(),
        confirm: true,
        diffDigest: data.diffDigest,
        metaToken: data.meta?.token,
      };
    };
    const confirm = (id: string, cmd: object, space = home) =>
      request("/" + id + "/confirm", cmd, space);
    const counts = () =>
      sql(
        "SELECT " +
          [
            "spaces",
            "space_members",
            "space_setting_overrides",
            "memory_documents",
            "notification_preferences",
            "bots",
            "threads",
            "agent_imports",
            "computers",
            "torchling_governance.ai_organizations",
            "torchling_governance.ai_org_members",
            "torchling_governance.workflow_coordinators",
            "torchling_governance.private_bot_positions",
            "torchling_governance.ai_org_internal_workflows",
            "torchling_governance.a_position_version",
            "torchling_governance.a_event WHERE kind='confirm'",
          ]
            .map((table, i) => "(SELECT count(*) FROM " + table + ") n" + i)
            .join(","),
      );
    vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
    try {
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", orgId);
      mountEnterpriseStandards(app, appDb.prisma, origin, async () => ({
        actor: { userId: admin, spaceId: home } as Session["actor"],
      }));
      const before = await counts();
      const no = await submit("create_ai_org", creation);
      const click = await command(no);
      expect(
        await request("/" + no + "/reject", {
          requestId: click.requestId,
          diffDigest: click.diffDigest,
        }),
      ).toMatchObject({ status: 200, rejected: true });
      expect(await counts()).toEqual(before);
      const expired = await submit("create_ai_org", creation),
        expireCmd = await command(expired);
      await sql(
        "UPDATE torchling_governance.a_evolution_proposals SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [expired],
      );
      expect(await confirm(expired, expireCmd)).toMatchObject({
        status: 410,
        code: "PROPOSAL_EXPIRED",
      });
      expect(await counts()).toEqual(before);
      const lose = await submit("create_ai_org", creation),
        loseCmd = await command(lose);
      const access = (seq: number, kind: string) =>
        sql(
          "INSERT INTO torchling_governance.a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part) VALUES($1,$2,'access:execution:pgpa-admin',$3,gen_random_uuid(),'run',$4,$5,$5,repeat('a',64),'grant',$5,0)",
          [orgId, home, seq, kind, admin],
        );
      await access(1, "execution-revoked");
      expect(await confirm(lose, loseCmd)).toMatchObject({ status: 403 });
      await access(2, "execution-granted");
      expect(await counts()).toEqual(before);
      const register =
        "ON FUNCTION torchling_governance.register_private_team(text,uuid,uuid,text,text,text,jsonb)";
      for (const late of [false, true]) {
        const failure = await submit("create_ai_org", creation),
          testCmd = await command(failure);
        await sql(
          late
            ? "ALTER TABLE torchling_governance.a_evolution_proposals ADD CONSTRAINT pgpa_fault CHECK(state<>'confirmed') NOT VALID"
            : "REVOKE EXECUTE " + register + " FROM rakazo_stage_a_evolution",
        );
        try {
          expect(await confirm(failure, testCmd)).toMatchObject({ status: 409 });
        } finally {
          await sql(
            late
              ? "ALTER TABLE torchling_governance.a_evolution_proposals DROP CONSTRAINT pgpa_fault"
              : "GRANT EXECUTE " + register + " TO rakazo_stage_a_evolution",
          );
        }
        expect(await counts()).toEqual(before);
      }
      const id = await submit("create_ai_org", creation);
      const cmd = await command(id);
      const created = await confirm(id, cmd);
      expect(created).toMatchObject({
        status: 200,
        readback: { memberCount: 2, orgKind: "custom" },
      });
      expect(created.linkUrl).toEqual(
        "/w/workbench/" + created.readback.leaderBotId + "?spaceId=" + created.readback.spaceId,
      );
      for (let i = 0; i < 2; i++)
        expect(await confirm(id, cmd)).toMatchObject({
          status: 200,
          replayed: true,
          linkUrl: created.linkUrl,
        });
      expect(
        await sql(
          "SELECT count(*)::int AS n FROM torchling_governance.ai_organizations WHERE request_id=$1",
          [id],
        ),
      ).toEqual([{ n: 1 }]);
      const charter = {
        targetOrgId: team,
        baseRevision: 1,
        charter: "新纲领",
        summary: "调整原则",
        rationale: "核对目标",
      };
      const card = await submit("org_charter", charter);
      expect(await confirm(card, await command(card))).toMatchObject({
        status: 200,
        readback: { teamId: team, afterRevision: 2 },
      });
      const origins = [home, admin + "-team", home, admin + "-team"];
      const competing = await Promise.all(
        origins.map((space, i) =>
          submit("org_charter", { ...charter, baseRevision: 2, charter: "并发纲领" + i }, space),
        ),
      );
      const clicks = await Promise.all(competing.map((key, i) => command(key, origins[i])));
      const updates = await Promise.all(
        competing.map((key, i) => confirm(key, clicks[i]!, origins[i])),
      );
      expect(updates.map((x) => x.status).sort()).toEqual([200, 409, 409, 409]);
      expect(
        await sql(
          "SELECT count(*)::int n FROM torchling_governance.ai_org_changes WHERE ai_org=$1 AND base_revision=2",
          [team],
        ),
      ).toEqual([{ n: 1 }]);
      const defaultId = "ee035917-161b-4a37-a789-a1d7a882e3ca";
      const defaultCard = await submit("org_charter", { ...charter, targetOrgId: defaultId });
      expect(await confirm(defaultCard, await command(defaultCard))).toMatchObject({
        status: 200,
        readback: { teamId: defaultId },
      });
      await sql(`INSERT INTO public.spaces(id,"organizationId",name,"createdByUserId","isDefault") VALUES('pgpa-shared','pgpa-org','共享','pgpa-admin',true);
 INSERT INTO torchling_governance.company_workspaces(org,shared) VALUES('pgpa-org','pgpa-shared')`);
      const manual = (body: object) =>
        runAsTenant({ userId: admin, spaceId: home }, async () => {
          const r = await app.request("/api/v1/torchling/enterprise-standards", {
            method: "POST",
            headers: { origin, "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          return r.status;
        });
      for (const publish of [true, false]) {
        const toggle = {
          mode: "toggle",
          baseRevision: 1,
          enabled: false,
          rationale: "调整",
          summary: "暂停规范",
        };
        const contender = await submit("enterprise_standard", publish ? revision : toggle);
        const competingCmd = await command(contender);
        const [result, other] = await Promise.all([
          confirm(contender, competingCmd),
          manual(
            publish
              ? { version: "手工首发", content: "手工", baseRevision: 0 }
              : { baseRevision: 1, enabled: false },
          ),
        ]);
        expect([result.status, other].sort()).toEqual([200, 409]);
        expect(
          await sql(
            "SELECT revision,enabled FROM torchling_governance.enterprise_standard_versions WHERE org=$1",
            [orgId],
          ),
        ).toEqual([{ revision: 1, enabled: publish }]);
      }
      const v2 = { ...revision, version: "V2", baseRevision: 1 };
      const standard = await submit("enterprise_standard", v2);
      expect(await confirm(standard, await command(standard))).toMatchObject({
        status: 200,
        readback: { version: "V2", enabled: true },
      });
      const toggle = {
        mode: "toggle",
        baseRevision: 2,
        enabled: false,
        rationale: "调整",
        summary: "暂停规范",
      };
      const off = await submit("enterprise_standard", toggle);
      expect(await confirm(off, await command(off))).toMatchObject({
        status: 200,
        readback: { enabled: false },
      });
      const member = "pgpa-member",
        memberHome = member + "-home";
      const legal = await submit("create_ai_org", creation, memberHome, member);
      const list = await request(
        "?scopeKind=personal_home&spaceId=" +
          memberHome +
          "&leader=" +
          memberHome +
          "-bot&threadId=" +
          memberHome +
          "-thread",
        undefined,
        memberHome,
        member,
      );
      expect(list).toMatchObject({
        status: 200,
        teamId: null,
        items: [{ id: legal, kind: "create_ai_org" }],
      });
      expect(
        await request("/" + standard + "/preview", undefined, memberHome, member),
      ).toMatchObject({ status: 403, code: "ENTERPRISE_ADMIN_REQUIRED" });
      await sql("UPDATE public.member SET role='owner' WHERE id=$1", [member]);
      const role = (role: "admin" | "member") =>
        runAsSystem("test organization administration", () =>
          setOrganizationMemberRole(appDb.prisma, {
            organizationId: orgId,
            userId: member,
            memberUserId: admin,
            role,
          }),
        );
      const v3 = { ...revision, version: "V3", baseRevision: 2 };
      const old = await submit("enterprise_standard", v3),
        oldCmd = await command(old);
      const racing = await submit("enterprise_standard", v3),
        approval = await command(racing);
      const [{ demotedEpoch }, race] = await Promise.all([
        role("member"),
        confirm(racing, approval),
      ]);
      expect(demotedEpoch).toBe(2n);
      await expect(
        revokeDemotedEnterpriseProposals(undefined, orgId, admin, demotedEpoch!),
      ).rejects.toMatchObject({ retryable: true });
      const retry = await role("member");
      expect(retry.demotedEpoch).toBe(demotedEpoch);
      expect([200, 403, 409]).toContain(race.status);
      // Losing enterprise authority does not revoke a personal evolution team.
      expect(await preview(defaultCard)).toMatchObject({ status: 409, code: "ALREADY_DECIDED" });
      const mine = await submit("org_charter", {
        ...charter,
        targetOrgId: defaultId,
        baseRevision: 2,
        charter: "本人调整纲领",
      });
      expect(await confirm(mine, await command(mine))).toMatchObject({
        status: 200,
        readback: { teamId: defaultId, afterRevision: 3 },
      });
      expect(await preview(old)).toMatchObject({ status: 403 });
      await role("admin");
      const next = race.status === 200 ? { ...revision, version: "V4", baseRevision: 3 } : v3;
      const fresh = await submit("enterprise_standard", next);
      const [, stale] = await Promise.all([
        revokeDemotedEnterpriseProposals(evo.prisma, orgId, admin, retry.demotedEpoch!),
        confirm(old, oldCmd),
      ]);
      expect(
        await revokeDemotedEnterpriseProposals(evo.prisma, orgId, admin, retry.demotedEpoch!),
      ).toBe(0);
      expect(stale).toMatchObject({ status: 403, code: "ACCESS_REVOKED" });
      expect(
        await sql("SELECT state FROM torchling_governance.a_evolution_proposals WHERE id=$1", [
          old,
        ]),
      ).toEqual([{ state: "revoked" }]);
      expect(
        await sql("SELECT state FROM torchling_governance.a_evolution_proposals WHERE id=$1", [
          fresh,
        ]),
      ).toEqual([{ state: "pending" }]);
      expect(await confirm(fresh, await command(fresh))).toMatchObject({ status: 200 });
      await sql(`INSERT INTO public.spaces(id,"organizationId",name,"createdByUserId") SELECT 'pgpa-fill-'||i,'pgpa-org','填充'||i,'pgpa-admin' FROM generate_series(1,31-(SELECT count(*)::int FROM public.space_members WHERE "userId"='pgpa-admin')) i;
 INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt") SELECT id,"organizationId",id,"createdByUserId",'owner',now() FROM public.spaces WHERE id LIKE 'pgpa-fill-%'`);
      // The first successful creation already consumed today’s organization allowance.
      // Advance only the synthetic quota day to exercise the independent space limit.
      await sql(
        "UPDATE torchling_governance.meta_creation_daily SET quota_day=quota_day-1 WHERE org=$1 AND owner_user_id=$2 AND kind='organization'",
        [orgId, admin],
      );
      const requests = await Promise.all(
        origins.map((_, i) => submit("create_ai_org", { ...creation, name: "并发组织" + i })),
      );
      const commands = await Promise.all(requests.map((key) => command(key)));
      const results = await Promise.all(requests.map((key, i) => confirm(key, commands[i]!)));
      // One admission consumes today's quota before the next request reaches the Space check.
      expect(results.map((x) => x.status).sort()).toEqual([200, 429, 429, 429]);
      const blocked = requests.flatMap((_, i) => (results[i]?.status === 429 ? [i] : []));
      for (const i of blocked) expect(results[i]?.code).toBe("META_DAILY_LIMIT");
      // Give the rejected proposals a fresh synthetic day. Their quota transactions roll
      // back on the independent 32-Space limit, so each must now reach that check.
      await sql(
        "UPDATE torchling_governance.meta_creation_daily SET quota_day=quota_day-2 WHERE org=$1 AND owner_user_id=$2 AND kind='organization' AND quota_day=(SELECT max(quota_day) FROM torchling_governance.meta_creation_daily WHERE org=$1 AND owner_user_id=$2 AND kind='organization')",
        [orgId, admin],
      );
      const retries = await Promise.all(blocked.map((i) => confirm(requests[i]!, commands[i]!)));
      expect(retries.map((x) => x.status)).toEqual([409, 409, 409]);
      for (const retry of retries) expect(retry.code).toBe("SPACE_LIMIT");
      expect(
        await sql('SELECT count(*)::int n FROM public.space_members WHERE "userId"=$1', [admin]),
      ).toEqual([{ n: 32 }]);
      expect(
        await sql("SELECT deadlocks::int n FROM pg_stat_database WHERE datname=current_database()"),
      ).toEqual([{ n: 0 }]);
      vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "0");
      expect(await confirm(id, cmd)).toMatchObject({ status: 403, code: "FEATURE_DISABLED" });
      expect(await request("/history?scopeKind=personal_home&spaceId=" + home)).toMatchObject({
        status: 200,
        teamId: null,
      });
      expect(await request("/" + id + "/record")).toMatchObject({
        status: 200,
        linkUrl: created.linkUrl,
      });
    } finally {
      vi.unstubAllEnvs();
      await Promise.all([appDb.pool.end(), fixture.end(), pool.end(), evo.pool.end()]);
    }
  },
  120000,
);

it("retries a committed demotion once without closing a later grant", async () => {
  let role = "admin",
    epoch = 1n;
  const tx = {
    $queryRaw: async (parts: TemplateStringsArray) => {
      const sql = Array.isArray(parts) ? parts.join("?") : "";
      if (sql.includes("INSERT INTO torchling_governance.a_enterprise_admin_epochs")) epoch++;
      return [{ epoch }];
    },
    member: {
      findFirst: async ({ where }: { where: { userId: string } }) => ({
        role: where.userId === admin ? role : "admin",
      }),
      update: async ({ data }: { data: { role: string } }) => {
        role = data.role;
      },
    },
    invitation: { updateMany: async () => ({ count: 0 }) },
  };
  const prisma = {
    $transaction: async (fn: (input: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as Parameters<typeof setOrganizationMemberRole>[0];
  const change = (newRole: "member" | "admin") =>
    setOrganizationMemberRole(prisma, {
      userId: "manager",
      organizationId: orgId,
      memberUserId: admin,
      role: newRole,
    });
  const first = await change("member");
  expect(first.demotedEpoch).toBe(2n);
  await expect(revokeDemotedEnterpriseProposals(undefined, orgId, admin, 2n)).rejects.toMatchObject(
    { retryable: true },
  );
  const retry = await change("member");
  expect(retry.demotedEpoch).toBe(2n);
  await change("admin");
  const pending = new Map([
    ["old", 1n],
    ["fresh", epoch],
  ]);
  let events = 0;
  const db = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.startsWith("SELECT id FROM torchling_governance.a_evolution_proposals")) {
        expect(sql).toContain("admin_epoch<$4::bigint");
        expect(sql).toContain("ORDER BY id ASC FOR UPDATE");
        return {
          rows: Array.from(pending)
            .filter(([, v]) => v < (params[3] as bigint))
            .map(([id]) => ({ id })),
        };
      }
      if (sql.startsWith("INSERT INTO")) {
        events++;
        return { rows: [{ event_id: randomUUID(), seq: "1" }], rowCount: 1 };
      }
      if (sql.startsWith("UPDATE")) {
        expect(sql).toContain("admin_epoch<$2::bigint");
        for (const id of params[0] as string[]) pending.delete(id);
        return { rowCount: 1, rows: [] };
      }
      return { rows: [], rowCount: 1 };
    },
  } as unknown as Parameters<typeof archiveStandards>[0];
  const scope = {
    orgId,
    userId: admin,
    spaceId: home,
    botId: "main",
    threadId: "thread",
    channel: "native" as const,
  };
  expect(await archiveStandards(db, scope, retry.demotedEpoch!)).toBe(1);
  expect(await archiveStandards(db, scope, retry.demotedEpoch!)).toBe(0);
  expect([...pending.keys()]).toEqual(["fresh"]);
  expect(events).toBe(1);
});
