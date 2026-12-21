import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { allowedFile, BotAccessFixture, deniedFile } from "./fixture.test-support.js";
import { mountTorchlingBotAccess } from "./index.js";
import type { BotFileAccessRequest, BotFileSummary } from "./model.js";
import { decideBotFileAccess } from "./model.js";

const ORG = "org-a";
const PROJECT = "project-space";
const origin = "https://app.example.test";
const base = "/api/v1/torchling/bot-access";
const F1 = "11111111-1111-4111-8111-111111111111";
const F2 = "22222222-2222-4222-8222-222222222222";

function actor(userId: string): Actor {
  return { userId, spaceId: PROJECT, email: `${userId}@example.test`, isDeploymentOwner: false };
}

const alice = actor("alice");
const bob = actor("bob");

function fixture(): BotAccessFixture {
  return new BotAccessFixture();
}

function mount(state: BotAccessFixture, session: Actor = alice): Hono {
  const app = new Hono();
  mountTorchlingBotAccess(
    app,
    {} as unknown as Pool,
    origin,
    {} as unknown as PrismaClient,
    async () => ({ actor: session, sessionId: "session-a" }),
    state,
  );
  return app;
}

type FilesBody = { botId: string; files: BotFileSummary[] };
const json = async <T>(response: Response): Promise<T> => (await response.json()) as T;
const read = (app: Hono, path: string) => app.request(`${base}${path}`);

function lastFileCall(state: BotAccessFixture): unknown[] {
  const calls = state.queries.filter((entry) => entry.sql.includes("t52:file-access"));
  return calls[calls.length - 1]?.params ?? [];
}

function request(overrides: Partial<BotFileAccessRequest> = {}): BotFileAccessRequest {
  return { org: ORG, userId: "alice", botId: "bot-1", kind: "list", ...overrides };
}

/**
 * A refused file response must be indistinguishable from a missing one: a generic JSON body, no
 * attachment or byte headers, and none of the file's name, id or content.
 */
async function expectNoFileLeak(response: Response, forbidden: string[]): Promise<void> {
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("content-disposition")).toBeNull();
  expect(response.headers.get("x-content-type-options")).toBeNull();
  expect(response.headers.get("content-type")).toContain("application/json");
  const body = (await response.json()) as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(["code", "error"]);
  const text = JSON.stringify(body);
  for (const value of forbidden) expect(text).not.toContain(value);
}

beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG);
});

describe("file authorization is independent from the conversation", () => {
  it("lists the rows the guard statement returned and binds org, caller and Bot", async () => {
    const state = fixture();
    state.fileAccessRows = [
      allowedFile({ file: F1, name: "plan.md" }),
      allowedFile({ file: F2, name: "shared.txt", contents: Buffer.from("shared content") }),
    ];
    const response = await read(mount(state), "/bots/bot-1/files");
    expect(response.status).toBe(200);
    const body = await json<FilesBody>(response);
    expect(body.files.map((file) => file.name).sort()).toEqual(["plan.md", "shared.txt"]);
    expect(lastFileCall(state)).toEqual([ORG, "alice", "bot-1", null, null, null, false]);
  });

  it("gives a conversation member without a file grant no list and no metadata", async () => {
    const state = fixture();
    state.fileAccessRows = [deniedFile()];
    const response = await read(mount(state, bob), "/bots/bot-1/files");
    expect(response.status).toBe(403);
    const text = await response.text();
    expect(text).not.toContain("plan.md");
    expect(text).not.toContain("shared.txt");
  });

  it("searches inside the guard's rows and binds the search term", async () => {
    const state = fixture();
    state.fileAccessRows = [allowedFile({ file: F1, name: "plan.md" })];
    const allowed = await json<FilesBody>(
      await read(mount(state), "/bots/bot-1/files/search?q=plan"),
    );
    expect(allowed.files.map((file) => file.name)).toEqual(["plan.md"]);
    expect(lastFileCall(state)).toEqual([ORG, "alice", "bot-1", null, null, "plan", false]);

    state.fileAccessRows = [deniedFile()];
    const denied = await read(mount(state, bob), "/bots/bot-1/files/search?q=plan");
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toContain("plan.md");
  });

  it("reads bytes only for an allowed row, and 404 with no metadata for a denial", async () => {
    const state = fixture();
    state.fileAccessRows = [allowedFile({ file: F1, name: "plan.md" })];
    const allowed = await read(mount(state), `/bots/bot-1/files/${F1}`);
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("content-type")).toBe("application/octet-stream");
    expect(allowed.headers.get("x-content-type-options")).toBe("nosniff");
    expect(allowed.headers.get("cache-control")).toBe("private, no-store");
    expect(await allowed.text()).toBe("approved plan");
    expect(lastFileCall(state)).toEqual([ORG, "alice", "bot-1", F1, null, null, true]);

    state.fileAccessRows = [deniedFile()];
    await expectNoFileLeak(await read(mount(state, bob), `/bots/bot-1/files/${F1}`), [
      "plan.md",
      "approved plan",
      F1,
    ]);
  });

  it("invalidates the same account's direct read after its grant becomes a denial", async () => {
    const state = fixture();
    const app = mount(state, alice);
    const path = `/bots/bot-1/files/${F1}`;
    state.fileAccessRows = [allowedFile({ file: F1, name: "plan.md" })];
    const before = await read(app, path);
    expect(before.status).toBe(200);
    expect(await before.text()).toBe("approved plan");
    const bound = lastFileCall(state);

    state.fileAccessRows = [deniedFile()];
    const after = await read(app, path);
    // The same account, file and query parameters now reach a revoked grant.
    expect(lastFileCall(state)).toEqual(bound);
    await expectNoFileLeak(after, ["plan.md", "approved plan", F1]);
  });

  it("treats an old link as the same current-guard read", async () => {
    const state = fixture();
    state.fileAccessRows = [allowedFile({ file: F1 })];
    const allowed = await read(mount(state), `/bots/bot-1/files/${F1}/legacy`);
    expect(allowed.status).toBe(200);
    expect(await allowed.text()).toBe("approved plan");
    expect(lastFileCall(state)).toEqual([ORG, "alice", "bot-1", F1, null, null, true]);

    state.fileAccessRows = [deniedFile()];
    await expectNoFileLeak(await read(mount(state, bob), `/bots/bot-1/files/${F1}/legacy`), [
      "plan.md",
      "approved plan",
      F1,
    ]);
  });

  it("invalidates the same account's legacy link after its grant becomes a denial", async () => {
    const state = fixture();
    const app = mount(state, alice);
    const path = `/bots/bot-1/files/${F1}/legacy`;
    state.fileAccessRows = [allowedFile({ file: F1, name: "plan.md" })];
    const before = await read(app, path);
    expect(before.status).toBe(200);
    expect(await before.text()).toBe("approved plan");
    const bound = lastFileCall(state);

    state.fileAccessRows = [deniedFile()];
    const after = await read(app, path);
    expect(lastFileCall(state)).toEqual(bound);
    await expectNoFileLeak(after, ["plan.md", "approved plan", F1]);
  });

  it("guards the configuration entry and the shared-space listing too", async () => {
    const state = fixture();
    state.fileAccessRows = [allowedFile({ file: F1, name: "plan.md" })];
    for (const path of ["/bots/bot-1/file-config", "/bots/bot-1/shared-files"]) {
      const allowed = await read(mount(state), path);
      expect(allowed.status).toBe(200);
      expect((await json<FilesBody>(allowed)).files.map((file) => file.name)).toEqual(["plan.md"]);
      state.fileAccessRows = [deniedFile()];
      const denied = await read(mount(state, bob), path);
      expect(denied.status).toBe(403);
      expect(await denied.text()).not.toContain("plan.md");
      state.fileAccessRows = [allowedFile({ file: F1, name: "plan.md" })];
    }
  });
});

describe("project and Bot scope reach the guard", () => {
  it("binds the requested project to the guard statement", async () => {
    const state = fixture();
    state.fileAccessRows = [allowedFile({ file: F1 })];
    expect((await read(mount(state), `/bots/bot-1/files/${F1}?project=${PROJECT}`)).status).toBe(
      200,
    );
    expect(lastFileCall(state)).toEqual([ORG, "alice", "bot-1", F1, PROJECT, null, true]);
  });

  it("scopes one content row per Bot: the same file is allowed through one Bot and denied through another", async () => {
    const state = fixture();
    state.fileAccessRows = [deniedFile()];
    expect((await read(mount(state), `/bots/bot-1/files/${F2}`)).status).toBe(404);
    expect(lastFileCall(state)).toEqual([ORG, "alice", "bot-1", F2, null, null, true]);

    state.fileAccessRows = [allowedFile({ file: F2, contents: Buffer.from("shared content") })];
    const allowed = await read(mount(state), `/bots/bot-2/files/${F2}`);
    expect(allowed.status).toBe(200);
    expect(await allowed.text()).toBe("shared content");
    expect(lastFileCall(state)).toEqual([ORG, "alice", "bot-2", F2, null, null, true]);
  });

  it("answers a malformed file id with 404 and never queries for it", async () => {
    const state = fixture();
    const before = state.queries.length;
    expect((await read(mount(state), "/bots/bot-1/files/not-a-uuid")).status).toBe(404);
    expect(state.queries.length).toBe(before);
  });

  it("never turns a non-member row into a file reader", async () => {
    const state = fixture();
    state.fileAccessRows = [deniedFile({ member: false, file: F1, name: "plan.md" })];
    const response = await read(mount(state, actor("dave")), "/bots/bot-1/files");
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("plan.md");
  });
});

describe("the guard decision", () => {
  it("denies a non-member and an unavailable Bot before looking at files", () => {
    expect(
      decideBotFileAccess([deniedFile({ member: false, file: F1, name: "plan.md" })], request())
        .reason,
    ).toBe("not-member");
    expect(decideBotFileAccess([deniedFile({ bot: false })], request()).reason).toBe(
      "bot-unavailable",
    );
  });

  it("returns an empty result when no grant covers the Bot", () => {
    const decision = decideBotFileAccess([deniedFile()], request());
    expect(decision).toMatchObject({ allowed: false, reason: "file-not-granted", granted: false });
    expect(decision.files).toEqual([]);
  });

  it("denies a read whose file is not among the allowed rows", () => {
    const decision = decideBotFileAccess(
      [allowedFile({ file: F1 })],
      request({ kind: "read", fileId: F2 }),
    );
    expect(decision).toMatchObject({ allowed: false, reason: "file-not-granted", granted: true });
    expect(decision.content).toBeNull();
  });

  it("returns bytes only for the requested read and never for a list", () => {
    const listed = decideBotFileAccess([allowedFile({ file: F1 })], request());
    expect(listed.allowed).toBe(true);
    expect(listed.content).toBeNull();
    expect(listed.files.map((file) => file.id)).toEqual([F1]);

    const direct = decideBotFileAccess(
      [allowedFile({ file: F1 })],
      request({ kind: "read", fileId: F1 }),
    );
    expect(direct.allowed).toBe(true);
    expect(direct.contentName).toBe("plan.md");
    expect(direct.content?.toString("utf8")).toBe("approved plan");
  });

  it("deduplicates a file returned by both the grant and publisher branches", () => {
    const decision = decideBotFileAccess(
      [allowedFile({ file: F1 }), allowedFile({ file: F1 })],
      request(),
    );
    expect(decision.files).toHaveLength(1);
  });
});
