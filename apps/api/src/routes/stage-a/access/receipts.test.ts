import { randomUUID } from "node:crypto";
import type { Effect, StageATx } from "@rakazo/contracts/stage-a";
import {
  createFailClosedStageAPorts,
  ExecutionContextSchema,
  PermissionFourLayerCheckSchema,
} from "@rakazo/contracts/stage-a";
import { deferred } from "@rakazo/core/test-async";
import { commitAccessOnce, createDb } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mountCompanyWorkspaces } from "../../company-workspaces.js";
import type { Session } from "../../torchling-customer/http.js";
import { accessRoutes } from "./access.js";

const port = Number(process.env.A1_TEST_PORT);
const origin = "https://a1.test";
const headers = { "content-type": "application/json", origin, cookie: "test=1" };
const session = async () =>
  ({
    sessionId: "fixture",
    actor: { userId: "u", spaceId: "home", role: "member" },
  }) as unknown as Session;
const scope = {
  orgId: "o",
  spaceId: "home",
  userId: "u",
  botId: "b1",
  threadId: "t",
  channel: "native" as const,
};
const trace = {
  runId: "r",
  messageId: "m",
  turnId: "turn",
  inferenceId: "i",
  requestId: "q",
  stepId: "s",
};
const target = { id: "target", rev: "1", digest: "a".repeat(64) };
const effect: Effect = {
  operationId: "op",
  action: "write",
  target,
  contentDigest: target.digest,
  count: 1,
  bytes: 1,
  reversible: false,
};
function decision(action: Effect, allowed = true) {
  return PermissionFourLayerCheckSchema.parse({
    allowed,
    decision: allowed ? "allow" : "deny",
    actorMode: "delegate",
    reason: allowed ? "ok" : "revoked",
    nextAction: null,
    layers: Array(4).fill({ result: allowed ? "pass" : "deny", reason: "fixture" }),
    action,
    resourceRevs: [],
    policyRev: "1",
    validUntil: "2099-01-01T00:00:00.000Z",
  });
}
const ctx = ExecutionContextSchema.parse({
  v: 1,
  scope,
  trace,
  identity: target,
  position: null,
  purpose: "chat",
  basis: [],
  requiredEvidence: [],
  skills: [],
  eligibleModels: [],
  selectedPath: "conversation",
  rootId: "root",
  ancestors: [],
  authEpoch: "1",
  permission: decision(effect),
});

// Only the disposable PG fixture sets this port. Never use the application's DB URL.
describe.runIf(process.env.A1_TEST_PORT)("A1 disposable PG15 receipts", () => {
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    if (
      !Number.isInteger(port) ||
      port < 49152 ||
      port > 65535 ||
      [55434, 56134, 54134, 53134].includes(port)
    )
      throw Error("isolated port required");
    db = createDb(`postgresql://rakazo_app@127.0.0.1:${port}/a1`, { encryptContent: false });
    const probe =
      await db.pool.query(`SELECT current_database() AS db,inet_server_port() AS port,rolsuper,rolbypassrls,
   has_any_column_privilege(current_user,'torchling_governance.workspace_requests','UPDATE') AS writable,
   has_column_privilege(current_user,'torchling_governance.workspace_requests','state','INSERT') AS decide
   FROM pg_roles WHERE rolname=current_user AND current_user='rakazo_app'`);
    expect(probe.rows).toEqual([
      { db: "a1", port, rolsuper: false, rolbypassrls: false, writable: false, decide: false },
    ]);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (db) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });
  it("serializes two OperationKey commits and authorizes before replay or conflict", async () => {
    const ready = deferred();
    const ids = new Set<number>();
    let revoked = false,
      revokedAtCommit = false;
    const app = accessRoutes(origin, session, {
      ports: {
        ...createFailClosedStageAPorts(),
        resolveExecutionContext: async () => ctx,
        checkAction: async (_c, e) => decision(e, !revoked),
      },
      transaction: async (_s, input, run) =>
        db.prisma.$transaction(
          async (client) => {
            if (ids.size < 2) {
              const [row] = await client.$queryRaw<
                { pid: number }[]
              >`SELECT pg_backend_pid() AS pid`;
              if (!row) throw Error("missing backend");
              ids.add(row.pid);
              if (ids.size === 2) ready.resolve();
              await ready.promise;
            }
            const action = {
              ...effect,
              contentDigest: (input.input[0]?.body === "v1" ? "a" : "b").repeat(64),
            };
            const key = {
              orgId: scope.orgId,
              actor: scope.userId,
              operationId: input.operationId,
              action: action.action,
            };
            return run({
              scope,
              trace,
              tx: Object.freeze({}) as StageATx,
              effect: action,
              commit: () =>
                commitAccessOnce(client, ctx, key, async () => decision(action, !revokedAtCommit), {
                  read: async (k) =>
                    (
                      await client.$queryRaw<
                        { id: string; digest: string }[]
                      >`SELECT id,digest FROM public.a1_receipts WHERE op=${JSON.stringify(k)}`
                    )[0],
                  record: async (k, digest) => {
                    const id = randomUUID();
                    await client.$executeRaw`INSERT INTO public.a1_receipts(op,id,digest) VALUES(${JSON.stringify(k)},${id},${digest})`;
                    return { id, digest };
                  },
                }),
            });
          },
          { isolationLevel: "ReadCommitted" },
        ),
    });
    const post = (body = "v1") =>
      app.request("/api/v1/torchling/stage-a/access", {
        method: "POST",
        headers,
        body: JSON.stringify({
          v: 1,
          operationId: effect.operationId,
          target,
          input: [{ source: "conversation", trust: "untrusted", body }],
        }),
      });
    const one = async () =>
      expect((await db.pool.query("SELECT id FROM public.a1_receipts")).rowCount).toBe(1);
    const [a, b] = await Promise.all([post(), post()]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(ids.size).toBe(2);
    const receipt = await a.json();
    expect(receipt).toEqual({ id: expect.any(String) });
    expect(await b.json()).toEqual(receipt);
    await one();
    const replay = await post();
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(receipt);
    await one();
    const conflict = await post("v2");
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({
      code: "CONFLICT",
      reason: expect.any(String),
      nextAction: expect.any(String),
      safeToRetry: false,
    });
    await one();
    revoked = true;
    expect((await post()).status).toBe(403);
    expect((await post("v2")).status).toBe(403);
    await one();
    revoked = false;
    revokedAtCommit = true;
    expect((await post()).status).toBe(403);
    await one();
  });
  for (const [kind, recipients, bot, concurrent] of [
    ["all", null, "b1", "b3"],
    ["members", ["member"], "b2", "b4"],
  ] as const) {
    it(`workspace_submit ${kind} restores the original lost receipt under the publishing ACL`, async () => {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "o");
      const app = new Hono();
      const errors: string[] = [];
      app.onError((e, c) => {
        errors.push("code" in e ? String(e.code) : e.name);
        return c.json({}, 500);
      });
      mountCompanyWorkspaces(app, db.pool, origin, db.prisma, session);
      const guide = { responsibilities: "核对文稿", collaboration: "与作者协作", example: "校稿" };
      const command = {
        action: "bot",
        bot,
        postName: "公开校核员",
        reason: "公共申请",
        brief: "对外介绍",
        guide,
        recipients,
        skillIds: [],
      };
      const id = randomUUID();
      const post = (changes: object = {}, key: string = id) =>
        app.request("/api/v1/torchling/workspaces", {
          method: "POST",
          headers: { ...headers, "Idempotency-Key": key },
          body: JSON.stringify({ ...command, ...changes }),
        });
      const state = async (source: string, key: string) => {
        expect(
          (await db.pool.query("SELECT id FROM public.bots WHERE id=$1", [source])).rowCount,
        ).toBe(1);
        const rows = await db.pool.query(
          "SELECT id,state,reason,snapshot,audience FROM torchling_governance.workspace_requests WHERE source=$1",
          [source],
        );
        expect(rows.rows).toEqual([
          {
            id: key,
            state: "pending",
            reason: command.reason,
            audience: recipients ?? [],
            snapshot: {
              name: command.postName,
              description: guide.responsibilities,
              instructions: command.reason,
              brief: command.brief,
              guide,
              recipients,
              skills: "",
              skillIds: [],
              direct: true,
              representative: true,
              color: "blue",
              avatarSet: "a",
              sourceName: source,
            },
          },
        ]);
        expect(errors).toEqual([]);
      };
      const first = await post();
      expect(errors).toEqual([]);
      expect(first.status).toBe(200);
      await state(bot, id);
      // Discard the first HTTP body. The retry knows only its original command and key.
      const retry = await post({}, id.toUpperCase());
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual({ id, state: "pending" });
      await state(bot, id);
      for (const changed of [
        { postName: "另一岗" },
        { reason: "新理由" },
        { brief: "另一介绍" },
        { guide: { ...guide, example: "另一示范" } },
        { recipients: recipients ? null : ["member"] },
        { priorId: randomUUID() },
        { bot: concurrent },
      ]) {
        expect((await post(changed)).status).toBe(409);
        await state(bot, id);
      }
      const next = randomUUID();
      const both = await Promise.all([
        post({ bot: concurrent }, next),
        post({ bot: concurrent }, next),
      ]);
      for (const r of both) {
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ id: next, state: "pending" });
      }
      await state(concurrent, next);
    });
  }
});
