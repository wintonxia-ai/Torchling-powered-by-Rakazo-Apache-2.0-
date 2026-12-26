import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { deferred } from "@rakazo/core/test-async";
import type { Pool, PrismaClient } from "@rakazo/db";
import type { VisualSessionStore } from "@rakazo/db/visual-studio";
import { withVisualSessionStore } from "@rakazo/db/visual-studio";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as audit from "./audit.js";
import * as cards from "./group-visual-cards.js";
import { MockVisualStudioUpstream } from "./mock-upstream.js";
import * as rbac from "./rbac.js";
import { mountVisualStudio } from "./routes.js";

const db = createRequire(createRequire(import.meta.url).resolve("@rakazo/db"));
const dev = createRequire(createRequire(db.resolve("prisma/package.json")).resolve("@prisma/dev"));
const {
  PGlite,
}: {
  PGlite: new () => {
    query: (sql: string, args?: unknown[]) => Promise<unknown>;
    exec: (sql: string) => Promise<unknown>;
    close: () => Promise<void>;
  };
} = dev("@electric-sql/pglite");
const pg = new PGlite();
const origin = "https://local.invalid";
const scope = { orgId: "lease-org", spaceId: "space", userId: "alice" };
const pool = {
  connect: async () => ({ query: pg.query.bind(pg), release: () => {} }),
} as unknown as Pool;
const run = <T>(work: (store: VisualSessionStore) => Promise<T>) =>
  withVisualSessionStore(pool, scope, work);
const upstream = new MockVisualStudioUpstream();
function instance() {
  const app = new Hono();
  mountVisualStudio(app, {
    upstream,
    origin,
    pool,
    prisma: {} as PrismaClient,
    jobs: { enqueueIn: vi.fn(), cancelIn: vi.fn() },
    events: { notify: vi.fn() },
    requestSession: async () => ({ actor: scope, sessionId: "login" }),
  });
  return (sid: string, body: object) =>
    app.request(`/api/v1/torchling/visual-studio/sessions/${sid}/iterate`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
}
async function create() {
  const sessionId = await upstream.create({});
  await run((store) =>
    store.createSession({
      sessionId,
      scopeType: "bot_thread",
      cardMessageId: randomUUID(),
      boundBotId: "bot",
      threadId: "thread",
      approverUserIds: [],
      targetFileSpaceId: randomUUID(),
    }),
  );
  return sessionId;
}
beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", scope.orgId);
  vi.spyOn(rbac, "checkAccess").mockResolvedValue({
    displayName: "Alice",
    boundBotId: "bot",
    permissions: { canCreate: true, canView: true, canIterate: true, canApprove: true },
  });
  vi.spyOn(audit, "auditVisual").mockResolvedValue(undefined);
  vi.spyOn(cards, "writeCard").mockResolvedValue(undefined);
});
beforeAll(async () => {
  await pg.exec(`CREATE ROLE rakazo_app; CREATE ROLE tl_stage_a_migrator; CREATE SCHEMA torchling_governance;
 CREATE TABLE torchling_governance.group_participants(org text,space_id text,group_id text,kind text,subject_id text,left_at timestamptz,revoked_at timestamptz,joined_at timestamptz);
 CREATE FUNCTION torchling_governance.project_group_period_valid(text,text,text,timestamptz) RETURNS boolean LANGUAGE sql AS 'SELECT true';`);
  await pg.exec(
    readFileSync(
      new URL(
        "../../../../../yansheng/governance/stage-a/50-runtime/22-visual-studio-sessions.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
}, 30000);
afterAll(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await pg.close();
});

describe("VETO-09", () => {
  it("rejects a second API instance while the first waits outside its transaction", async () => {
    const sid = await create();
    const entered = deferred(),
      resume = deferred();
    upstream.faults.beforeIteration = async () => {
      entered.resolve();
      await resume.promise;
    };
    const first = instance()(sid, { baseRoundNo: 0 });
    await entered.promise;
    try {
      const second = await instance()(sid, { baseRoundNo: 0 });
      expect(second.status).toBe(423);
      expect(await second.json()).toMatchObject({ code: "SESSION_BUSY", busyBy: "Alice" });
    } finally {
      resume.resolve();
      delete upstream.faults.beforeIteration;
    }
    expect((await first).status).toBe(200);
    const old = await instance()(sid, { baseRoundNo: 0 });
    expect(old.status).toBe(409);
    expect(await old.json()).toMatchObject({
      code: "VERSION_CONFLICT",
      currentRoundNo: 1,
      latestDraftMeta: { versions: [{ roundNo: 1 }] },
    });
    expect((await instance()(sid, {})).status).toBe(400);
  });
  it("reclaims a crashed instance's lease and fences its late result", async () => {
    const sessionId = await create();
    const lease = await run((store) =>
      store.acquireIterationLease({ sessionId, displayName: "Alice", baseRoundNo: 0 }),
    );
    if (lease.replayed) throw new Error("unexpected replay");
    await pg.query(
      "UPDATE torchling_governance.visual_studio_sessions SET busy_expires_at=now()-interval '1 second' WHERE session_id=$1",
      [sessionId],
    );
    expect((await instance()(sessionId, { baseRoundNo: 0 })).status).toBe(200);
    await expect(run((store) => store.releaseIteration(lease))).rejects.toMatchObject({
      code: "LEASE_LOST",
    });
    expect(await run((store) => store.getSession(sessionId))).toMatchObject({
      status: "draft",
      currentRoundNo: 1,
      busy: false,
    });
  });
  it("releases a failed generation without advancing the round", async () => {
    const sid = await create();
    upstream.faults.beforeIteration = async () => {
      throw new Error("upstream offline");
    };
    try {
      expect((await instance()(sid, { baseRoundNo: 0 })).status).toBe(503);
    } finally {
      delete upstream.faults.beforeIteration;
    }
    expect(await run((store) => store.getSession(sid))).toMatchObject({
      status: "idle",
      currentRoundNo: 0,
      busy: false,
    });
  });
});
