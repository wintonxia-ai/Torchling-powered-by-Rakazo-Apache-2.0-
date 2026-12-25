import { createHash, randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { formatTaughtSkillMd } from "@rakazo/core";
import type { DataKey, PrismaClient } from "@rakazo/db";
import { encryptText } from "@rakazo/db";
import { equipped, projectSkills, readableProjection } from "@rakazo/db/stage-a";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { composerAction } from "../governance/composer-plans.js";
import { mountPersonalSkillTraining } from "./personal-skill-training.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

function sqlText(strings: TemplateStringsArray) {
  return strings.join("?").replace(/\s+/g, " ").trim();
}

describe("personal skills: teach-task confirm -> personal-skills -> runtime projection & DELETE", () => {
  const origin = "https://tenant.example.test";
  const org = "org-1";
  const owner: Actor = {
    userId: "user-yi",
    spaceId: "space-yi",
    email: "yi@example.test",
    isDeploymentOwner: false,
  };
  const otherUser: Actor = {
    userId: "user-bing",
    spaceId: "space-bing",
    email: "bing@example.test",
    isDeploymentOwner: false,
  };

  it("YI-W3B2-SKILL-LIST-EMPTY syncs confirm into agent_skills & personal_skill_training and mounts into runtime projection only for creator", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
    const draftId = randomUUID();
    const botId = "bot-yi-main";
    const threadId = "thread-yi-1";
    const draft = {
      name: "周报提炼",
      playbook: {
        whenToUse: "每周五整理研发周报",
        inputs: ["本周进展记录"],
        steps: ["归纳本周完成项", "列出阻塞与下周计划"],
        howToCheck: "逐项核对原始记录",
        whatToReturn: "三段式周报",
        approvalBoundaries: "仅整理已有资料，不外发",
        failureHandling: "资料缺失时列出待补充项",
      },
    };
    const previewPayload = {
      draft,
      sample: "本周完成登录重构",
      result: {
        output: "只读样例 本周完成登录重构",
        boundaries: draft.playbook.approvalBoundaries,
        failure: draft.playbook.failureHandling,
      },
    };
    const digest = createHash("sha256").update(JSON.stringify(previewPayload)).digest("hex");
    const key: DataKey = {
      id: "space-key-yi-1",
      spaceId: owner.spaceId,
      version: 1,
      key: createHash("sha256")
        .update("test-master-key-for-personal-skills-confirm-projection-2026")
        .digest(),
    };
    const ring = {
      encryptWrites: true,
      current: async (spaceId: string) => (spaceId === owner.spaceId ? key : undefined),
      byId: async (id: string) => (id === key.id ? key : undefined),
    };
    const encryptedBody = encryptText(
      key,
      {
        table: "personal_skill_drafts",
        rowId: draftId,
        column: "body",
        owner: JSON.stringify([org, owner.spaceId, owner.userId, botId, threadId]),
      },
      JSON.stringify(previewPayload),
    );

    const agentSkills = new Map<
      string,
      {
        id: string;
        spaceId: string;
        userId: string;
        organizationId: string | null;
        name: string;
        description: string;
        content: string;
        source: string;
        allSpaces: boolean;
      }
    >();
    const taughtSkills = new Map<
      string,
      {
        id: string;
        spaceId: string;
        userId: string;
        botId: string;
        status: string;
        name: string;
        goal: string;
        playbook: unknown;
        personal_scope: boolean;
      }
    >();
    const trainingRows = new Map<
      string,
      {
        skill: string;
        org: string;
        uid: string;
        space: string;
        author_bot: string;
        author_run: string;
        roles: string[];
        revision: number;
      }
    >();
    let confirmed = false;

    const tx = {
      taughtSkill: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = {
            id: String(data.id),
            spaceId: String(data.spaceId),
            userId: String(data.userId),
            botId: String(data.botId),
            status: String(data.status),
            name: String(data.name),
            goal: String(data.goal),
            playbook: data.playbook,
            personal_scope: true,
          };
          taughtSkills.set(row.id, row);
          return row;
        }),
      },
      agentSkill: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = {
            id: String(data.id),
            spaceId: String(data.spaceId),
            userId: String(data.userId),
            organizationId: (data.organizationId as string | null) ?? null,
            name: String(data.name),
            description: String(data.description),
            content: String(data.content),
            source: String(data.source),
            allSpaces: Boolean(data.allSpaces),
          };
          agentSkills.set(row.id, row);
          return row;
        }),
      },
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const q = sqlText(strings);
        if (q.includes("set_config")) return [{}];
        if (q.includes("composer_private")) return [{ ok: true }];
        if (q.includes("composer_topic")) return [{ generation: "1", start_seq: 0 }];
        if (q.includes("FROM torchling_governance.personal_skill_drafts")) {
          return [
            {
              body: encryptedBody,
              preview_digest: digest,
              confirmed_at: confirmed ? new Date() : null,
            },
          ];
        }
        if (q.includes("FROM public.agent_skills WHERE") && q.includes("lower(name)")) return [];
        if (q.includes("SELECT m.role FROM public.member m")) {
          return [{ role: "member" }];
        }
        if (q.includes("FROM torchling_governance.private_skill_workspaces")) {
          const [, uid, space] = values;
          return uid === owner.userId && space === owner.spaceId ? [{ bot: botId }] : [];
        }
        if (
          q.includes("FROM torchling_governance.personal_skill_training t") &&
          q.includes("UNION ALL")
        ) {
          const uid = String(values[1]);
          const space = String(values[2]);
          return [...trainingRows.values()]
            .filter((row) => row.uid === uid && row.space === space && agentSkills.has(row.skill))
            .map((row) => ({
              skill: row.skill,
              name: agentSkills.get(row.skill)!.name,
              bot: row.author_bot,
              author: "乙主助手",
            }));
        }
        return [];
      }),
      $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const q = sqlText(strings);
        if (q.includes("INSERT INTO torchling_governance.personal_skill_owners")) return 1;
        if (q.includes("INSERT INTO torchling_governance.personal_skill_training")) {
          const [authorRun, _taskId, authorBot, skillId, rowOrg, space, uid] = values as string[];
          if (agentSkills.has(skillId!)) {
            trainingRows.set(skillId!, {
              skill: skillId!,
              org: rowOrg!,
              uid: uid!,
              space: space!,
              author_bot: authorBot!,
              author_run: authorRun!,
              roles: [],
              revision: 1,
            });
            return 1;
          }
          return 0;
        }
        if (q.includes("UPDATE torchling_governance.personal_skill_drafts SET confirmed_at")) {
          confirmed = true;
          return 1;
        }
        return 0;
      }),
    };
    const prisma = {
      $transaction: async <T>(work: (client: typeof tx) => Promise<T>) => work(tx),
      $contentEncryption: () => ({ ring }),
    } as unknown as PrismaClient;

    const saved = await composerAction(prisma, {
      action: "confirm",
      org,
      spaceId: owner.spaceId,
      userId: owner.userId,
      botId,
      threadId,
      id: draftId,
      input: { threadId, revision: 2, digest },
      authorize: async () => {},
      infer: async () => {
        throw new Error("should not call infer on confirm");
      },
    });
    expect(saved).toEqual({ skillId: draftId, scope: "personal" });
    expect(taughtSkills.has(draftId)).toBe(true);
    expect(agentSkills.has(draftId)).toBe(true);
    expect(trainingRows.has(draftId)).toBe(true);

    // F5 refresh GET /api/v1/torchling/personal-skills returns the saved skill.
    const app = new Hono();
    mountPersonalSkillTraining(app, prisma, origin, async () => ({ actor: owner }));
    const listed = await app.request("/api/v1/torchling/personal-skills");
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({
      items: [{ skill: draftId, name: "周报提炼", bot: botId, author: "乙主助手" }],
    });

    // Runtime equipped() + projectSkills()/readableProjection() mounts the skill for creator's private bot
    // and strictly isolates it from other users, other spaces, public service and project spaces.
    const stored = agentSkills.get(draftId)!;
    const contentDigest = createHash("sha256").update(stored.content, "utf8").digest("hex");
    const runtimeDb = {
      query: async (sql: string, params: unknown[]) => {
        if (sql.includes("bot_skill_rows")) {
          const [qOrg, qUid, qSpace, qBot] = params;
          if (qOrg === org && qUid === owner.userId && qSpace === owner.spaceId && qBot === botId) {
            return {
              rows: [
                {
                  revision: "1",
                  skill: stored.id,
                  version: contentDigest,
                  name: stored.name,
                  body: stored.content,
                  description: stored.description,
                  source_kind: "trained",
                  org_id: org,
                  space_id: owner.spaceId,
                  owner_id: owner.userId,
                  bot_id: botId,
                },
              ],
            };
          }
          return { rows: [] };
        }
        return { rows: [] };
      },
    };
    const scope = {
      orgId: org,
      userId: owner.userId,
      spaceId: owner.spaceId,
      botId,
      threadId: "new-thread-after-f5",
      channel: "native" as const,
    };
    const bindings = await equipped(runtimeDb as never, scope);
    expect(bindings.some((b) => b.skill === draftId && b.version === contentDigest)).toBe(true);

    const projected = projectSkills(
      { ...scope, roleId: "ROLE-001", mainBot: true, spaceKind: "private" },
      bindings,
    );
    expect(projected.active.some((s) => s.skill === draftId && s.name === "周报提炼")).toBe(true);

    const readable = readableProjection(
      { ...scope, roleId: "ROLE-001", mainBot: true, spaceKind: "private" },
      bindings,
    );
    expect(readable.some((s) => s.skill === draftId && s.body.includes("归纳本周完成项"))).toBe(
      true,
    );

    // Cross-user, cross-space, public service & project spaces must NEVER see creator's personal skill.
    for (const foreignContext of [
      {
        ...scope,
        userId: otherUser.userId,
        roleId: "ROLE-001",
        mainBot: true,
        spaceKind: "private" as const,
      },
      {
        ...scope,
        spaceId: otherUser.spaceId,
        roleId: "ROLE-001",
        mainBot: true,
        spaceKind: "private" as const,
      },
      { ...scope, channel: "service" as const, spaceKind: "service" as const },
      { ...scope, spaceKind: "project" as const, projectAllowlist: [draftId] },
    ]) {
      expect(projectSkills(foreignContext, bindings).active.some((s) => s.skill === draftId)).toBe(
        false,
      );
    }
  });

  it("YI-W3B2-SKILL-DELETE-403 allows creator DELETE, rejects cross-user/official/builtin, and enforces Auth/Origin-before-Parse", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
    const ownSkillId = randomUUID();
    const legacyTaughtId = randomUUID();
    const officialSkillId = "SK-001";
    const orgSkillId = "org-skill-1";
    const ownAgent = new Set<string>([ownSkillId]);
    const ownTaught = new Set<string>([ownSkillId, legacyTaughtId]);
    const officialIds = new Set([officialSkillId, orgSkillId]);

    let currentSession: { actor: Actor } | null = { actor: owner };
    let dbTouched = false;

    const tx = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        dbTouched = true;
        const q = sqlText(strings);
        if (q.includes("SELECT m.role FROM public.member m")) {
          return [{ role: "member" }];
        }
        if (q.includes("FROM torchling_governance.private_skill_workspaces")) {
          const [, uid, space] = values;
          if (uid === owner.userId && space === owner.spaceId) return [{ bot: "bot-yi-main" }];
          if (uid === otherUser.userId && space === otherUser.spaceId)
            return [{ bot: "bot-bing-main" }];
          return [];
        }
        if (q.includes("SELECT 1 AS protected")) {
          const skillId = String(values[1]);
          return officialIds.has(skillId) ? [{ protected: 1 }] : [];
        }
        if (
          q.includes("FROM torchling_governance.personal_skill_training t") &&
          q.includes("UNION ALL")
        ) {
          const uid = String(values[1]);
          if (uid !== owner.userId) return [];
          const items: { skill: string; name: string; bot: string; author: string }[] = [];
          if (ownAgent.has(ownSkillId)) {
            items.push({
              skill: ownSkillId,
              name: "自建技能",
              bot: "bot-yi-main",
              author: "乙主助手",
            });
          }
          if (ownTaught.has(legacyTaughtId)) {
            items.push({
              skill: legacyTaughtId,
              name: "历史示教技能",
              bot: "bot-yi-main",
              author: "乙主助手",
            });
          }
          return items;
        }
        return [];
      }),
      $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        dbTouched = true;
        const q = sqlText(strings);
        const [skillId, spaceId, userId] = values as string[];
        if (q.includes("DELETE FROM public.agent_skills")) {
          if (userId === owner.userId && spaceId === owner.spaceId && ownAgent.has(skillId!)) {
            ownAgent.delete(skillId!);
            return 1;
          }
          return 0;
        }
        if (q.includes("DELETE FROM public.taught_skills")) {
          if (userId === owner.userId && spaceId === owner.spaceId && ownTaught.has(skillId!)) {
            ownTaught.delete(skillId!);
            return 1;
          }
          return 0;
        }
        return 0;
      }),
    };
    const prisma = {
      $transaction: async <T>(work: (client: typeof tx) => Promise<T>) => work(tx),
    } as unknown as PrismaClient;

    const app = new Hono();
    // Trailing slash on configured origin must still match browser Origin header.
    mountPersonalSkillTraining(app, prisma, `${origin}/`, async () => currentSession);

    // 1. Unauthenticated DELETE rejected with 401 BEFORE parsing malformed JSON or hitting DB.
    currentSession = null;
    dbTouched = false;
    const unauthed = await app.request(`/api/v1/torchling/personal-skills/${ownSkillId}`, {
      method: "DELETE",
      headers: { origin, "content-type": "application/json" },
      body: "{bad-json",
    });
    expect(unauthed.status).toBe(401);
    expect(dbTouched).toBe(false);

    // 2. Invalid Origin rejected with 403 BEFORE parsing malformed JSON or hitting DB.
    currentSession = { actor: owner };
    dbTouched = false;
    const badOrigin = await app.request(`/api/v1/torchling/personal-skills/${ownSkillId}`, {
      method: "DELETE",
      headers: { origin: "https://evil.example.test", "content-type": "application/json" },
      body: "{bad-json",
    });
    expect(badOrigin.status).toBe(403);
    expect(dbTouched).toBe(false);

    // 3. Builtin and platform skills rejected with 403 BEFORE hitting DB.
    for (const protectedId of ["builtin:office:task-breakdown", "platform:gov:router"]) {
      dbTouched = false;
      const res = await app.request(
        `/api/v1/torchling/personal-skills/${encodeURIComponent(protectedId)}`,
        { method: "DELETE", headers: { origin } },
      );
      expect(res.status).toBe(403);
      expect(dbTouched).toBe(false);
    }

    // 4. Enterprise official & organization skills rejected with 403.
    for (const officialId of [officialSkillId, orgSkillId]) {
      const res = await app.request(`/api/v1/torchling/personal-skills/${officialId}`, {
        method: "DELETE",
        headers: { origin },
      });
      expect(res.status).toBe(403);
    }

    // 5. Cross-user attempt cannot delete creator's skill (404, skill remains intact).
    currentSession = { actor: otherUser };
    const crossUser = await app.request(`/api/v1/torchling/personal-skills/${ownSkillId}`, {
      method: "DELETE",
      headers: { origin },
    });
    expect(crossUser.status).toBe(404);
    expect(ownAgent.has(ownSkillId)).toBe(true);

    // 6. Non-private/shared space rejected with 403.
    currentSession = { actor: { ...owner, spaceId: "company-shared" } };
    const sharedSpace = await app.request(`/api/v1/torchling/personal-skills/${ownSkillId}`, {
      method: "DELETE",
      headers: { origin },
    });
    expect(sharedSpace.status).toBe(403);

    // 7. Creator deletes own synced personal skill -> 200 and deleted from both tables.
    currentSession = { actor: owner };
    const deletedOwn = await app.request(`/api/v1/torchling/personal-skills/${ownSkillId}`, {
      method: "DELETE",
      headers: { origin },
    });
    expect(deletedOwn.status).toBe(200);
    expect(await deletedOwn.json()).toEqual({ ok: true, skillId: ownSkillId, deleted: true });
    expect(ownAgent.has(ownSkillId)).toBe(false);
    expect(ownTaught.has(ownSkillId)).toBe(false);

    // 8. Creator deletes legacy taught_skills-only personal skill via query param -> 200, list now empty.
    const deletedLegacy = await app.request(
      `/api/v1/torchling/personal-skills?skill=${encodeURIComponent(legacyTaughtId)}`,
      { method: "DELETE", headers: { origin } },
    );
    expect(deletedLegacy.status).toBe(200);
    const afterList = await app.request("/api/v1/torchling/personal-skills");
    expect(afterList.status).toBe(200);
    expect(await afterList.json()).toEqual({ items: [] });

    // 9. Helper formats deterministic SKILL.md for legacy fallback without losing playbook steps.
    const md = formatTaughtSkillMd("测试技能", {
      whenToUse: "测试场景",
      inputs: ["输入一"],
      steps: ["步骤一"],
      howToCheck: "检查项",
      whatToReturn: "交付物",
      approvalBoundaries: "审批边界",
      failureHandling: "失败处理",
    });
    expect(md.content).toContain("步骤一");
    expect(md.name).toBe("测试技能");
  });
});
