import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BotAccessFixture, projectBotRow } from "./fixture.test-support.js";
import { mountTorchlingBotAccess } from "./index.js";
import type { ProjectBot } from "./model.js";

const ORG = "org-a";
const PROJECT = "project-space";
const origin = "https://app.example.test";

function actor(userId: string, spaceId = PROJECT): Actor {
  return { userId, spaceId, email: `${userId}@example.test`, isDeploymentOwner: false };
}

const alice = actor("alice");
const bob = actor("bob");

function fixture(): BotAccessFixture {
  return new BotAccessFixture();
}

function mount(state: BotAccessFixture, session: Actor | null = alice): Hono {
  const app = new Hono();
  mountTorchlingBotAccess(
    app,
    {} as unknown as Pool,
    origin,
    {} as unknown as PrismaClient,
    async () => (session ? { actor: session, sessionId: "session-a" } : null),
    state,
  );
  return app;
}

const post = (app: Hono, path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });

const json = async <T>(response: Response): Promise<T> => (await response.json()) as T;

type BotsBody = { projectId: string; bots: ProjectBot[] };
type ConversationBody = { conversationId: string; created: boolean; entry: string };
const memberPath = `/api/v1/torchling/bot-access/projects/${PROJECT}/bots/bot-1/conversation`;
const botPath = "/api/v1/torchling/bot-access/bots/bot-1/conversation";

beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG);
});

describe("approved project Bot projection", () => {
  it("passes the project and caller to the projection statement and returns its rows", async () => {
    const state = fixture();
    state.projectBotsRows = [
      projectBotRow({ id: "bot-1", conversationId: null, fileAccess: true }),
      projectBotRow({ id: "bot-2", name: "Review Bot", fileAccess: true }),
    ];
    const response = await mount(state).request(
      `/api/v1/torchling/bot-access/projects/${PROJECT}/bots`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await json<BotsBody>(response);
    expect(body).toEqual({
      projectId: PROJECT,
      bots: [expect.objectContaining({ id: "bot-1" }), expect.objectContaining({ id: "bot-2" })],
    });
    const call = state.queries.find((entry) => entry.sql.includes("t52:project-bots"));
    expect(call?.params).toEqual([ORG, PROJECT, "alice"]);
  });

  it("returns the same empty projection for a non-member, without a second query", async () => {
    const state = fixture();
    const response = await mount(state, actor("dave")).request(
      `/api/v1/torchling/bot-access/projects/${PROJECT}/bots`,
    );
    expect(response.status).toBe(200);
    expect(await json<BotsBody>(response)).toEqual({ projectId: PROJECT, bots: [] });
    expect(state.queries).toHaveLength(1);
  });

  it("requires a session before reading anything", async () => {
    const state = fixture();
    const response = await mount(state, null).request(
      `/api/v1/torchling/bot-access/projects/${PROJECT}/bots`,
    );
    expect(response.status).toBe(401);
    expect(state.queries).toHaveLength(0);
  });

  it("returns one projected Bot, and 404 when the statement yields no row", async () => {
    const state = fixture();
    state.projectBotRows = [projectBotRow({ id: "bot-2", name: "Review Bot" })];
    const found = await mount(state).request(
      `/api/v1/torchling/bot-access/projects/${PROJECT}/bots/bot-2`,
    );
    expect(found.status).toBe(200);
    expect((await json<{ bot: ProjectBot }>(found)).bot).toMatchObject({
      id: "bot-2",
      projectId: PROJECT,
      canManage: false,
    });
    state.projectBotRows = [];
    const missing = await mount(state).request(
      `/api/v1/torchling/bot-access/projects/${PROJECT}/bots/unknown`,
    );
    expect(missing.status).toBe(404);
  });
});

describe("one conversation per member and Bot", () => {
  function scriptAccess(state: BotAccessFixture) {
    state.projectBotRows = [projectBotRow()];
    state.accessibleBotRows = [{ bot: "bot-1", space: PROJECT, ownerId: "carol" }];
  }

  // Script the two claim statements per call: a row means the insert won, an empty insert
  // followed by a select row means the unique key was already taken, and an empty select means
  // the row is not visible (revoked). The double does not compute any of these outcomes.
  function scriptCreated(state: BotAccessFixture, id: string) {
    state.conversationInsertRows.push([{ id }]);
  }

  function scriptReused(state: BotAccessFixture, id: string) {
    state.conversationInsertRows.push([]);
    state.conversationSelectRows.push([{ id }]);
  }

  function scriptUnavailable(state: BotAccessFixture) {
    state.conversationInsertRows.push([]);
    state.conversationSelectRows.push([]);
  }

  it("creates it from the member entry and reuses it from the Bot entry", async () => {
    const state = fixture();
    scriptAccess(state);
    scriptCreated(state, "conversation-1");
    scriptReused(state, "conversation-1");
    const app = mount(state);
    const member = await post(app, memberPath, { entry: "member" });
    expect(member.status).toBe(200);
    const first = await json<ConversationBody>(member);
    expect(first).toMatchObject({ conversationId: "conversation-1", created: true });

    const bot = await post(app, botPath, { entry: "bot" });
    expect(bot.status).toBe(200);
    const second = await json<ConversationBody>(bot);
    expect(second).toMatchObject({ conversationId: "conversation-1", created: false });

    const claim = state.queries.find((entry) => entry.sql.includes("t52:conversation-insert"));
    expect(claim?.params).toEqual([ORG, "bot-1", "alice"]);
    expect(state.conversationInsertRows).toHaveLength(2);
  });

  it("creates exactly one conversation when both real entry points send at once", async () => {
    const state = fixture();
    scriptAccess(state);
    scriptCreated(state, "conversation-1");
    scriptReused(state, "conversation-1");
    const app = mount(state);
    const responses = await Promise.all([
      post(app, memberPath, { entry: "member" }),
      post(app, botPath, { entry: "bot" }),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const bodies = await Promise.all(responses.map((response) => json<ConversationBody>(response)));
    expect(bodies.map((body) => body.entry).sort()).toEqual(["bot", "member"]);
    expect(new Set(bodies.map((body) => body.conversationId)).size).toBe(1);
    expect(bodies.filter((body) => body.created)).toHaveLength(1);
  });

  it("keeps two accounts apart: the two scripted claims keep different conversations", async () => {
    const state = fixture();
    scriptAccess(state);
    scriptCreated(state, "conversation-alice");
    scriptCreated(state, "conversation-bob");
    const first = await json<ConversationBody>(
      await post(mount(state, alice), botPath, { entry: "member" }),
    );
    const second = await json<ConversationBody>(
      await post(mount(state, bob), botPath, { entry: "member" }),
    );
    expect(first.conversationId).toBe("conversation-alice");
    expect(second.conversationId).toBe("conversation-bob");
    const claims = state.queries.filter((entry) => entry.sql.includes("t52:conversation-insert"));
    expect(claims.map((entry) => entry.params?.[2])).toEqual(["alice", "bob"]);
  });

  it("does not hand back a conversation whose access was revoked", async () => {
    const state = fixture();
    // The projection still answers, but both claim statements return no row.
    scriptAccess(state);
    scriptUnavailable(state);
    const response = await post(mount(state), memberPath, { entry: "member" });
    expect(response.status).toBe(404);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["code", "error"]);
  });

  it("refuses a conversation for a Bot the member cannot use, without claiming a row", async () => {
    const state = fixture();
    state.accessibleBotRows = [];
    const response = await post(mount(state), botPath, { entry: "bot" });
    expect(response.status).toBe(404);
    expect(
      state.queries.filter((entry) => entry.sql.includes("t52:conversation-insert")),
    ).toHaveLength(0);
  });

  it("rejects a write from another origin and a malformed body before claiming", async () => {
    const state = fixture();
    scriptAccess(state);
    const app = mount(state);
    const foreign = await post(
      app,
      botPath,
      { entry: "member" },
      { origin: "https://evil.example.test" },
    );
    expect(foreign.status).toBe(403);
    const wrong = await post(app, botPath, { entry: "somewhere" });
    expect(wrong.status).toBe(400);
    expect(
      state.queries.filter((entry) => entry.sql.includes("t52:conversation-insert")),
    ).toHaveLength(0);
  });
});
