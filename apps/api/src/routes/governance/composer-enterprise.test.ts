import { randomUUID } from "node:crypto";
import { skillReference } from "@rakazo/core";
import { createDb, runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { creatorSlash } from "../../../../../packages/adapters/src/stage-a/intent/skill-read.js";
import { mountDeskFiles } from "./chat-files.js";
import { mountComposer } from "./composer-and-grok-permissions.js";
import { composerAction, publicPlan, spokenDraft, spokenTeaching } from "./composer-plans.js";

it("produces a public proposal without an approval handle", () => {
  const plan = publicPlan({ requestId: randomUUID(), threadId: "t", text: "整理进展" });
  expect(plan.readOnly).toBe(true);
  expect(plan).not.toHaveProperty("planId");
});
it("builds a complete redacted spoken draft for chat_teach without running tools", () => {
  expect(spokenTeaching({ captureSource: "chat_teach" })).toBe(true);
  expect(spokenTeaching({ captureSource: "other" })).toBe(false);
  const draft = spokenDraft("标题：周报汇总\n触发条件：每周五\n核对进度并列出风险和下一步");
  expect(draft.name).toBe("周报汇总");
  expect(draft.playbook.whenToUse).toBe("每周五");
  expect(draft.playbook.inputs.length).toBeGreaterThan(0);
  expect(draft.playbook.steps.length).toBeGreaterThan(0);
  const sensitive = spokenDraft("周报含验证码 123456");
  expect(sensitive.playbook.steps.join("\n")).toContain("[redacted input]");
  expect(sensitive.playbook.steps.join("\n")).not.toContain("123456");
  const multiline = spokenDraft(
    "标题：周报核对\n触发条件：每周五汇总进度\n不要包含密钥 sk-secret1234567890",
  );
  expect(multiline.name).toBe("周报核对");
  expect(multiline.playbook.whenToUse).toBe("每周五汇总进度");
  expect(multiline.playbook.steps.join("\n")).toContain("[redacted input]");
  expect(multiline.playbook.steps.join("\n")).not.toContain("sk-secret1234567890");
});
it("binds desk-file access before and after a read", async () => {
  const session = {
    actor: { userId: "owner", spaceId: "home", email: "a@example.test", isDeploymentOwner: false },
    sessionId: "s1",
  };
  const request = async (values: string[]) => {
    const app = new Hono();
    const pool = {
      query: async (sql: string) =>
        sql.includes("workbench_targets") ? { rows: [{ space: values.shift() }] } : { rows: [] },
    };
    mountDeskFiles(app, pool as never, "http://localhost", "org", async () => session);
    return (await app.request("/api/v1/torchling/desk-files/bot")).status;
  };
  expect(await request(["other"])).toBe(403);
  expect(await request(["home", "other"])).toBe(403);
  expect(await request(["home", "home"])).toBe(200);
});
it("includes the immutable creator command on an eligible private main bot with no role skills", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "acme");
  try {
    const actor = { userId: "member", spaceId: "home" };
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
    let main = "main",
      eligible = true;
    const pool = { query: async () => ({ rows: [{ data: menu }] }) };
    const tx = {
      $queryRawUnsafe: async (sql: string) => {
        if (sql.includes("set_config")) return [];
        if (sql.includes("AS eligible")) return [{ eligible }];
        if (sql.includes("personal_workspaces")) return [{ space: "home", main_bot: main }];
        throw Error("unexpected query");
      },
    };
    const prisma = {
      $queryRaw: async () => [],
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
    const get = async () => {
      const response = await app.request("/api/v1/torchling/bots/main/composer");
      expect(response.status).toBe(200);
      return (
        (await response.json()) as {
          skills: { id: string; name: string; key: string; version: string }[];
        }
      ).skills;
    };
    const skills = await get();
    expect(skills).toEqual([
      {
        id: "platform:gov:org-creator",
        name: "torchling-org-creator",
        key: "torchling-org-creator",
        version: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    ]);
    const command = skills[0]!;
    const selection = `${skillReference("main", command)}prepare`;
    expect(creatorSlash(selection, "main")).toBe("/torchling-org-creator\nprepare");
    expect(() => creatorSlash(selection, "other")).toThrow();
    expect(() =>
      creatorSlash(skillReference("main", { ...command, version: "old" }), "main"),
    ).toThrow();
    expect(
      creatorSlash(skillReference("main", { ...command, id: "custom" }), "main"),
    ).toBeUndefined();
    eligible = false;
    expect(await get()).toEqual([]);
    eligible = true;
    main = "other";
    expect(await get()).toEqual([]);
    main = "main";
    menu.kind = "shared";
    expect(await get()).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([
  { label: "public service bot", kind: "shared", channel: "service" },
  { label: "shared project bot", kind: "project", channel: "service" },
])(
  "rejects teach-task and personal plans with 403 Chinese errors for $label",
  async ({ kind, channel }) => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "acme");
    try {
      const actor = { userId: "member", spaceId: "home" };
      const pool = {
        query: async (_sql: string, params: unknown[]) => {
          const cmd = JSON.parse(String(params[3])) as { action?: string };
          if (cmd.action === "resolve") {
            return { rows: [{ data: { botId: "pub-bot", channel } }] };
          }
          return {
            rows: [
              {
                data: {
                  kind,
                  storage: "shared-space",
                  spaceId: "home",
                  canEdit: false,
                },
              },
            ],
          };
        },
      };
      const app = new Hono();
      mountComposer(
        app,
        pool as never,
        "acme",
        {} as never,
        async () => ({ actor, sessionId: "session" }),
        { runtime: { describe: () => ({ capabilities: { scripted: false } }) } } as never,
      );
      const post = (path: string, body: object) =>
        app.request(`/api/v1/torchling/bots/pub-bot/${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-rakazo-space-id": "home",
          },
          body: JSON.stringify(body),
        });

      const teachRes = await post("teach-task", {
        threadId: "conv-1",
        text: "教它做周报",
        captureSource: "chat_teach",
      });
      expect(teachRes.status).toBe(403);
      expect((await teachRes.json()).error).toContain("不支持「教它做任务」");

      const confirmRes = await post(`teach-task/${randomUUID()}/confirm`, {
        threadId: "conv-1",
        revision: 1,
        digest: "a".repeat(64),
      });
      expect(confirmRes.status).toBe(403);
      expect((await confirmRes.json()).error).toContain("不支持「教它做任务」");

      const planRes = await post("plans", {
        threadId: "conv-1",
        text: "帮我建一个个人计划",
        requestId: randomUUID(),
      });
      expect(planRes.status).toBe(403);
      expect((await planRes.json()).error).toContain("不支持创建个人计划");

      const approveRes = await post(`plans/${randomUUID()}/approve`, {
        threadId: "conv-1",
        revision: 1,
        digest: "a".repeat(64),
      });
      expect(approveRes.status).toBe(403);
      expect((await approveRes.json()).error).toContain("不支持创建个人计划");
    } finally {
      vi.unstubAllEnvs();
    }
  },
);
const url = process.env.TORCHLING_COMPOSER_TEST_DATABASE;
if (url)
  it("checks a private plan and preview, fences stale versions and serializes duplicate approval", async () => {
    const endpoint = new URL(url);
    expect(endpoint.hostname).toBe("127.0.0.1");
    expect(endpoint.username).toBe("rakazo_app");
    expect(endpoint.pathname).toMatch(/^\/b(526|530)$/);
    expect(Number(endpoint.port)).toBeGreaterThan(55000);
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    vi.stubEnv("ENCRYPTION_KEY", "synthetic-isolated-composer-test-key-material-2026");
    const { pool, prisma } = createDb(url, { encryptContent: true, poolMax: 6 });
    try {
      const actor = { userId: "owner", spaceId: "home" };
      await runAsTenant(actor, async () => {
        const { id: threadId } = await prisma.thread.findFirstOrThrow({
          where: { botId: "bot" },
          select: { id: true },
        });
        const app = new Hono();
        const session = async () => ({
          actor: { ...actor, email: "owner@example.test", isDeploymentOwner: false },
          sessionId: "s1",
        });
        mountDeskFiles(app, pool, "http://localhost", "org", session);
        mountComposer(app, pool, "org", prisma, session, {
          runtime: { describe: () => ({ capabilities: { scripted: true } }) },
        } as never);
        const request = (path: string, space?: string) =>
          app.request(`/api/v1/torchling/${path}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(space ? { "x-rakazo-space-id": space } : {}),
            },
            body: JSON.stringify({ threadId, text: "示例", requestId: randomUUID() }),
          });
        const compact = `conversations/${threadId}/compact`;
        expect((await request(compact)).status).toBe(403);
        expect((await request(compact, "home")).status).toBe(503);
        expect((await request("bots/bot/plans", "other")).status).toBe(403);
        expect((await request("bots/bot/plans", "home")).status).toBe(503);
        expect((await request("bots/bot/teach-task", "home")).status).toBe(503);
        expect((await app.request("/api/v1/torchling/desk-files/bot")).status).toBe(200);
        expect((await app.request("/api/v1/torchling/desk-files/absent")).status).toBe(403);
        const teach = async (data: object, tail = "") => {
          const response = await app.request("/api/v1/torchling/bots/bot/teach-task" + tail, {
            method: "POST",
            headers: { "content-type": "application/json", "x-rakazo-space-id": "home" },
            body: JSON.stringify({ threadId, ...data }),
          });
          const payload = await response.json();
          expect(response.status, payload.error).toBe(200);
          return payload;
        };
        const captureSource = "chat_teach";
        const labeled = await teach({
          text: "标题：整理周报\n触发条件：每周五\n规则：列出进展和下一步",
          captureSource,
        });
        expect(labeled.draft.name).toBe("整理周报");
        expect(labeled.draft.playbook.whenToUse).toBe("每周五");
        const draftResponse = await teach({
          text: "每周五整理本周报告，列出风险和下一步",
          captureSource,
        });
        expect(draftResponse.draft.playbook.steps[0]).toContain("每周五");
        const simulated = await teach({
          action: "preview",
          captureSource,
          ...draftResponse,
          sample: "周报含验证码",
        });
        expect(simulated.result.output).toContain("[redacted input]");
        expect(simulated.result.output).not.toContain("验证码");
        expect(simulated.result.output).toContain("每周五");
        const saved = await teach(
          { digest: simulated.digest, revision: simulated.revision },
          "/" + draftResponse.draftId + "/confirm",
        );
        expect(saved).toMatchObject({ scope: "personal", skillId: draftResponse.draftId });
        expect(
          await prisma.taughtSkill.count({ where: { id: saved.skillId, status: "saved" } }),
        ).toBe(1);
        const card = {
          goal: "起草",
          duration: "10 分钟",
          steps: ["检查"],
          tools: ["无"],
          resources: ["样本"],
          risks: ["缺列表"],
          acceptance: ["可核对"],
          editable: ["范围"],
        };
        const draft = {
          name: "私人草稿",
          playbook: {
            whenToUse: "整理清单",
            inputs: ["项目"],
            steps: ["汇总"],
            howToCheck: "对照",
            whatToReturn: "清单",
            approvalBoundaries: "不得外发",
            failureHandling: "请用户补充",
          },
        };
        const infer = vi.fn(async () => JSON.stringify(card));
        const common = {
          ...actor,
          org: "org",
          threadId,
          botId: "bot",
          authorize: async () => {},
          infer,
        };
        const input = { text: "整理", threadId, requestId: randomUUID() };
        const proposal = await composerAction(prisma, { ...common, action: "plan", input });
        if (!("planId" in proposal)) throw Error();
        const approve = (digest = proposal.digest) =>
          composerAction(prisma, {
            ...common,
            action: "approve",
            id: proposal.planId,
            input: { threadId, revision: proposal.revision, digest },
          });
        await expect(approve("a".repeat(64))).rejects.toMatchObject({ status: 409 });
        const [a, b] = await Promise.all([approve(), approve()]);
        expect(a).toHaveProperty("executionId");
        expect(a).toEqual(b);
        expect(infer).toHaveBeenCalledTimes(1);
        infer.mockResolvedValueOnce(JSON.stringify(draft));
        const skill = await composerAction(prisma, {
          ...common,
          action: "teach",
          input: { threadId, text: "测试" },
        });
        if (!("draftId" in skill)) throw Error();
        const save = (revision: number, digest: string) =>
          composerAction(prisma, {
            ...common,
            action: "confirm",
            id: skill.draftId,
            input: { threadId, revision, digest },
          });
        await expect(save(1, "0".repeat(64))).rejects.toMatchObject({ status: 409 });
        infer.mockResolvedValueOnce(
          JSON.stringify({ output: "清单", boundaries: "只读", failure: "停止" }),
        );
        const preview = await composerAction(prisma, {
          ...common,
          action: "teach",
          input: {
            action: "preview",
            threadId,
            revision: 1,
            draftId: skill.draftId,
            draft,
            sample: "清单",
          },
        });
        if (!("result" in preview) || !preview.digest) throw Error();
        await expect(save(preview.revision, preview.digest)).resolves.toMatchObject({
          scope: "personal",
        });
        await expect(save(preview.revision, preview.digest)).resolves.toMatchObject({
          skillId: skill.draftId,
        });
        await runAsTenant({ ...actor, userId: "staff" }, async () =>
          expect(await prisma.taughtSkill.findUnique({ where: { id: skill.draftId } })).toBeNull(),
        );
      });
    } finally {
      await prisma.$disconnect();
      await pool.end();
      vi.unstubAllEnvs();
    }
  }, 45000);
