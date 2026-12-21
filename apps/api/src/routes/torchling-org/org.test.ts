import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { currentDbContext, runAsTenant } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { orgRoutes } from "./index.js";
import { executeOrg, orgStore } from "./store.js";

const origin = "https://test.invalid";
const root = "/api/v1/torchling/org";
const actor = {
  userId: "admin",
  spaceId: "team",
  email: "test@example.invalid",
  isDeploymentOwner: false,
};
const session = { actor, sessionId: "cookie-session" };
const headers = { origin, cookie: "mock=1", "content-type": "application/json" };
const teamId = randomUUID();
const confirmationId = randomUUID();
const prepare = { teamId, nextLeaderId: "second", expectedRevision: 4, expectedGrantRevision: 2 };
const preview = {
  teamId,
  previousLeaderId: "first",
  nextLeaderId: "second",
  revision: 4,
  grantRevision: 2,
  confirmationId,
  expiresAt: "2026-12-13T15:20:00Z",
};
const confirm = { confirmationId, confirm: true };
const receipt = {
  teamId,
  leaderId: "second",
  revision: 5,
  grantRevision: 3,
  effectiveAt: "2026-12-13T15:10:00Z",
};
const nodes = [
  { id: "enterprise/e", parentId: null, kind: "enterprise", name: "Group", composition: null },
  {
    id: "dept/d1",
    parentId: "enterprise/e",
    kind: "department",
    name: "研发",
    composition: "mixed",
  },
  { id: "human/u", parentId: "enterprise/e", kind: "human", name: "User", composition: null },
  { id: "bot/b", parentId: "human/u", kind: "bot", name: "Assistant", composition: null },
];
const requestId = randomUUID();

function harness() {
  const raw = vi.fn<(parts: TemplateStringsArray, ...args: unknown[]) => Promise<unknown[]>>();
  const messages = vi.fn();
  const tx = {
    $queryRaw: raw,
    message: { findMany: messages },
  } as unknown as Prisma.TransactionClient;
  const api = orgRoutes(
    origin,
    async () => session,
    (current, cmd) => executeOrg(tx, "enterprise", current, cmd),
  );
  const post = (action: string, payload: object, from = origin) =>
    api.request(`${root}/transfer/${action}`, {
      method: "POST",
      headers: { ...headers, origin: from },
      body: JSON.stringify(payload),
    });
  const get = (route: string) => api.request(root + route, { headers });
  const project = (value: unknown) => raw.mockResolvedValueOnce([{ value }]);
  return { api, raw, messages, post, get, project, tx };
}

it("always projects the public tree in readonly mode with no candidate or session data", async () => {
  const { raw, get } = harness();
  raw.mockImplementation(async (_parts, ...args) => {
    expect(args).toEqual(["enterprise", session.sessionId, false]);
    expect(currentDbContext()).toEqual({ kind: "tenant", userId: "admin", spaceId: "team" });
    return [{ value: { mode: "readonly", revision: 1, nodes } }];
  });
  const response = await get("/tree");
  expect(await response.json()).toEqual({
    mode: "readonly",
    revision: 1,
    tabs: ["企业组织", "AI组织", "AI岗位"],
    nodes,
  });
  expect(response.headers.get("cache-control")).toBe("no-store");
});

it("does not forward a design result to a tree request", async () => {
  const { project, get } = harness();
  project({ mode: "design", nodes, teams: [] });
  const response = await get("/tree");
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("teams");
});

it("refreshes authority for a direct design visit after demotion", async () => {
  const { project, get, raw } = harness();
  project({
    mode: "design",
    revision: 1,
    nodes,
    teams: [
      {
        teamId,
        revision: 4,
        grantRevision: 2,
        leaderId: "first",
        spaceId: "team",
        name: "AI",
        candidates: [{ botId: "second", name: "Candidate" }],
      },
    ],
  });
  project({ code: "FORBIDDEN" });
  expect(await (await get("/design")).json()).toMatchObject({
    mode: "design",
    teams: [{ teamId }],
  });
  expect((await get("/design")).status).toBe(403);
  expect(raw.mock.calls[1]?.slice(1)).toEqual(["enterprise", session.sessionId, true]);
});

it("rejects cross-space sessions and forged query roles before touching the store", async () => {
  const { get, raw, api } = harness();
  expect((await runAsTenant({ ...actor, userId: "other" }, () => get("/design"))).status).toBe(403);
  expect((await get("/design?admin=true")).status).toBe(400);
  expect(
    (await api.request(`${root}/tree`, { headers: { ...headers, "x-rakazo-space-id": "other" } }))
      .status,
  ).toBe(403);
  expect(raw).not.toHaveBeenCalled();
});

it("rejects an edited confirmation, missing approval and cross-origin writes", async () => {
  const { post, raw } = harness();
  expect((await post("confirm", { ...confirm, nextLeaderId: "other" })).status).toBe(400);
  expect((await post("confirm", { confirmationId, confirm: false })).status).toBe(400);
  expect((await post("prepare", prepare, "https://other.invalid")).status).toBe(403);
  expect(raw).not.toHaveBeenCalled();
});

it("pins both native versions and consumes only the issuing session's confirmation", async () => {
  const { project, post, raw } = harness();
  project(preview);
  project(receipt);
  project({ code: "CONFLICT" });
  expect(await (await post("prepare", prepare)).json()).toMatchObject({
    confirmationId,
    previousLeaderId: "first",
  });
  expect(await (await post("confirm", confirm)).json()).toMatchObject({
    leaderId: "second",
    revision: 5,
    grantRevision: 3,
  });
  expect(raw.mock.calls[0]?.slice(1)).toEqual([
    "enterprise",
    session.sessionId,
    teamId,
    "second",
    4,
    2,
  ]);
  expect(raw.mock.calls[1]?.slice(1)).toEqual(["enterprise", session.sessionId, confirmationId]);
  expect((await post("confirm", confirm)).status).toBe(409);
});

it("rejects a preview computed for an outdated grant even when charter revision matches", async () => {
  const { project, post } = harness();
  project({ ...preview, grantRevision: 1 });
  expect((await post("prepare", prepare)).status).toBe(409);
});

it("reads only the current owner's text while a guard is present, then denies the identical URL", async () => {
  const { messages, raw, get } = harness();
  const since = new Date("2026-12-13T14:30:00Z");
  raw.mockResolvedValueOnce([{ leader: "first", since_at: since }]).mockResolvedValueOnce([]);
  messages.mockResolvedValueOnce([
    {
      id: "1",
      role: "bot",
      createdAt: since,
      blocks: [
        { kind: "text", text: "hello" },
        { kind: "file", url: "secret" },
      ],
    },
    {
      id: "2",
      role: "user",
      createdAt: since,
      blocks: [{ kind: "channel_message" }, { kind: "text", text: "group" }],
    },
  ]);
  const url = `/teams/${teamId}/leader/4/2`;
  const response = await get(url);
  expect(await response.json()).toEqual({
    teamId,
    revision: 4,
    grantRevision: 2,
    leaderId: "first",
    messages: [{ role: "bot", text: "hello", createdAt: since.toISOString() }],
  });
  expect(messages.mock.calls[0]?.[0].where).toMatchObject({
    thread: { spaceId: actor.spaceId, userId: actor.userId, botId: "first", groupId: null },
    createdAt: { gt: since },
  });
  expect(raw.mock.calls[0]?.slice(1)).toEqual(["enterprise", session.sessionId, teamId, 4, 2]);
  expect((await get(url)).status).toBe(403);
  expect(messages).toHaveBeenCalledTimes(1);
});

it("propagates invalid decisions through the transaction boundary and allows a clean retry", async () => {
  const { project, tx } = harness();
  const transactions: string[] = [];
  const db = {
    $transaction: async (work: (client: Prisma.TransactionClient) => Promise<unknown>) => {
      try {
        const result = await work(tx);
        transactions.push("commit");
        return result;
      } catch (error) {
        transactions.push("rollback");
        throw error;
      }
    },
  } as unknown as PrismaClient;
  const store = orgStore(db, "enterprise");
  const cmd = { action: "confirm", confirmationId } as const;
  project({ ...receipt, grantRevision: undefined });
  await expect(store(session, cmd)).rejects.toThrow();
  project(receipt);
  await expect(store(session, cmd)).resolves.toMatchObject({ leaderId: "second" });
  expect(transactions).toEqual(["rollback", "commit"]);
});

it("maps native lock competition to a retryable conflict without forwarding SQL parameters", async () => {
  const { post, raw } = harness();
  raw.mockRejectedValueOnce(Object.assign(new Error("private SQL parameters"), { code: "55P03" }));
  const response = await post("confirm", confirm);
  expect(response.status).toBe(409);
  expect(await response.text()).not.toContain("private SQL");
});

function nodePost(api: ReturnType<typeof harness>["api"], action: string, payload: object) {
  return api.request(`${root}/node-${action}`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
}

it("creates a department through org_node_add and validates its result", async () => {
  const { api, project } = harness();
  project({ nodeId: "dept/11111111-1111-4111-a111-111111111111", revision: 2, replayed: false });
  const response = await nodePost(api, "add", {
    parentId: "enterprise/enterprise",
    name: " 研发部 ",
    composition: "mixed",
    requestId,
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    nodeId: "dept/11111111-1111-4111-a111-111111111111",
    revision: 2,
    replayed: false,
  });
});

it("moves a real member into a department and rejects invented shapes", async () => {
  const { api, project, raw } = harness();
  project({ nodeId: "human/u", revision: 3, replayed: false });
  const response = await nodePost(api, "add", {
    parentId: "dept/11111111-1111-4111-a111-111111111111",
    memberKind: "human",
    memberId: "u",
    role: "负责人",
    requestId,
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ nodeId: "human/u", revision: 3 });
  const calls = raw.mock.calls.filter((call) => String(call[0][0]).includes("org_node_add"));
  expect(calls[0]?.slice(1)).toEqual([
    "enterprise",
    session.sessionId,
    requestId,
    "dept/11111111-1111-4111-a111-111111111111",
    null,
    null,
    "human",
    "u",
    "负责人",
  ]);
  expect(
    await nodePost(api, "add", {
      parentId: "enterprise/enterprise",
      name: "D",
      composition: "human",
      memberKind: "human",
      memberId: "u",
      requestId,
    }),
  ).toHaveProperty("status", 400);
  expect(
    await nodePost(api, "add", { parentId: "enterprise/enterprise", name: "D", requestId }),
  ).toHaveProperty("status", 400);
  expect(raw.mock.calls.filter((call) => String(call[0][0]).includes("org_node_add"))).toHaveLength(
    1,
  );
});

it("adjusts and deletes departments, including non-empty and forbidden refusals", async () => {
  const { api, project } = harness();
  project({ nodeId: "dept/11111111-1111-4111-a111-111111111111", revision: 4, replayed: false });
  const adjusted = await nodePost(api, "adjust", {
    nodeId: "dept/11111111-1111-4111-a111-111111111111",
    name: "研发中心",
    parentId: "enterprise/enterprise",
    composition: "ai",
    expectedRevision: 3,
    requestId,
  });
  expect(adjusted.status).toBe(200);
  expect(await adjusted.json()).toEqual({
    nodeId: "dept/11111111-1111-4111-a111-111111111111",
    revision: 4,
    replayed: false,
  });
  project({ code: "NODE_NOT_EMPTY", error: "部门下仍有成员，请先迁移后再删除" });
  const blocked = await nodePost(api, "delete", {
    nodeId: "dept/11111111-1111-4111-a111-111111111111",
    expectedRevision: 4,
    requestId,
  });
  expect(blocked.status).toBe(409);
  expect(await blocked.json()).toEqual({
    code: "NODE_NOT_EMPTY",
    error: "部门下仍有成员，请先迁移后再删除",
  });
  project({ code: "FORBIDDEN" });
  const forbidden = await nodePost(api, "delete", {
    nodeId: "dept/11111111-1111-4111-a111-111111111111",
    expectedRevision: 4,
    requestId,
  });
  expect(forbidden.status).toBe(403);
  expect(await forbidden.json()).toMatchObject({ code: "FORBIDDEN" });
});

it("rejects a replayed node change whose request identifier was reused with a different payload", async () => {
  const { api, project } = harness();
  project({ code: "CONFLICT", error: "请求编号已用于其他变更" });
  const response = await nodePost(api, "adjust", {
    nodeId: "dept/11111111-1111-4111-a111-111111111111",
    name: "另一个名称",
    parentId: "enterprise/enterprise",
    expectedRevision: 3,
    requestId,
  });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "CONFLICT" });
});
