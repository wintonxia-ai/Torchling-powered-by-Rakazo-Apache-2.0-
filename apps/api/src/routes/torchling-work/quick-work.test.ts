import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountTorchlingWork } from "./index.js";
import type { Context, Tx } from "./model.js";
import { quickRows } from "./quick-work.js";

const origin = "https://example.test";
const basePath = "/api/torchling/work";
const org = "org-a";
const spaceA = { id: "space-a", name: "个人空间" };
const spaceB = { id: "space-b", name: "其他空间" };
const creator = { id: "user-creator", name: "张三" };
const assignee = { id: "user-assignee", name: "李四" };
const outsider = { id: "user-outsider", name: "王五" };

type QuickRow = {
  id: string;
  org: string;
  space_id: string;
  creator_id: string;
  assignee_id: string;
  reviewer_id: string;
  title: string;
  due_at: Date;
  time_zone: string;
  bot_id: string | null;
  bot_name: string | null;
  state: "open" | "pending_review" | "returned" | "approved";
  updated: string;
  decision_id: string | null;
  ai_work_id: string | null;
  specification: string;
  assignee: string;
  reviewer: string;
  creator: string;
};

function createStore(initial: QuickRow[]) {
  const rows = [...initial];
  return {
    rows,
    answer(sql: string, params: unknown[]) {
      if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL)/i.test(sql)) return [];
      if (sql.includes("torchling_governance.work_people")) {
        const [, spaceId, uid] = params as [string, string, string];
        const spaceName = spaceId === spaceA.id ? spaceA.name : spaceB.name;
        const people = [creator, assignee, outsider];
        const found = people.find((p) => p.id === uid);
        return found ? [{ ...found, space_name: spaceName }] : [];
      }
      if (sql.includes("SELECT creator_id FROM torchling_planner.quick_work")) {
        const [qOrg, qSpace, qId, qUser] = params as [string, string, string, string];
        return rows
          .filter(
            (r) =>
              r.org === qOrg &&
              r.space_id === qSpace &&
              r.id === qId &&
              [r.creator_id, r.assignee_id, r.reviewer_id].includes(qUser),
          )
          .map((r) => ({ creator_id: r.creator_id }));
      }
      if (sql.includes("DELETE FROM torchling_planner.quick_work")) {
        const [qOrg, qSpace, qId, qCreator] = params as [string, string, string, string];
        const index = rows.findIndex(
          (r) =>
            r.org === qOrg && r.space_id === qSpace && r.id === qId && r.creator_id === qCreator,
        );
        if (index === -1) return 0;
        rows.splice(index, 1);
        return 1;
      }
      if (sql.includes("FROM torchling_planner.quick_work q")) {
        const [qOrg, qSpace, qUser, qId] = params as [string, string, string, string | undefined];
        return rows.filter(
          (r) =>
            r.org === qOrg &&
            r.space_id === qSpace &&
            [r.creator_id, r.assignee_id, r.reviewer_id].includes(qUser) &&
            (!qId || r.id === qId),
        );
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
}

function makeQuickRow(id: string): QuickRow {
  return {
    id,
    org,
    space_id: spaceA.id,
    creator_id: creator.id,
    assignee_id: assignee.id,
    reviewer_id: creator.id,
    title: "测试快速任务",
    due_at: new Date("2026-12-30T10:00:00Z"),
    time_zone: "Asia/Shanghai",
    bot_id: null,
    bot_name: null,
    state: "open",
    updated: "2026-12-25T10:00:00Z",
    decision_id: null,
    ai_work_id: null,
    specification: "{}",
    assignee: assignee.name,
    reviewer: creator.name,
    creator: creator.name,
  };
}

function mountApp(
  store: ReturnType<typeof createStore>,
  sessionActor: Actor | null,
  changed?: (spaceId: string) => void,
) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
  const queries: { sql: string; params: unknown[] }[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    const answer = store.answer(sql, params);
    return typeof answer === "number"
      ? { rows: [], rowCount: answer }
      : { rows: answer, rowCount: answer.length };
  });
  const connect = vi.fn(async () => ({ query, release: vi.fn() }));
  const app = new Hono();
  mountTorchlingWork(
    app,
    { connect } as unknown as Pool,
    origin,
    {} as PrismaClient,
    async () => (sessionActor ? { actor: sessionActor } : null),
    undefined,
    changed,
  );
  return { app, connect, queries };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("quick-work delete route and permissions", () => {
  it("allows the creator to delete their own quick task and removes it from reads", async () => {
    const id = randomUUID();
    const store = createStore([makeQuickRow(id)]);
    const changed = vi.fn();
    const { app, queries } = mountApp(
      store,
      { userId: creator.id, spaceId: spaceA.id, email: "a@example.test", isDeploymentOwner: false },
      changed,
    );

    const before = await app.request(`${basePath}/quick/${id}`, {
      headers: { "x-rakazo-space-id": spaceA.id },
    });
    expect(before.status).toBe(200);
    const beforeJson = (await before.json()) as { item: { allowedActions: string[] } };
    expect(beforeJson.item.allowedActions).toContain("delete");

    const del = await app.request(`${basePath}/quick/${id}`, {
      method: "DELETE",
      headers: {
        origin,
        "content-type": "application/json",
        "x-rakazo-space-id": spaceA.id,
      },
      body: JSON.stringify({ spaceId: spaceA.id }),
    });
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ ok: true, workId: id, deleted: true });
    expect(changed).toHaveBeenCalledWith(spaceA.id);
    expect(queries.some((q) => q.sql.includes("DELETE FROM torchling_planner.quick_work"))).toBe(
      true,
    );

    const after = await app.request(`${basePath}/quick/${id}`, {
      headers: { "x-rakazo-space-id": spaceA.id },
    });
    expect(after.status).toBe(404);
  });

  it("rejects same-space non-creator participant with 403 and never deletes", async () => {
    const id = randomUUID();
    const store = createStore([makeQuickRow(id)]);
    const { app, queries } = mountApp(store, {
      userId: assignee.id,
      spaceId: spaceA.id,
      email: "b@example.test",
      isDeploymentOwner: false,
    });

    const del = await app.request(`${basePath}/quick/${id}`, {
      method: "DELETE",
      headers: {
        origin,
        "content-type": "application/json",
        "x-rakazo-space-id": spaceA.id,
      },
      body: JSON.stringify({ spaceId: spaceA.id }),
    });
    expect(del.status).toBe(403);
    expect(queries.some((q) => q.sql.includes("DELETE FROM torchling_planner.quick_work"))).toBe(
      false,
    );
    expect(store.rows).toHaveLength(1);
  });

  it("returns 404 without leaking existence for cross-space or non-participant callers", async () => {
    const id = randomUUID();
    const store = createStore([makeQuickRow(id)]);

    const crossSpace = mountApp(store, {
      userId: creator.id,
      spaceId: spaceB.id,
      email: "a@example.test",
      isDeploymentOwner: false,
    });
    const resCross = await crossSpace.app.request(`${basePath}/quick/${id}`, {
      method: "DELETE",
      headers: {
        origin,
        "content-type": "application/json",
        "x-rakazo-space-id": spaceB.id,
      },
      body: JSON.stringify({ spaceId: spaceB.id }),
    });
    expect(resCross.status).toBe(404);

    const nonParticipant = mountApp(store, {
      userId: outsider.id,
      spaceId: spaceA.id,
      email: "c@example.test",
      isDeploymentOwner: false,
    });
    const resOutsider = await nonParticipant.app.request(`${basePath}/quick/${id}`, {
      method: "DELETE",
      headers: {
        origin,
        "content-type": "application/json",
        "x-rakazo-space-id": spaceA.id,
      },
      body: JSON.stringify({ spaceId: spaceA.id }),
    });
    expect(resOutsider.status).toBe(404);
    expect(store.rows).toHaveLength(1);
  });

  it("returns 404 for a non-existent quick task ID", async () => {
    const store = createStore([]);
    const { app } = mountApp(store, {
      userId: creator.id,
      spaceId: spaceA.id,
      email: "a@example.test",
      isDeploymentOwner: false,
    });

    const res = await app.request(`${basePath}/quick/${randomUUID()}`, {
      method: "DELETE",
      headers: {
        origin,
        "content-type": "application/json",
        "x-rakazo-space-id": spaceA.id,
      },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(404);
  });

  it("enforces auth and origin checks before parsing malformed JSON bodies", async () => {
    const id = randomUUID();
    const store = createStore([makeQuickRow(id)]);

    const unauth = mountApp(store, null);
    const resUnauth = await unauth.app.request(`${basePath}/quick/${id}`, {
      method: "DELETE",
      headers: { origin, "content-type": "application/json" },
      body: "{bad json",
    });
    expect(resUnauth.status).toBe(401);
    expect(unauth.connect).not.toHaveBeenCalled();

    const badOrigin = mountApp(store, {
      userId: creator.id,
      spaceId: spaceA.id,
      email: "a@example.test",
      isDeploymentOwner: false,
    });
    const resBadOrigin = await badOrigin.app.request(`${basePath}/quick/${id}`, {
      method: "DELETE",
      headers: {
        origin: "https://evil.test",
        "content-type": "application/json",
        "x-rakazo-space-id": spaceA.id,
      },
      body: "{bad json",
    });
    expect(resBadOrigin.status).toBe(403);
    expect((await resBadOrigin.json()) as { code: string }).toMatchObject({
      code: "INVALID_ORIGIN",
    });
    expect(badOrigin.connect).not.toHaveBeenCalled();
  });

  it("exposes delete in allowedActions only for the creator", async () => {
    const id = randomUUID();
    const store = createStore([makeQuickRow(id)]);
    const tx: Tx = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        const answer = store.answer(sql, params);
        return typeof answer === "number"
          ? { rows: [], rowCount: answer }
          : { rows: answer, rowCount: answer.length };
      }) as unknown as Tx["query"],
    };
    const asCreator: Context = {
      org,
      spaceId: spaceA.id,
      userId: creator.id,
      me: creator,
      space: spaceA,
      ring: undefined,
      tx,
    };
    const asAssignee: Context = { ...asCreator, userId: assignee.id, me: assignee };

    const [creatorItem] = await quickRows(asCreator, id);
    const [assigneeItem] = await quickRows(asAssignee, id);
    expect(creatorItem?.allowedActions).toContain("delete");
    expect(assigneeItem?.allowedActions).not.toContain("delete");
  });
});
