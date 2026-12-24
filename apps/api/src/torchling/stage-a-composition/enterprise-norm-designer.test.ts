import { skillReference } from "@rakazo/core";
import { enterpriseNormDesignerGuide } from "@rakazo/db/stage-a";
import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import { creatorSlash } from "../../../../../packages/adapters/src/stage-a/intent/skill-read.js";
import { mountComposer } from "../../routes/governance/composer-and-grok-permissions.js";
import { mountEnterpriseStandards } from "../../routes/organization/enterprise-standards.js";
import type { ProposalApply } from "../../routes/stage-a/evolution/schemas.js";
import { prepareStandard } from "../../routes/stage-a/evolution/standard-apply.js";

afterEach(() => vi.unstubAllEnvs());

it("exposes builtin:enterprise-norm-designer in /torch composer menu strictly for enterprise admins when evolution is enabled", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "acme");
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");

  const actor = { userId: "boss", spaceId: "home" };
  const menu = {
    kind: "private",
    storage: "home",
    spaceId: "home",
    canEdit: true,
    threadId: "thread",
    terminal: null,
    mentions: [],
    connectors: [],
  };
  let isAdmin = true;
  let allowedKinds = ["create_ai_org", "enterprise_standard"];
  const pool = { query: async () => ({ rows: [{ data: menu }] }) };
  const tx = {
    $queryRawUnsafe: async (sql: string) => {
      if (sql.includes("set_config")) return [];
      if (sql.includes("AS eligible")) return [{ eligible: true }];
      if (sql.includes("personal_workspaces")) return [{ space: "home", main_bot: "main" }];
      if (sql.includes("AS admin")) return [{ admin: isAdmin }];
      if (sql.includes("a_governance_rollout")) return [{ allowed_kinds: allowedKinds }];
      throw Error(`unexpected query: ${sql}`);
    },
  };
  const prisma = {
    $queryRaw: async () => [
      {
        skill: "spoof-role",
        version: "a".repeat(64),
        active: true,
        item: { name: "企业规范设计技能", slug: "spoof" },
      },
    ],
    $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  };
  const app = new Hono();
  mountComposer(
    app,
    pool as never,
    "acme",
    prisma as never,
    async () => ({ actor, sessionId: "session" }),
    {} as never,
  );
  const fetchSkills = async () => {
    const res = await app.request("/api/v1/torchling/bots/main/composer");
    expect(res.status).toBe(200);
    return (
      (await res.json()) as {
        skills: { id: string; name: string; key: string; version: string }[];
      }
    ).skills;
  };

  // Admin sees org-creator + enterprise-norm-designer (and spoofed role skill is filtered out).
  const adminSkills = await fetchSkills();
  expect(adminSkills).toEqual([
    {
      id: "platform:gov:org-creator",
      name: "torchling-org-creator",
      key: "torchling-org-creator",
      version: expect.stringMatching(/^[0-9a-f]{64}$/),
    },
    {
      id: "builtin:enterprise-norm-designer",
      name: "企业规范设计技能",
      key: "torchling-enterprise-norm-designer",
      version: enterpriseNormDesignerGuide.version,
    },
  ]);
  const designerCmd = adminSkills[1]!;
  expect(creatorSlash(`${skillReference("main", designerCmd)}精简规范`, "main")).toBe(
    "/torchling-enterprise-norm-designer\n精简规范",
  );

  // Non-admin ordinary member never sees builtin:enterprise-norm-designer in /torch menu.
  isAdmin = false;
  const memberSkills = await fetchSkills();
  expect(memberSkills.some((s) => s.id === "builtin:enterprise-norm-designer")).toBe(false);
  expect(memberSkills.some((s) => s.name === "企业规范设计技能")).toBe(false);

  // Admin without enterprise_standard in rollout also does not see it.
  isAdmin = true;
  allowedKinds = ["create_ai_org"];
  expect((await fetchSkills()).some((s) => s.id === "builtin:enterprise-norm-designer")).toBe(
    false,
  );

  // Admin when evolution proposals env is disabled does not see it.
  allowedKinds = ["create_ai_org", "enterprise_standard"];
  vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "0");
  expect((await fetchSkills()).some((s) => s.id === "builtin:enterprise-norm-designer")).toBe(
    false,
  );
});

it("persists clean title without default v1.0 suffix and auto-incremented version on confirm", async () => {
  const inserted: unknown[][] = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes("jsonb_build_object")) return { rows: [{ digest: "b".repeat(64) }] };
      if (sql.includes("INSERT INTO torchling_governance.enterprise_standard_versions")) {
        inserted.push(params);
        return { rows: [{ revision: 7, enabled: true }] };
      }
      throw Error(`unexpected query: ${sql}`);
    },
  };
  const baseApply = {
    db,
    s: {
      orgId: "acme",
      spaceId: "home",
      userId: "boss",
      botId: "main",
      threadId: "thread",
      channel: "native",
    },
    team: { admin: true, epoch: "1" },
    row: { admin_epoch: 1, base_revision: "6" },
    plan: {
      result: {
        diff: {
          kind: "enterprise_standard",
          mode: "publish",
          title: "企业通用安全与协作底线规范（默认 v1.0）",
          scope: "全企业私人和公共 Bot",
          fullContentPreview: "1. 保密隔离。\n2. 对外发送须人工审批。",
          afterVersion: "v1.7",
          afterRevision: 7,
          afterEnabled: true,
          afterDigest: "c".repeat(64),
        },
      },
    },
  } as unknown as ProposalApply;

  const prepared = await prepareStandard(baseApply);
  expect(prepared.readback).toMatchObject({
    revision: 7,
    version: "v1.7",
    title: "企业通用安全与协作底线规范",
    enabled: true,
  });
  await prepared.publish("event-1");
  expect(inserted).toHaveLength(1);
  expect(inserted[0]![2]).toBe("v1.7");
  expect(inserted[0]![3]).toBe("企业通用安全与协作底线规范");

  // Non-admin confirmation is strictly rejected with 403.
  await expect(
    prepareStandard({
      ...baseApply,
      team: { admin: false, epoch: "1" },
    } as unknown as ProposalApply),
  ).rejects.toMatchObject({ status: 403 });
});

it("auto-increments version and strips default v1.0 suffix on POST /api/v1/torchling/enterprise-standards", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "acme");

  const capturedInserts: { version: string; title: string }[] = [];
  const tx = {
    $executeRaw: async () => 1,
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join(" ");
      if (sql.includes("FROM public.member")) return [{ role: "admin" }];
      if (sql.includes("set_config")) return [{}];
      if (sql.includes("FROM public.organization")) return [{ id: "acme" }];
      if (sql.includes("SELECT version FROM torchling_governance.enterprise_standard_versions"))
        return [{ version: "v1.6" }, { version: "v1.0" }];
      if (sql.includes("SELECT revision FROM torchling_governance.enterprise_standard_versions"))
        return [{ revision: 6 }];
      if (sql.includes("INSERT INTO torchling_governance.enterprise_standard_versions")) {
        const version = String(values[2]);
        const title = String(values[3]);
        capturedInserts.push({ version, title });
        return [
          {
            revision: 7,
            version,
            title,
            scope: String(values[4]),
            enabled: true,
            content: String(values[5]),
            publisher: "Boss",
            publishedAt: "2026-12-25T00:00:00.000Z",
          },
        ];
      }
      return [];
    },
  };
  const prisma = {
    $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  };
  const app = new Hono();
  mountEnterpriseStandards(
    app,
    prisma as never,
    "http://localhost",
    async () =>
      ({
        actor: { userId: "boss", spaceId: "home", email: "boss@acme.test" },
      }) as never,
  );
  const res = await app.request("/api/v1/torchling/enterprise-standards", {
    method: "POST",
    headers: {
      origin: "http://localhost",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      baseRevision: 6,
      title: "企业通用安全与协作底线规范（默认 v1.0）",
      content: "1. 保密隔离。\n2. 关键外发须审批。",
    }),
  });
  expect(res.status).toBe(200);
  const data = (await res.json()) as { publication: { version: string; title: string } };
  expect(data.publication.version).toBe("v1.7");
  expect(data.publication.title).toBe("企业通用安全与协作底线规范");
  expect(capturedInserts).toEqual([{ version: "v1.7", title: "企业通用安全与协作底线规范" }]);
});
