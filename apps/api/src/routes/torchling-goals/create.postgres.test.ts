import { createHash, randomUUID } from "node:crypto";
import { mountPhaseOne, phaseOneRuntime } from "@rakazo/adapters/stage-a";
import { createDb } from "@rakazo/db";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { activateWave5 } from "../torchling-work/access.js";
import { mountTorchlingWork } from "../torchling-work/index.js";

const url = process.env.TORCHLING_COMPOSER_TEST_DATABASE;
if (url)
  it("commits a reviewed private goal and its serial in one application transaction", async () => {
    const endpoint = new URL(url);
    expect(endpoint.hostname).toBe("127.0.0.1");
    expect(endpoint.username).toBe("rakazo_app");
    expect(endpoint.pathname).toMatch(/^\/b(526|530)$/);
    expect(Number(endpoint.port)).toBeGreaterThan(55000);
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    const { pool, prisma } = createDb(url, { encryptContent: false, poolMax: 6 });
    const stop = new AbortController();
    try {
      const org = "org",
        origin = "http://localhost";
      const session = async () => ({
        actor: {
          spaceId: "home",
          userId: "owner",
          email: "owner@example.test",
          isDeploymentOwner: false,
        },
        sessionId: "s1",
      });
      const app = new Hono();
      activateWave5(pool, org);
      mountPhaseOne(pool);
      mountTorchlingWork(app, pool, origin, prisma, session);
      const id = randomUUID();
      const command = {
        action: "create",
        id,
        draft: {
          title: "每周交付",
          metric: "完成 5 项",
          vision: "每周交付计划",
          cadence: "weekly",
          botId: "bot",
        },
      };
      const headers = { origin, "content-type": "application/json", "x-rakazo-space-id": "home" };
      const send = async (body: unknown = command) => {
        const r = await app.request("/api/torchling/goals", {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        });
        const result = (await r.json()) as { error?: string; goalNo?: string; id?: string };
        return { status: r.status, ...result };
      };
      const content = "Approved rules for synthetic personal objectives";
      const standards = ["Enterprise principles for synthetic goal tests", content].map(
        (value, index) => ({
          digest: createHash("sha256").update(JSON.stringify(value)).digest("hex"),
          rules: ["动机", "目标", "价值", "边界", "路径", "一致性"].map((dimension, i) => ({
            dimension,
            constraint: {
              id: `rule-${index}-${i}`,
              requirement: "目标有量化标准",
              passWhen: "存在标题",
              evidenceKind: "目标",
            },
            reason: "缺少标题",
            requiredFacts: ["title"],
            forbiddenFacts: [],
          })),
        }),
      );
      const policies = {
        org,
        standards,
        privateGoal: { approved: true, approvedBy: "owner", revision: "1", content },
      };
      const bound = (config: unknown) =>
        phaseOneRuntime({ key: "fixture", signal: stop.signal, pool, org, policies: config });
      const unbound = await send();
      const defaultId = randomUUID();
      const missing = await bound(undefined)(() => send({ ...command, id: defaultId }), session);
      expect(missing.goalNo).toMatch(/^G-\d+$/);
      const list = await app.request("/api/torchling/goals", { headers });
      expect((await list.json()).goals).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: defaultId })]),
      );
      for (const config of [{}, { org: "" }, { standards: [] }, { org }, { org, standards: [] }]) {
        expect(
          (await bound(config)(() => send({ ...command, id: randomUUID() }), session)).status,
        ).toBe(200);
      }
      expect((await bound({ org: "", standards })(() => send(), session)).status).toBe(403);
      expect((await bound({ org, standards: false })(() => send(), session)).status).toBe(503);
      expect((await bound({ ...policies, org: "foreign" })(() => send(), session)).status).toBe(
        403,
      );
      const only = await bound({ org, standards })(() => send(), session);
      const bind = bound(policies);
      const rollbackId = process.env.TORCHLING_COMPOSER_ROLLBACK_ID;
      if (rollbackId)
        expect((await bind(() => send({ ...command, id: rollbackId }), session)).status).toBe(409);
      const valid = await bind(() => send(), session);
      expect([unbound.status, missing.status, only.status, valid.status]).toEqual([
        503, 200, 409, 200,
      ]);
      expect(valid.goalNo).toMatch(/^G-\d+$/);
      expect(valid.id).toBe(id);
      expect(
        (await bind(() => send({ ...command, action: "edit", revision: 99 }), session)).status,
      ).toBe(409);
      const detail = await app.request(`/api/torchling/goals/${id}`, { headers });
      expect(await detail.json()).toMatchObject({ id, goalNo: valid.goalNo, revision: 1 });
    } finally {
      stop.abort();
      await prisma.$disconnect();
      await pool.end();
      vi.unstubAllEnvs();
    }
  }, 60000);
