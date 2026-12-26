import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { mountCompanyPrivateChat } from "../../routes/company-private-chat.js";

vi.mock("@rakazo/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rakazo/db")>()),
  companyWorkspaceOrg: () => "org",
  projectChatAccessSql: "/* project-member */",
}));
vi.mock("../../routes/company-chat-model-consent.js", () => ({
  companyChatConsent: () => {
    throw Error("No model access in the route fixture");
  },
}));

const origin = "https://unit.example.test";
const base = "/api/v1/torchling/company-bots/unit-bot/private-chat";
const note = { nonce: randomUUID(), text: "fixture prompt" };
const conversation = randomUUID();
const actor: Actor = {
  userId: "member",
  spaceId: "space",
  email: "member@example.test",
  isDeploymentOwner: false,
};

// The fixture supplies SQL result rows to the real HTTP handlers. It never decides
// whether history, a send, or the independent reviewer endpoints should succeed.
function fixture() {
  const state = {
    live: true,
    archived: false,
    reason: null as null | "suspended" | "retired" | "revoked",
    project: false,
    removed: false,
    recipients: ["member"] as string[] | null,
    applicant: false,
    admin: false,
    reviewer: false,
    existing: true,
    visible: true,
    atLock: undefined as (() => void) | undefined,
  };
  const calls: string[] = [];
  const audit: unknown[][] = [];
  const stored = new Map<string, string>([[note.nonce, note.text]]);
  const rows = (...data: unknown[]) => ({ rows: data, rowCount: data.length });
  const audience = () => ({
    representative: true,
    reason: state.reason,
    // This snapshot authorizes the original audience. The next lookup may return
    // no visible turns, which the presence and archived-history cases exercise.
    history_reason:
      state.recipients === null || state.recipients.includes(actor.userId) ? state.reason : null,
    can_send:
      state.recipients === null || state.recipients.includes(actor.userId) || state.applicant,
    applicant: state.applicant,
  });
  async function query(statement: string, args: unknown[] = []) {
    const sql = statement.trim().replace(/\s+/g, " ");
    calls.push(sql);
    // A project conversation does not grant access to the separate spec resource.
    if (sql.includes("torchling_governance.spec_control(")) {
      expect(args[3]).toBe("permission");
      return rows({ value: null });
    }
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return rows();
    if (sql.includes("/* project-member */")) {
      expect(args.slice(0, 4)).toEqual(["org", "unit-bot", "member", "space"]);
      if (sql.includes("FOR SHARE OF b,m,u,s,sm")) {
        expect(args[4]).toBe("session");
        return state.project
          ? rows({
              space: "space",
              project: true,
              instructions: "secret",
              description: "简介",
              color: "blue",
              avatarSet: "organic",
            })
          : rows();
      }
      return state.project && !state.removed
        ? rows({ can_send: true, representative: false })
        : rows();
    }
    if (sql.startsWith("SELECT set_config('app.org_id'")) return rows();
    if (sql.includes("'project-dm-read'")) {
      expect(args.slice(0, 4)).toEqual(["org", "space", "member", "unit-bot"]);
      return rows();
    }
    if (sql.includes("JOIN public.session")) {
      expect(args.slice(0, 4)).toEqual(["org", "unit-bot", "member", "session"]);
      const access = {
        space: "space",
        archived: state.archived,
        reviewer: state.reviewer,
        admin: state.admin,
        can_edit: state.admin || state.applicant,
        description: "fixture guide",
        ...audience(),
      };
      // The writer which held the Bot lock committed while this statement waited.
      state.atLock?.();
      return state.live ? rows(access) : rows();
    }
    if (sql.includes("torchling_governance.representative_posts")) {
      expect(args.slice(0, 3)).toEqual(["org", "unit-bot", "member"]);
      expect(sql).toContain("torchling_governance.public_chat_state");
      return rows(audience());
    }
    if (sql.startsWith("SELECT d.id,u.name")) {
      expect(args).toEqual(["org", "unit-bot"]);
      return rows({ id: conversation, name: "fixture contact" });
    }
    if (sql.startsWith("SELECT 1 FROM torchling_governance.bot_dm ")) {
      return args[0] === conversation && args[1] === "org" && args[2] === "unit-bot"
        ? rows({})
        : rows();
    }
    if (sql.startsWith("INSERT INTO torchling_governance.bot_dm_review_log")) {
      audit.push(args);
      return rows({});
    }
    if (sql.startsWith("SELECT seq::text AS id, prompt AS text")) {
      expect(args[0]).toBe(conversation);
      if (!state.visible) return rows();
      return rows({
        id: args[1] ? "1" : "2",
        text: note.text,
        answer: "fixture answer",
        state: "done",
      });
    }
    if (sql.startsWith("SELECT id FROM torchling_governance.bot_dm ")) {
      expect(args).toEqual(["org", "unit-bot", "member"]);
      return state.existing ? rows({ id: conversation }) : rows();
    }
    if (sql.startsWith("INSERT INTO torchling_governance.bot_dm(")) {
      expect(args).toEqual(["org", "unit-bot", "member"]);
      state.existing = true;
      return rows();
    }
    if (sql.startsWith("INSERT INTO torchling_governance.bot_dm_turn")) {
      const [id, nonce, text] = args;
      expect(id).toBe(conversation);
      if (!stored.has(String(nonce))) stored.set(String(nonce), String(text));
      return rows();
    }
    if (sql.startsWith("SELECT seq::text AS id,prompt")) {
      return rows({ id: "2", prompt: stored.get(String(args[1])) });
    }
    throw Error("Unhandled fixture statement");
  }
  const app = new Hono();
  const release = vi.fn();
  const pool = { connect: async () => ({ query, release }) } as unknown as Pool;
  mountCompanyPrivateChat(
    app,
    pool,
    origin,
    async () => ({ actor, sessionId: "session" }),
    {} as Parameters<typeof mountCompanyPrivateChat>[4],
  );
  const get = (path = "") =>
    app.request(
      base + path,
      state.project ? { headers: { "x-rakazo-space-id": actor.spaceId } } : undefined,
    );
  const post = (body: object, path = "") =>
    app.request(base + path, {
      method: "POST",
      headers: {
        origin,
        "Content-Type": "application/json",
        ...(state.project ? { "x-rakazo-space-id": actor.spaceId } : {}),
      },
      body: JSON.stringify(body),
    });
  return { get, post, state, calls, audit, stored, release };
}

describe("current audience on the member route", () => {
  it("limits archived service history to a retired post with visible turns and a current grant", async () => {
    const f = fixture();
    f.state.archived = true;
    expect((await f.get()).status).toBe(403);
    f.state.reason = "retired";
    expect(await (await f.get()).json()).toMatchObject({
      readOnlyReason: "retired",
      readOnly: true,
      canSend: false,
      canUpload: false,
    });
    f.state.recipients = [];
    expect((await f.get()).status).toBe(403);
    f.state.recipients = ["member"];
    f.state.visible = false;
    expect((await f.get()).status).toBe(403);
    f.state.existing = false;
    expect((await f.get()).status).toBe(403);
  });
  it("returns only the caller's visible history presence and rechecks the audience", async () => {
    const f = fixture();
    f.state.reason = "retired";
    const read = () => f.get("?view=presence");
    const expected = { uid: "member", bot: "unit-bot", readOnlyReason: "retired" };
    expect(await (await read()).json()).toEqual({ ...expected, hasHistory: true });
    f.state.visible = false;
    expect(await (await read()).json()).toEqual({ ...expected, hasHistory: false });
    f.state.existing = false;
    expect(await (await read()).json()).toEqual({ ...expected, hasHistory: false });
    f.state.recipients = [];
    expect((await read()).status).toBe(403);
  });
  it.each(["suspended", "retired", "revoked"] as const)(
    "keeps %s history read-only even for an open audience",
    async (reason) => {
      const f = fixture();
      f.state.reason = reason;
      f.state.recipients = null;
      expect(await (await f.get()).json()).toMatchObject({
        canSend: false,
        canUpload: false,
        readOnly: true,
        readOnlyReason: reason,
        turns: [expect.objectContaining({ answer: "fixture answer" })],
      });
      for (const path of ["", "/consent"]) {
        const res = await f.post(note, path);
        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({ error: "无法访问此私聊" });
      }
      f.state.recipients = [];
      expect((await f.get()).status).toBe(403);
      expect((await f.post(note)).status).toBe(403);
    },
  );
  it("restricts a project member to personal text and rechecks access before replay", async () => {
    const f = fixture();
    f.state.live = false;
    f.state.project = true;
    expect(await (await f.get()).json()).toMatchObject({
      canSend: true,
      reviewer: false,
      representative: false,
      project: true,
      guide: {
        description: "简介",
        color: "blue",
        avatarSet: "organic",
        responsibilities: "简介",
        collaboration: "",
        example: "",
        revision: 0,
        canManageReaders: false,
        canEdit: false,
      },
    });
    expect(await (await f.get()).text()).not.toContain("secret");
    expect((await f.post(note)).status).toBe(202);
    for (const suffix of ["/directory", "/specs", "/files"])
      expect((await f.get(suffix)).status).toBe(403);
    f.state.removed = true;
    expect((await f.get()).status).toBe(403);
    expect((await f.post(note)).status).toBe(403);
  });

  it.each(["", "?before=2"])(
    "refuses a former recipient before any conversation read: %s",
    async (path) => {
      const f = fixture();
      f.state.recipients = [];
      const response = await f.get(path);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "无法访问此私聊" });
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(f.calls.some((q) => q.includes("bot_dm"))).toBe(false);
      expect(f.calls.at(-1)).toBe("ROLLBACK");
      expect(f.release).toHaveBeenCalledOnce();
    },
  );
  it("does not let an administrator or a missing conversation bypass the audience", async () => {
    const f = fixture();
    f.state.recipients = ["someone-else"];
    f.state.admin = true;
    f.state.existing = false;
    expect((await f.get()).status).toBe(403);
    expect((await f.post(note)).status).toBe(403);
    expect(f.state.existing).toBe(false);
  });
  it("reevaluates eligibility after a concurrent configure transaction releases the Bot", async () => {
    const f = fixture();
    f.state.atLock = () => {
      f.state.recipients = [];
    };
    expect((await f.get()).status).toBe(403);
    expect(f.calls.some((q) => q.includes("bot_dm"))).toBe(false);
  });
  it("denies a fresh send and both forms of replay without consulting a stored nonce", async () => {
    const f = fixture();
    f.state.recipients = [];
    for (const body of [note, { ...note, text: "changed" }, { ...note, nonce: randomUUID() }]) {
      const response = await f.post(body);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "无法访问此私聊" });
    }
    expect(f.calls.some((q) => q.includes("bot_dm"))).toBe(false);
    expect(f.stored.size).toBe(1);
  });
  it("keeps a listed member's own history, pagination, first send and replay semantics", async () => {
    const f = fixture();
    expect(await (await f.get()).json()).toMatchObject({ canSend: true, turns: [{ id: "2" }] });
    expect(await (await f.get("?before=2")).json()).toMatchObject({ turns: [{ id: "1" }] });
    const message = { nonce: randomUUID(), text: "new message" };
    const created = await f.post(message);
    expect(created.status).toBe(202);
    expect(await (await f.post(message)).json()).toEqual(await created.json());
    expect((await f.post({ ...message, text: "different" })).status).toBe(409);
    expect(f.stored.size).toBe(2);
  });
  it("permits a first open in an unrestricted audience and an approved applicant outside a list", async () => {
    const f = fixture();
    f.state.existing = false;
    f.state.recipients = null;
    expect(await (await f.get()).json()).toMatchObject({ turns: [], canSend: true });
    f.state.recipients = [];
    f.state.applicant = true;
    expect(await (await f.get()).json()).toMatchObject({ canSend: true, guide: { canEdit: true } });
    expect((await f.post(note)).status).toBe(202);
  });
});

describe("audit is separate from participation", () => {
  const reason = "synthetic review";
  it("does not grant audit to an ordinary administrator even when in the audience", async () => {
    const f = fixture();
    f.state.admin = true;
    expect((await f.get("/directory")).status).toBe(403);
    expect((await f.post({ conversation, reason }, "/review")).status).toBe(403);
    expect(f.audit).toHaveLength(0);
  });
  it("requires the designated reader, a reason, and a conversation in this Bot before returning audited history", async () => {
    const f = fixture();
    f.state.reviewer = true;
    f.state.recipients = [];
    expect((await f.get("/directory")).status).toBe(200);
    expect((await f.post({ conversation, reason: " " }, "/review")).status).toBe(400);
    expect((await f.post({ conversation: randomUUID(), reason }, "/review")).status).toBe(403);
    expect(f.audit).toHaveLength(0);
    expect(
      await (await f.post({ conversation, reason, before: "2" }, "/review")).json(),
    ).toMatchObject({ turns: [{ id: "1" }] });
    expect(f.audit).toEqual([["member", conversation, reason]]);
    expect((await f.post(note)).status).toBe(403);
    const mine = await f.get();
    expect(mine.status).toBe(403);
    expect(await mine.json()).toEqual({ error: "无法访问此私聊", reviewer: true });
  });
  it("denies all three reads when the common live-account check fails", async () => {
    const f = fixture();
    f.state.reviewer = true;
    f.state.live = false;
    expect((await f.get()).status).toBe(403);
    expect((await f.get("/directory")).status).toBe(403);
    expect((await f.post({ conversation, reason }, "/review")).status).toBe(403);
    expect(f.audit).toHaveLength(0);
  });
});

it("closes an existing conversation after removal and permits the same history on regrant", async () => {
  const f = fixture();
  const allowed = await (await f.get()).json();
  f.state.recipients = ["other"];
  for (const path of ["", "?before=2", "/consent", "/specs", "/files"]) {
    expect((await f.get(path)).status).toBe(403);
  }
  for (const path of ["", "/consent", "/guide", "/specs"]) {
    expect((await f.post(note, path)).status).toBe(403);
  }
  expect(f.stored.size).toBe(1);
  f.state.recipients = ["member"];
  expect(await (await f.get()).json()).toEqual(allowed);
  expect((await f.post(note)).status).toBe(202);
  expect(f.stored.size).toBe(1);
});
it("keeps listed admin editing separate from review, and allows a listed reviewer to chat", async () => {
  const f = fixture();
  f.state.admin = true;
  expect(await (await f.get()).json()).toMatchObject({
    reviewer: false,
    canSend: true,
    guide: { canEdit: true },
  });
  expect((await f.post(note)).status).toBe(202);
  expect((await f.get("/directory")).status).toBe(403);
  f.state.admin = false;
  f.state.reviewer = true;
  expect(await (await f.get()).json()).toMatchObject({
    reviewer: true,
    canSend: true,
    guide: { canEdit: false },
  });
  expect((await f.get("/directory")).status).toBe(200);
  expect((await f.post(note)).status).toBe(202);
  expect(f.audit).toHaveLength(0);
});
it("checks the fresh projection after the Bot lock for each send, including a replay", async () => {
  for (const nonce of [note.nonce, randomUUID()]) {
    const f = fixture();
    f.state.atLock = () => {
      f.state.recipients = [];
    };
    expect((await f.post({ ...note, nonce })).status).toBe(403);
    const lock = f.calls.findIndex((sql) => sql.includes("FOR SHARE OF b,m,u,s,ss"));
    const projection = f.calls.findIndex((sql) => sql.includes("representative_posts"));
    expect(lock).toBeGreaterThan(0);
    expect(projection).toBeGreaterThan(lock);
    expect(f.calls.some((sql) => sql.includes("bot_dm"))).toBe(false);
  }
});

describe("public and project bot chat model lock", () => {
  it.each(["model", "modelOverride", "modelId", "modelConnection"] as const)(
    "rejects client-supplied %s with 403 on public and project bot private-chat sends",
    async (field) => {
      for (const isProject of [false, true]) {
        const f = fixture();
        if (isProject) {
          f.state.live = false;
          f.state.project = true;
        }
        const res = await f.post({
          ...note,
          nonce: randomUUID(),
          [field]: "gpt-4o-tampered",
        });
        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({
          error: expect.stringContaining("管理员统一配置"),
        });
        expect(
          f.calls.some((sql) => sql.startsWith("INSERT INTO torchling_governance.bot_dm_turn")),
        ).toBe(false);
      }
    },
  );

  it("writes NULL model_connection on public/project sends and never reads per-user chat_reply_choice", async () => {
    const f = fixture();
    const res = await f.post({ nonce: randomUUID(), text: "常规咨询" });
    expect(res.status).toBe(202);
    const insertSql = f.calls.find((sql) =>
      sql.startsWith("INSERT INTO torchling_governance.bot_dm_turn"),
    );
    expect(insertSql).toBeTruthy();
    expect(insertSql).toContain("NULL");
    expect(insertSql).not.toContain("chat_reply_choice");
  });
});
