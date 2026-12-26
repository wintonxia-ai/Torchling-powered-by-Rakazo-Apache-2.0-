import { createHash } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import * as engine from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { mountCompanyPrivateChat } from "../company-private-chat.js";
import * as acl from "../torchling-documents/acl-and-tickets.js";
import { allowedFile, deniedFile } from "./fixture.test-support.js";
import type { BotFileAccessRow, BotFileSummary } from "./model.js";

// The company route resolves its tenant from the environment; the fixture serves one enterprise.
vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof import("@rakazo/db")>()),
  companyWorkspaceOrg: () => "org-a",
}));
vi.mock("../company-chat-model-consent.js", () => ({
  companyChatConsent: () => {
    throw new Error("No model access in the route fixture");
  },
}));

const ORG = "org-a";
const BOT = "unit-bot";
const origin = "https://unit.example.test";
const base = `/api/v1/torchling/company-bots/${BOT}/private-chat`;
const F1 = "11111111-1111-4111-8111-111111111111";
const F2 = "22222222-2222-4222-8222-222222222222";
const F3 = "33333333-3333-4333-8333-333333333333";

const actor: Actor = {
  userId: "member",
  spaceId: "space",
  email: "member@example.test",
  isDeploymentOwner: false,
};

type Fixture = ReturnType<typeof fixture>;

/**
 * The real private-chat route over a scripted pool. The fixture answers the route's admission
 * statements and the guard's one statement; it never decides an authorization outcome itself.
 */
function fixture(options: { admin?: boolean; applicant?: boolean; canSend?: boolean } = {}) {
  const state = {
    fileAccessRows: [] as BotFileAccessRow[],
    admin: options.admin ?? false,
    applicant: options.applicant ?? false,
    canSend: options.canSend ?? true,
    deleteFound: true,
    deletes: [] as unknown[][],
    lastPrompt: "",
  };
  const calls: { sql: string; params: unknown[] }[] = [];
  const rows = (...data: unknown[]) => ({ rows: data, rowCount: data.length });
  async function query(statement: string, args: unknown[] = []) {
    const sql = statement.trim().replace(/\s+/g, " ");
    calls.push({ sql, params: args });
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return rows();
    if (sql.includes("JOIN public.session"))
      return rows({ space: "space", admin: state.admin, reviewer: false, description: "fixture" });
    if (sql.includes("torchling_governance.representative_posts"))
      return rows({ representative: true, can_send: state.canSend, applicant: state.applicant });
    if (sql.includes("/* t52:file-access */")) return rows(...state.fileAccessRows);

    if (sql.startsWith("DELETE FROM torchling_governance.public_bot_files")) {
      state.deletes.push(args);
      return { rows: [], rowCount: state.deleteFound ? 1 : 0 };
    }
    if (sql.startsWith("INSERT INTO torchling_governance.bot_dm(")) return rows();
    if (sql.startsWith("SELECT id FROM torchling_governance.bot_dm "))
      return rows({ id: "conversation-1" });
    if (sql.startsWith("INSERT INTO torchling_governance.bot_dm_turn")) {
      state.lastPrompt = String(args[2]);
      return rows();
    }
    if (sql.startsWith("SELECT DISTINCT ON (topic)"))
      return rows({ id: "abcdef01-2345", title: "历史测试" });
    if (sql.startsWith("SELECT seq::text AS id,prompt,answer,state,"))
      return rows({ id: "2", prompt: state.lastPrompt });
    if (sql.startsWith("SELECT seq::text AS id, prompt AS text"))
      return rows({ id: "1", text: "earlier turn", answer: "earlier answer", state: "done" });
    throw new Error(`unexpected statement: ${sql.slice(0, 90)}`);
  }
  const app = new Hono();
  const pool = { connect: async () => ({ query, release: () => {} }) } as unknown as Pool;
  mountCompanyPrivateChat(
    app,
    pool,
    origin,
    async () => ({ actor, sessionId: "session-a" }),
    {} as Parameters<typeof mountCompanyPrivateChat>[4],
  );
  return { app, state, calls };
}

const json = async <T>(response: Response): Promise<T> => (await response.json()) as T;

async function get(app: Hono, path: string): Promise<Response> {
  return app.request(`${base}${path}`);
}

async function upload(app: Hono, text: string, name = "plan.md"): Promise<Response> {
  return app.request(`${base}/files`, {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/octet-stream",
      "x-file-name": encodeURIComponent(name),
    },
    body: text,
  });
}

async function takedown(app: Hono, id: string): Promise<Response> {
  return app.request(`${base}/files/${id}`, { method: "DELETE", headers: { origin } });
}

async function send(app: Hono, text: string): Promise<Response> {
  return app.request(base, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ nonce: crypto.randomUUID(), text }),
  });
}

function guardParams(state: Fixture): unknown[] | undefined {
  return state.calls.filter((call) => call.sql.includes("/* t52:file-access */")).at(-1)?.params;
}

/** A refusal is a generic JSON body and headers with no attachment, byte or file field. */
async function expectRefused(response: Response, status: 403 | 404, forbidden: string[]) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("content-disposition")).toBeNull();
  expect(response.headers.get("x-content-type-options")).toBeNull();
  expect(response.headers.get("content-type")).toContain("application/json");
  const body = await json<Record<string, unknown>>(response);
  expect(Object.keys(body)).toEqual(["error"]);
  for (const value of forbidden) expect(JSON.stringify(body)).not.toContain(value);
}

type Entry = {
  name: string;
  path: string;
  status: 403 | 404;
  file: string | null;
  query: string | null;
};

// The six file entries D2's guard defines, each reached on the mounted private-chat route.
const entries: Entry[] = [
  { name: "list", path: "/files", status: 403, file: null, query: null },
  { name: "search", path: "/files?q=plan", status: 403, file: null, query: "plan" },
  { name: "config", path: "/files?view=config", status: 403, file: null, query: null },
  { name: "shared space", path: "/files?view=shared", status: 403, file: null, query: null },
  { name: "direct read", path: `/files/${F1}`, status: 403, file: F1, query: null },
  { name: "legacy link", path: `/files/${F1}?legacy=1`, status: 403, file: F1, query: null },
];

describe("a conversation member without a file grant sees nothing", () => {
  it.each(entries)(
    "the $name entry answers before any name, metadata field or byte",
    async (entry) => {
      const f = fixture();
      f.state.fileAccessRows = [deniedFile()];
      await expectRefused(await get(f.app, entry.path), entry.status, [
        "plan.md",
        "approved plan",
        F1,
      ]);
      expect(guardParams(f)).toEqual([
        ORG,
        "member",
        BOT,
        entry.file,
        null,
        entry.query,
        entry.file !== null,
      ]);
    },
  );

  it("answers a listing as 404 when the Bot itself is unavailable", async () => {
    const f = fixture();
    f.state.fileAccessRows = [deniedFile({ bot: false })];
    await expectRefused(await get(f.app, "/files"), 404, ["plan.md"]);
  });

  it("never reads file rows outside the guard statement", async () => {
    const f = fixture();
    f.state.fileAccessRows = [deniedFile()];
    await get(f.app, `/files/${F1}`);
    expect(f.calls.some((call) => call.sql.includes("public_bot_files WHERE bot"))).toBe(false);
    expect(f.calls.filter((call) => call.sql.includes("/* t52:file-access */"))).toHaveLength(1);
  });
});

describe("a revocation stops the same account's existing requests", () => {
  it.each([
    { name: "direct read", path: `/files/${F1}` },
    { name: "legacy link", path: `/files/${F1}?legacy=1` },
  ])("$name re-checks the grant on every request", async ({ path }) => {
    const f = fixture();
    f.state.fileAccessRows = [allowedFile({ file: F1, name: "plan.md" })];
    const before = await get(f.app, path);
    expect(before.status).toBe(200);
    expect(await before.text()).toBe("approved plan");
    const bound = guardParams(f);

    f.state.fileAccessRows = [deniedFile()];
    const after = await get(f.app, path);
    expect(guardParams(f)).toEqual(bound);
    await expectRefused(after, 403, ["plan.md", "approved plan", F1]);
  });

  it("stops a listing that was allowed a moment before", async () => {
    const f = fixture();
    f.state.fileAccessRows = [allowedFile({ file: F1, name: "plan.md" })];
    expect(await json<{ files: BotFileSummary[] }>(await get(f.app, "/files"))).toMatchObject({
      files: [{ name: "plan.md" }],
    });
    f.state.fileAccessRows = [deniedFile()];
    await expectRefused(await get(f.app, "/files"), 403, ["plan.md"]);
  });
});

describe("a granted member keeps list, search and read", () => {
  it("lists the guard's files for the bound caller and Bot", async () => {
    const f = fixture();
    f.state.fileAccessRows = [
      allowedFile({ file: F1, name: "plan.md" }),
      allowedFile({ file: F2, name: "shared.txt", contents: Buffer.from("shared content") }),
    ];
    const response = await get(f.app, "/files");
    expect(response.status).toBe(200);
    const body = await json<{ files: BotFileSummary[] }>(response);
    // Both rows share created_at, so the guard's id tie-break is the whole order here.
    expect(body.files.map((file) => file.name)).toEqual(["plan.md", "shared.txt"]);
    expect(body.files[0]).toMatchObject({ id: F1, bytes: 13 });
    expect(guardParams(f)).toEqual([ORG, "member", BOT, null, null, null, false]);
  });

  it("keeps the guard's cross-millisecond order", async () => {
    const f = fixture();
    f.state.fileAccessRows = [
      allowedFile({
        file: F2,
        name: "newer.txt",
        created_at: new Date("2026-02-01T00:00:00.000Z"),
      }),
      allowedFile({ file: F1, name: "older.md", created_at: new Date("2026-01-01T00:00:00.000Z") }),
    ];
    const body = await json<{ files: BotFileSummary[] }>(await get(f.app, "/files"));
    expect(body.files.map((file) => file.name)).toEqual(["newer.txt", "older.md"]);
    expect(body.files.map((file) => file.createdAt)).toEqual([
      "2026-02-01T00:00:00.000Z",
      "2026-01-01T00:00:00.000Z",
    ]);
  });

  it("keeps the guard's same-millisecond order instead of re-sorting by the truncated Date", async () => {
    const f = fixture();
    // Both timestamps collapse to .123Z once parsed into a JS Date, so only the database's
    // microseconds (and the guard's row order) tell .123789 (newer, larger id) from .123456.
    f.state.fileAccessRows = [
      allowedFile({ file: F2, name: "newer.txt", created_at: "2026-03-01T00:00:00.123789Z" }),
      allowedFile({ file: F1, name: "older.md", created_at: "2026-03-01T00:00:00.123456Z" }),
    ];
    const body = await json<{ files: BotFileSummary[] }>(await get(f.app, "/files"));
    expect(body.files.map((file) => file.createdAt)).toEqual([
      "2026-03-01T00:00:00.123Z",
      "2026-03-01T00:00:00.123Z",
    ]);
    expect(body.files.map((file) => file.id)).toEqual([F2, F1]);
  });

  it("searches with the bounded term and never asks for bytes", async () => {
    const f = fixture();
    f.state.fileAccessRows = [allowedFile({ file: F1, name: "plan.md" })];
    const response = await get(f.app, "/files?q=plan");
    expect(response.status).toBe(200);
    expect((await json<{ files: BotFileSummary[] }>(response)).files.map((f) => f.name)).toEqual([
      "plan.md",
    ]);
    expect(guardParams(f)).toEqual([ORG, "member", BOT, null, null, "plan", false]);
  });

  it("serves the configuration and shared-space reads through the same guard", async () => {
    const f = fixture();
    f.state.fileAccessRows = [allowedFile({ file: F1, name: "plan.md" })];
    for (const view of ["config", "shared"]) {
      const response = await get(f.app, `/files?view=${view}`);
      expect(response.status).toBe(200);
      expect((await json<{ files: BotFileSummary[] }>(response)).files.map((f) => f.name)).toEqual([
        "plan.md",
      ]);
    }
  });

  it("reads the bytes and attachment name only for an allowed row", async () => {
    const f = fixture();
    f.state.fileAccessRows = [allowedFile({ file: F1, name: "plan.md" })];
    const response = await get(f.app, `/files/${F1}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/markdown");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-disposition")).toContain("plan.md");
    expect(await response.text()).toBe("approved plan");
    expect(guardParams(f)).toEqual([ORG, "member", BOT, F1, null, null, true]);
  });

  it("rejects an over-long search term before the guard runs", async () => {
    const f = fixture();
    expect((await get(f.app, `/files?q=${"a".repeat(121)}`)).status).toBe(400);
    expect(f.calls.some((call) => call.sql.includes("/* t52:file-access */"))).toBe(false);
  });

  it("answers a malformed file id with 404 before the guard runs", async () => {
    const f = fixture();
    await expectRefused(await get(f.app, "/files/not-a-uuid"), 404, []);
    expect(f.calls.some((call) => call.sql.includes("/* t52:file-access */"))).toBe(false);
  });
});

it("binds service topic history, pagination and replay to the admitted DM", async () => {
  const f = fixture();
  const id = "abcdef01-2345";
  const url = "?threadId=" + id;
  const res = await get(f.app, url);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ threadId: id, topics: [{ id }] });
  await get(f.app, url + "&before=12");
  const reads = f.calls.filter((call) =>
    call.sql.startsWith("SELECT seq::text AS id, prompt AS text"),
  );
  expect(reads.map((r) => r.params)).toEqual([
    ["conversation-1", null, null, null, id],
    ["conversation-1", "12", null, null, id],
  ]);
  expect(reads[0]?.sql).toContain("left(t.nonce::text,13)");
  expect(f.calls.find((call) => call.sql.startsWith("SELECT DISTINCT ON (topic)"))?.sql).toContain(
    "workbench_hidden",
  );
  for (let i = 0; i < 2; i++) {
    const sent = await f.app.request(base + url, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ nonce: F1, text: "测试" }),
    });
    expect(sent.status).toBe(202);
  }
  expect(
    f.calls
      .filter((c) => c.sql.startsWith("INSERT INTO torchling_governance.bot_dm_turn"))
      .map((c) => c.params[1]),
  ).toEqual(Array(2).fill(id + "-8111-8111-111111111111"));
  expect((await get(f.app, "?threadId=other")).status).toBe(400);
  expect((await get(fixture({ canSend: false }).app, url)).status).toBe(403);
});

describe("a file denial does not revoke the conversation", () => {
  it("keeps the history and a fresh send usable while the file list is denied", async () => {
    const f = fixture();
    f.state.fileAccessRows = [deniedFile()];
    await expectRefused(await get(f.app, "/files"), 403, ["plan.md", "approved plan", F1]);

    // The same session still reads its history and sends a retained draft.
    const history = await get(f.app, "");
    expect(history.status).toBe(200);
    expect((await json<{ turns: unknown[] }>(history)).turns).toHaveLength(1);
    expect((await send(f.app, "retained draft")).status).toBe(202);
  });

  it("answers a file denial differently from a conversation denial", async () => {
    const files = fixture();
    files.state.fileAccessRows = [deniedFile()];
    const fileDenial = await get(files.app, "/files");
    expect(fileDenial.status).toBe(403);
    expect(await json<Record<string, unknown>>(fileDenial)).toEqual({
      error: "无权访问该 Bot 的文件",
    });

    const conversation = fixture({ canSend: false });
    const conversationDenial = await get(conversation.app, "");
    expect(conversationDenial.status).toBe(403);
    expect(await json<Record<string, unknown>>(conversationDenial)).toEqual({
      error: "无法访问此私聊",
    });
  });
});

async function expectPublished(f: Fixture, bytes: string, name: string) {
  const put = vi.fn(async (_key: string, _body: Buffer) => {});
  const pool = {} as Pool;
  const uninstall = acl.install({
    org: ORG,
    origin,
    pool,
    sessionFor: async () => null,
    store: { backend: "local_managed", put, read: vi.fn(), remove: vi.fn(), objects: vi.fn() },
  });
  const who = {
    org: ORG,
    userId: actor.userId,
    memberId: "member-id",
    sessionId: "session-a",
    botId: BOT,
    actorType: "human" as const,
  };
  const identify = vi.spyOn(acl, "identify").mockResolvedValue(who);
  const register = vi.spyOn(engine, "registerAsset").mockImplementation(async () => {
    return {
      docId: F1,
      revisionId: F3,
      etag: "test",
      revisionNo: 1,
      createdAt: new Date().toISOString(),
    };
  });
  try {
    const response = await upload(f.app, bytes, name);
    expect(response.status).toBe(201);
    const { id } = await json<{ id: string }>(response);
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    expect(identify).toHaveBeenCalledWith(expect.anything(), actor.userId, who.sessionId, BOT);
    expect(register).toHaveBeenCalledTimes(1);
    const publication = register.mock.calls[0]?.[3];
    const key = `ns/${ORG}/torchling-knowledge/${id}/rev/${publication?.id}/${sha256}`;
    expect(put).toHaveBeenCalledExactlyOnceWith(key, Buffer.from(bytes));
    expect(put).toHaveBeenCalledBefore(register);
    expect(register).toHaveBeenCalledWith(
      pool,
      who,
      {
        id,
        name,
        namespace: "torchling-knowledge",
        ownerKind: "bot_knowledge",
        ownerId: BOT,
        sourceKind: "public_bot_file",
        legacyRef: id,
      },
      expect.objectContaining({
        key,
        backend: "local_managed",
        size: Buffer.byteLength(bytes),
        sha256,
      }),
      expect.any(Function),
    );
    expect(
      f.calls.some((c) => c.sql.includes("INSERT INTO torchling_governance.public_bot_files")),
    ).toBe(false);
  } finally {
    register.mockRestore();
    identify.mockRestore();
    uninstall();
  }
}
describe("publishing and takedown keep the existing editor permission", () => {
  it("publishes and removes for an editor without consulting a file grant", async () => {
    const f = fixture({ admin: true });
    await expectPublished(f, "new bytes", "todo.txt");
    expect(f.calls.some((call) => call.sql.includes("/* t52:file-access */"))).toBe(false);

    const removed = await takedown(f.app, F1);
    expect(removed.status).toBe(200);
    expect(await json<{ ok: boolean }>(removed)).toEqual({ ok: true });
    expect(f.state.deletes).toEqual([[BOT, F1]]);
  });

  it("lets an editor publish a first file even when the file list is denied", async () => {
    const f = fixture({ admin: true });
    f.state.fileAccessRows = [deniedFile()];
    await expectRefused(await get(f.app, "/files"), 403, []);
    await expectPublished(f, "first bytes", "first.txt");
  });

  it("refuses both writes for a member without the editor permission", async () => {
    const f = fixture();
    expect((await upload(f.app, "new bytes")).status).toBe(403);
    expect((await takedown(f.app, F1)).status).toBe(403);
    expect(
      f.calls.some((c) => c.sql.includes("INSERT INTO torchling_governance.public_bot_files")),
    ).toBe(false);
    expect(f.state.deletes).toHaveLength(0);
  });

  it("still lets an editor takedown a file that is not in its readable grant", async () => {
    const f = fixture({ admin: true });
    f.state.fileAccessRows = [deniedFile()];
    expect((await takedown(f.app, F1)).status).toBe(200);
  });
});
