import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import type { ContentKeyRing, Pool, PrismaClient } from "@rakazo/db";
import { currentDbContext } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../../router.js";
import { mountAiOrganizations } from "../organization/ai-organizations.js";
import { mountTorchlingOrg } from "../torchling-org/index.js";
import { mountTorchlingGroups } from "./index.js";
import { decide, invite } from "./invites.js";
import { leave, manage, share, unshare } from "./members.js";
import { messages, send } from "./messages.js";
import type { Bot, Context, Group, Participant, Tx } from "./model.js";
import { detail, options } from "./reads.js";

const org = "org-a",
  spaceId = "space-a",
  userId = "first",
  key = "membership-a";
const me = { id: userId, name: "First" },
  space = { id: spaceId, name: "Team" };
const actor: Actor = { userId, spaceId, email: "first@example.test", isDeploymentOwner: false };
const g: Group = {
  group_id: `tlg_${randomUUID()}`,
  thread_id: `tlt_${randomUUID()}`,
  name: "Example",
  next_seq: 31,
  management_frozen: false,
};
const owner: Participant = {
  participant_id: randomUUID(),
  subject_id: userId,
  member_key: key,
  role: "owner",
  kind: "human",
};
const target = { id: "second", name: "Second", member_key: "membership-b", space_name: space.name };
const peer: Participant = {
  participant_id: randomUUID(),
  subject_id: target.id,
  member_key: target.member_key,
  role: "member",
  kind: "human",
};
const pending = {
  invite_id: randomUUID(),
  group_id: g.group_id,
  inviter_period: peer.participant_id,
  inviter_id: target.id,
  inviter_name: target.name,
  target_id: userId,
  target_key: key,
  target_name: me.name,
  expires_at: new Date("2030-01-01T00:00:00.000Z"),
  state: "pending",
  kind: "human",
};
const bot: Bot = {
  id: "bot",
  name: "Assistant",
  bot_kind: "private",
  own_private: false,
  share_id: randomUUID(),
  can_invite: true,
  participant_id: null,
};
const input = { requestId: randomUUID(), body: "Internal", mentions: [] };
const origin = "https://example.test",
  root = "/api/torchling/groups",
  path = `${root}/${g.group_id}`;
const identity = { org, userId, spaceId, key, me, space };

type Answer = unknown[] | number;
type Respond = (sql: string, values: unknown[]) => Answer | Promise<Answer>;
function unexpected(sql: string): never {
  throw new Error(`Unexpected SQL ${sql}`);
}
function fixture(respond: Respond) {
  const query = vi.fn(async (sql: string, values: unknown[] = []) => {
    const result = await respond(sql.replace(/\s+/g, " ").trim(), values);
    return typeof result === "number"
      ? { rows: [], rowCount: result }
      : { rows: result, rowCount: result.length };
  });
  const release = vi.fn();
  const ctx: Context = { ...identity, tx: { query } as unknown as Tx, ring: undefined };
  return { ctx, query, release };
}

function http(
  respond: Respond,
  loggedIn = true,
  who = actor,
  kind: "shared" | "project" | "ai-organization" = "shared",
  sessionId?: string,
) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
  const { query, release } = fixture((sql, values) => {
    if (/^(BEGIN|SET LOCAL|COMMIT|ROLLBACK)/.test(sql)) return 0;
    if (sql === "SELECT set_config('app.org_id',$1,true)") {
      expect(values).toEqual([org]);
      return 1;
    }
    if (sql.includes("current_setting('app.user_id'")) {
      expect(values).toEqual([org, who.spaceId, who.userId]);
      expect(sql).toContain("v.kind IN ('shared','project') AS can_create");
      expect(sql).toContain("v.kind='ai-organization' AS ai_org");
      return [
        {
          id: who.userId,
          name: who.userId,
          member_key: who.userId === userId ? key : target.member_key,
          space_name: space.name,
          can_create: who.spaceId !== "private" && kind !== "ai-organization",
          ai_org: kind === "ai-organization",
          project_space: kind === "project",
        },
      ];
    }
    return respond(sql, values);
  });
  const connect = vi.fn(async () => {
    expect(currentDbContext()).toEqual({
      kind: "tenant",
      spaceId: who.spaceId,
      userId: who.userId,
    });
    return { query, release };
  });
  const eventUse = vi.fn();
  const events = new Proxy({} as RouterDeps["events"], {
    get: (_, k) => {
      eventUse(k);
      throw new Error("Native event touched");
    },
  });
  const app = new Hono();
  app.onError((err, c) => c.json({ error: err.message }, 500));
  mountTorchlingGroups(
    app,
    { connect } as unknown as Pool,
    origin,
    {} as PrismaClient,
    async () => (loggedIn ? { actor: who, sessionId } : null),
    events,
  );
  const post = (url: string, data: unknown, headers: Record<string, string> = {}) =>
    app.request(url, {
      method: "POST",
      headers: { origin, "content-type": "application/json", ...headers },
      body: JSON.stringify(data),
    });
  return { app, post, query, connect, release, eventUse };
}

describe("group HTTP isolation", () => {
  it("rejects lifecycle commands without explicit confirmation or a live period", async () => {
    const { post, connect } = http(unexpected);
    const cmd = {
      action: "transfer",
      requestId: randomUUID(),
      expectedVersion: 1,
      period: owner.participant_id,
      target: peer.participant_id,
    };
    expect((await post(path + "/lifecycle", cmd)).status).toBe(400);
    expect(
      (await post(path + "/lifecycle", { ...cmd, confirmed: true, period: "fake" })).status,
    ).toBe(400);
    expect(connect).not.toHaveBeenCalled();
  });
  it("pins the creation target to the authenticated space", async () => {
    const { post } = http(unexpected);
    expect(
      (await post(root, { requestId: randomUUID(), name: "test", createSpaceId: "another" }))
        .status,
    ).toBe(403);
  });
  it("does not use the personal directory for candidate discovery or creation", async () => {
    const { app, post } = http(unexpected, true, { ...actor, spaceId: "private" });
    expect((await app.request(root + "/candidates")).status).toBe(403);
    expect(
      (await post(root, { requestId: randomUUID(), name: "test", createSpaceId: "private" }))
        .status,
    ).toBe(403);
  });
  it("refuses writes after dissolution", async () => {
    const { post } = http((sql) =>
      sql.startsWith("WITH locked") ? [{ ...g, dissolved_at: new Date() }] : unexpected(sql),
    );
    expect((await post(path + "/messages", input)).status).toBe(403);
  });
  it("rejects unauthenticated requests before opening a transaction", async () => {
    const { app, connect } = http(unexpected, false);
    expect((await app.request(path)).status).toBe(401);
    expect(connect).not.toHaveBeenCalled();
  });
  it("rejects foreign space, Bot credentials, origin and forged authors before checkout", async () => {
    const { post, connect } = http(unexpected);
    const url = `${path}/messages`;
    expect((await post(url, input, { "x-rakazo-space-id": "space-b" })).status).toBe(403);
    expect((await post(url, input, { "x-bot-token": "fake" })).status).toBe(403);
    expect((await post(url, input, { origin: "https://foreign.test" })).status).toBe(403);
    expect((await post(url, { ...input, authorId: "other", org: "fake" })).status).toBe(400);
    expect(connect).not.toHaveBeenCalled();
  });
  it("rejects native identifiers, repeated page parameters and duplicate mentions", async () => {
    const { app, post, connect } = http(unexpected);
    expect((await app.request(`${path}/messages/native`)).status).toBe(400);
    expect((await app.request(`${path}/messages?limit=1&limit=2`)).status).toBe(400);
    for (const param of ["-1", "1.5", "3&afterSeq=4", "2147483648"]) {
      expect((await app.request(`${path}/messages?afterSeq=${param}`)).status).toBe(400);
    }
    const mention = { participantId: peer.participant_id, intent: "consult" };
    expect(
      (await post(`${path}/messages`, { ...input, mentions: [mention, mention] })).status,
    ).toBe(400);
    expect(connect).not.toHaveBeenCalled();
  });
  it.each([
    [undefined, false, "main"],
    ["sid", false, "main"],
    ["sid", true, "sub"],
    ["sid", true, null],
  ] as const)(
    "limits private group choices for session %s, installed %s, binding %s",
    async (sessionId, installed, binding) => {
      const { app } = http(
        (sql, v) => {
          if (sql.includes("FROM torchling_governance.group_people")) return [];
          if (
            sql.includes(
              "to_regprocedure('torchling_governance.external_bot_directory(text,text)')",
            )
          ) {
            expect(sessionId).toBe("sid");
            return installed ? 1 : 0;
          }
          if (!sql.includes("FROM torchling_discussion.candidates")) return unexpected(sql);
          if (installed) {
            expect(sql).toContain(
              "SELECT bot_id FROM torchling_governance.external_bot_directory($1, $4) WHERE owner_id = $3 LIMIT 1",
            );
            expect(sql).not.toContain("main_bot");
            expect(v).toEqual([org, spaceId, userId, "sid"]);
          } else {
            expect(sql).toContain(
              "SELECT main_bot FROM torchling_governance.personal_workspaces WHERE org=$1 AND uid=$3",
            );
            expect(sql).not.toContain("external_bot_directory");
            expect(v).toEqual([org, spaceId, userId]);
          }
          return [
            { id: "sub", botKind: "private", is_main: binding === "sub" },
            { id: "seat", botKind: "ai-organization", is_main: false },
            { id: "main", botKind: "private", is_main: binding === "main" },
            { id: "approved", botKind: "public", is_main: false },
          ];
        },
        true,
        actor,
        "shared",
        sessionId,
      );
      const result = await app.request(root + "/candidates");
      expect(result.status).toBe(200);
      const data = await result.json();
      expect(data.mainBotId).toBe(binding ?? undefined);
      expect(data.bots).toMatchObject(
        binding ? [{ id: binding }, { id: "approved" }] : [{ id: "approved" }],
      );
    },
  );

  it("puts the active project assistant first, keeps shared choices, and admits only group_bots on creation", async () => {
    const project = { ...bot, bot_kind: "project", share_id: null, can_invite: false };
    const respond: Respond = (sql, v) => {
      if (sql.includes("FROM torchling_governance.group_people")) return [target];
      if (sql.startsWith("SELECT DISTINCT p.bot")) {
        expect(v).toEqual([org, spaceId, userId]);
        expect(sql).toContain("bot_principal_active($1,b.id)");
        expect(sql).toContain("s.id=$2");
        expect(sql).toContain("bot_access_workspace($1,$3,b.id,s.id)=s.id");
        return [{ id: bot.id, name: bot.name, botKind: "project" }];
      }
      if (sql.startsWith("SELECT id,name,kind")) return [{ id: "post", botKind: "public" }];
      if (sql.startsWith("INSERT INTO torchling_governance.group_conversations")) return 1;
      if (sql.startsWith("SELECT participant_id")) return [owner];
      if (sql.startsWith("WITH locked")) return [g];
      if (sql.startsWith("SELECT * FROM torchling_governance.group_bots")) return [project];
      if (sql.startsWith("SELECT count")) return [{ total: 0 }];
      if (sql.startsWith("INSERT INTO torchling_governance.group_invites")) {
        expect(v[9]).toBe(true);
        return [
          { ...pending, kind: "bot", target_id: bot.id, target_name: bot.name, state: "accepted" },
        ];
      }
      if (
        sql.startsWith("INSERT INTO torchling_governance.group_participants") ||
        sql.startsWith("UPDATE torchling_governance.group_conversations")
      )
        return 1;
      return unexpected(sql);
    };
    const { app, post } = http(respond, true, actor, "project");
    expect(await (await app.request(root + "/candidates")).json()).toMatchObject({
      spaceKind: "project",
      bots: [{ id: bot.id, botKind: "project" }, { id: "post" }],
    });
    const create = (targetId: string) =>
      post(root, { name: g.name, requestId: randomUUID(), invitees: [{ kind: "bot", targetId }] });
    expect((await create(bot.id)).status).toBe(200);
    expect((await create("foreign")).status).toBe(403);
    expect(await (await http(respond).app.request(root + "/candidates")).json()).toMatchObject({
      spaceKind: "shared",
      bots: [{ id: "post" }],
    });
  });
  it("creates a managed conversation without inserting an owner via application DML", async () => {
    const { post, eventUse, query } = http((sql, v) => {
      if (sql.startsWith("INSERT INTO torchling_governance.group_conversations")) {
        expect(v.slice(0, 2)).toEqual([org, spaceId]);
        expect(v[5]).toBe(userId);
        return 1;
      }
      if (sql.startsWith("SELECT participant_id")) {
        expect(v.slice(1)).toEqual([userId, key]);
        return [owner];
      }
      return unexpected(sql);
    });
    const result = await post(root, { requestId: randomUUID(), name: g.name });
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({
      groupId: expect.stringMatching(/^tlg_/),
      threadId: expect.stringMatching(/^tlt_/),
      replayed: false,
    });
    expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
    expect(eventUse).not.toHaveBeenCalled();
  });
  it("binds the group lock to the verified company and space and rolls back when missing", async () => {
    const { app, query, release } = http((sql, v) => {
      expect(sql).toContain("org=$1 AND space_id=$2 AND group_id=$3 FOR SHARE");
      expect(v).toEqual([org, spaceId, g.group_id, userId]);
      return [];
    });
    expect((await app.request(path)).status).toBe(404);
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(release).toHaveBeenCalledOnce();
  });
  it("rolls back creation if the owner bootstrap trigger did not run", async () => {
    const { post, query } = http((sql) => {
      if (sql.startsWith("INSERT INTO torchling_governance.group_conversations")) return 1;
      if (sql.startsWith("SELECT participant_id")) return [];
      return unexpected(sql);
    });
    expect((await post(root, { requestId: randomUUID(), name: g.name })).status).toBe(404);
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });
  it("discloses no name, cursor or message id to an unrelated space member", async () => {
    const { app } = http((sql) => {
      if (sql.includes("FOR SHARE")) return [g];
      if (sql.includes("group_readable_messages")) return [];
      return unexpected(sql);
    });
    const result = await app.request(path);
    expect(result.status).toBe(404);
    expect(await result.json()).toEqual({ code: "NOT_FOUND", error: "群或内容不可用" });
  });
  it("rejects a message from another group even if the requester can see that group", async () => {
    const foreign = `tlm_${randomUUID()}`;
    const { app } = http((sql, v) => {
      if (sql.includes("FOR SHARE")) return [g];
      expect(sql).toContain("WHERE m.group_id=$1");
      expect(sql).toContain("m.message_id=$3");
      expect(v).toEqual([g.group_id, null, foreign, 2, org, spaceId, userId, key, false, null]);
      return [];
    });
    expect((await app.request(`${path}/messages/${foreign}`)).status).toBe(404);
  });
  it("never projects current roster, activity or unread state to a former member", async () => {
    const { ctx } = fixture((sql) => {
      if (sql.startsWith("SELECT c.group_id"))
        return [{ ...g, role: null, unread: 7, pinned: true, read_seq: 50, preview: "secret" }];
      return unexpected(sql);
    });
    const result = await detail(ctx, g);
    expect(result.group).toEqual({
      groupId: g.group_id,
      threadId: g.thread_id,
      name: g.name,
      active: false,
      role: null,
      unread: 0,
      cursor: null,
    });
    expect(result.pending).toEqual([]);
    expect(result.members).toEqual([]);
    expect(Object.values(result.permissions).every((v) => !v)).toBe(true);
  });
});

describe("serialization and stored messages", () => {
  it("commits an explicit Bot consultation without native delivery, task creation or notifications", async () => {
    const participantId = randomUUID();
    const { post, eventUse, query } = http((sql, v) => {
      if (sql.includes("FOR UPDATE")) return [g];
      if (sql.startsWith("SELECT participant_id")) return [owner];
      if (sql.startsWith("SELECT digest") || sql.startsWith("SELECT u.id")) return [];
      if (sql.startsWith("SELECT * FROM torchling_governance.group_bots"))
        return [{ ...bot, participant_id: participantId }];
      if (sql.includes("next_seq=next_seq+1")) return [{ seq: g.next_seq }];
      if (sql.startsWith("INSERT INTO torchling_governance.group_messages ")) {
        expect(v.slice(4, 8)).toEqual([31, owner.participant_id, userId, input.requestId]);
        return 1;
      }
      if (sql.startsWith("INSERT INTO torchling_discussion.replies ")) {
        expect(v.slice(4)).toEqual(["0", userId, [participantId]]);
        return [{ pid: participantId }];
      }
      if (sql.startsWith("INSERT INTO torchling_governance.group_mentions ")) {
        expect(v.slice(4)).toEqual([[participantId], ["consult"]]);
        return 1;
      }
      return unexpected(sql);
    });
    const response = await post(`${path}/messages`, {
      ...input,
      mentions: [{ participantId, intent: "consult" }],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      threadId: g.thread_id,
      messageId: expect.stringMatching(/^tlm_/),
      seq: 31,
      replayed: false,
    });
    expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
    expect(eventUse).not.toHaveBeenCalled();
  });
  it("sets the leave cutoff after the latest committed send and grants no right to the next slot", async () => {
    const { post } = http(
      (sql, v) => {
        if (sql.includes("FOR UPDATE")) return [{ ...g, next_seq: 32 }];
        if (sql.startsWith("SELECT participant_id")) return [peer];
        if (sql.includes("SET left_at=")) {
          expect(v).toEqual([g.group_id, peer.participant_id, target.id, "leave", 31]);
          return 1;
        }
        if (sql.startsWith("UPDATE")) return 1;
        return unexpected(sql);
      },
      true,
      { ...actor, userId: target.id },
    );
    expect((await post(`${path}/leave`, {})).status).toBe(200);
  });
  it("never advances the cursor using a sequence outside the current visible period", async () => {
    const { post } = http((sql, v) => {
      if (sql.includes("FOR UPDATE")) return [g];
      if (sql.startsWith("SELECT participant_id")) return [owner];
      if (sql.includes("group_readable_messages")) {
        expect(sql).toContain("m.seq>=p.visible_from");
        expect(v).toEqual([g.group_id, 21, owner.participant_id]);
        return [];
      }
      return unexpected(sql);
    });
    expect((await post(`${path}/cursor`, { readSeq: 21 })).status).toBe(404);
  });
  it("commits a removal before a waiting sender rechecks membership", async () => {
    const removalLocked = deferred(),
      senderWaiting = deferred(),
      commit = deferred();
    let removed = false;
    const remove = http(async (sql, v) => {
      if (sql.includes("FOR UPDATE")) {
        removalLocked.resolve();
        return [g];
      }
      if (sql.startsWith("SELECT participant_id")) return v[1] === userId ? [owner] : [peer];
      if (sql.includes("SET left_at=")) {
        expect(v).toEqual([g.group_id, peer.participant_id, userId, "remove", 30]);
        await senderWaiting.promise;
        return 1;
      }
      if (sql.startsWith("UPDATE")) return 1;
      return unexpected(sql);
    });
    const sender = http(
      async (sql, v) => {
        if (sql.includes("FOR UPDATE")) {
          expect(v[2]).toBe(g.group_id);
          senderWaiting.resolve();
          await commit.promise;
          return [g];
        }
        if (sql.startsWith("SELECT participant_id")) return removed ? [] : [peer];
        return unexpected(sql);
      },
      true,
      { ...actor, userId: target.id },
    );
    const removing = remove.post(`${path}/members/${peer.participant_id}/remove`, {});
    await removalLocked.promise;
    const sending = sender.post(`${path}/messages`, input);
    expect((await removing).status).toBe(200);
    removed = true;
    commit.resolve();
    expect((await sending).status).toBe(404);
    expect(sender.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(sender.eventUse).not.toHaveBeenCalled();
    expect(remove.eventUse).not.toHaveBeenCalled();
  });
  it("returns a conflict for a lock timeout and releases the client", async () => {
    const { post, query, release } = http(() => {
      throw Object.assign(new Error("locked"), { code: "55P03" });
    });
    expect((await post(`${path}/leave`, {})).status).toBe(409);
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(release).toHaveBeenCalledWith(false);
  });
  it("stores one sealed body, replays only identical requests and authenticates the thread", async () => {
    const fakeKey = { id: "key-a", spaceId, version: 1, key: new Uint8Array(32).fill(7) };
    let written: unknown[] = [];
    const { ctx } = fixture((sql, v) => {
      if (sql.startsWith("SELECT participant_id")) return [owner];
      if (sql.startsWith("SELECT digest"))
        return written.length
          ? [
              {
                message_id: written[3],
                seq: written[4],
                author_period: written[5],
                digest: written[8],
              },
            ]
          : [];
      if (sql.includes("SET next_seq=")) return [{ seq: g.next_seq }];
      if (sql.startsWith("INSERT INTO torchling_governance.group_messages ")) {
        expect(written).toHaveLength(0);
        written = v;
        return 1;
      }
      if (sql.startsWith("SELECT m.message_id"))
        return [
          {
            message_id: written[3],
            seq: written[4],
            author_id: written[6],
            body: written[9],
            kind: "human",
            display_name: me.name,
            created_at: new Date(0),
          },
        ];
      if (sql.includes("FROM torchling_governance.group_mentions")) return [];
      return unexpected(sql);
    });
    ctx.ring = {
      encryptWrites: true,
      current: async () => fakeKey,
      byId: async () => fakeKey,
    } as unknown as ContentKeyRing;
    const first = await send(ctx, g, input);
    expect(written[9]).toMatch(/^rkz1:/);
    expect(written).not.toContain(input.body);
    expect(await send(ctx, g, input)).toEqual({ ...first, replayed: true });
    await expect(send(ctx, g, { ...input, body: "changed" })).rejects.toMatchObject({
      status: 409,
    });
    expect(await messages(ctx, g, { limit: 1 }, first.messageId)).toMatchObject({
      body: input.body,
      mine: true,
      seq: 31,
    });
    await expect(
      messages(ctx, { ...g, thread_id: "different" }, { limit: 1 }, first.messageId),
    ).rejects.toThrow();
  });
  it("rejects mentions referring to a previous period before allocating a sequence", async () => {
    const { ctx } = fixture((sql) => {
      if (sql.startsWith("SELECT participant_id")) return [owner];
      if (sql.startsWith("SELECT")) return [];
      return unexpected(sql);
    });
    await expect(
      send(ctx, g, {
        ...input,
        mentions: [{ participantId: peer.participant_id, intent: "consult" }],
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("passive project expiry at the group HTTP boundary", () => {
  const validPeriod =
    "project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE";
  it("removes an expired summary, detail and both invitation directions before projection", async () => {
    let locked = false;
    const { app } = http((sql, v) => {
      if (sql.includes("ORDER BY c.group_id FOR SHARE OF c")) {
        expect(v).toEqual([org, spaceId, userId, key]);
        locked = true;
        return [g];
      }
      if (sql.includes("FOR SHARE")) return [g];
      if (sql.startsWith("SELECT c.group_id")) {
        expect(locked).toBe(true);
        expect(v[4]).toEqual([g.group_id]);
        expect(sql).toContain("c.group_id=ANY($5::text[])");
        expect(sql).toContain(validPeriod);
        expect(sql).toContain(
          "OR EXISTS ( SELECT 1 FROM torchling_governance.group_readable_messages",
        );
        return [];
      }
      if (sql.startsWith("WITH people")) {
        expect(v.slice(3)).toEqual([[g.group_id], true]);
        expect(sql).toContain("i.group_id=ANY($4::text[])");
        expect(sql).toContain(
          "group_invite_valid(i.group_id,i.inviter_period,i.target_id,i.created_at)",
        );
        expect(sql).toContain("group_management_open(c.org,c.space_id,c.group_id)");
        return [];
      }
      return unexpected(sql);
    });
    expect(await (await app.request(root)).json()).toMatchObject({ items: [], invitations: [] });
    const detailResponse = await app.request(path);
    expect(detailResponse.status).toBe(404);
    expect(await detailResponse.text()).not.toContain(g.name);
  });
  it.each([
    ["member", false, true, 403],
    ["member", true, true, 403],
    ["admin", false, true, 200],
    ["admin", true, true, 403],
    ["owner", false, true, 200],
    ["owner", false, false, 404],
    ["admin", false, false, 404],
  ] as const)(
    "enforces role %s before checking visibility (frozen=%s, readable=%s, status=%i)",
    async (role, frozen, readable, status) => {
      const { post, query } = http((sql) => {
        if (sql.includes("FOR UPDATE")) return [{ ...g, management_frozen: frozen }];
        if (sql.startsWith("SELECT participant_id")) return [{ ...owner, role }];
        if (sql.startsWith("SELECT 1 FROM torchling_governance.group_readable_messages"))
          return readable ? 1 : 0;
        if (sql.startsWith("UPDATE")) return 1;
        return unexpected(sql);
      });
      expect((await post(`${path}/messages/tlm_${randomUUID()}/revoke`, {})).status).toBe(status);
      expect(
        query.mock.calls.some(([sql]) =>
          sql.includes("FROM torchling_governance.group_readable_messages"),
        ),
      ).toBe(status !== 403);
      expect(
        query.mock.calls.some(([sql]) =>
          sql.startsWith("UPDATE torchling_governance.group_messages"),
        ),
      ).toBe(status === 200);
    },
  );
  it("only reads visible messages beyond the client cursor and checks membership on empty deltas", async () => {
    const { app } = http((sql, values) => {
      if (sql.includes("FOR SHARE")) return [g];
      if (sql.startsWith("SELECT m.message_id")) {
        expect(sql).toContain("group_readable_messages");
        expect(sql).toContain("m.seq>$10");
        expect(values[9]).toBe(12);
        return [];
      }
      if (sql.startsWith("SELECT 1 FROM torchling_governance.group_participants p")) {
        expect(sql).toContain(validPeriod);
        return 1;
      }
      return unexpected(sql);
    });
    expect(await (await app.request(`${path}/messages?afterSeq=12`)).json()).toEqual({
      items: [],
      nextBeforeSeq: null,
    });
  });
  it("denies both a historical deep link and an empty page for a passively expired participant", async () => {
    const { app } = http((sql) => {
      if (sql.includes("FOR SHARE")) return [g];
      if (sql.startsWith("SELECT m.message_id")) {
        expect(sql).toContain("group_readable_messages");
        return [];
      }
      if (sql.startsWith("SELECT 1 FROM torchling_governance.group_participants p")) {
        expect(sql).toContain(validPeriod);
        return [];
      }
      return unexpected(sql);
    });
    expect((await app.request(`${path}/messages/tlm_${randomUUID()}`)).status).toBe(404);
    expect((await app.request(`${path}/messages`)).status).toBe(404);
  });
  it("filters an expired owner from a surviving member's roster and disables management", async () => {
    const { app } = http((sql) => {
      if (sql.includes("FOR SHARE")) return [{ ...g, management_frozen: true }];
      if (sql.startsWith("SELECT c.group_id")) return [{ ...g, role: "member", unread: 0 }];
      if (sql.startsWith("SELECT u.id,u.name,p.participant_id")) {
        expect(sql).toContain(validPeriod);
        return [{ ...me, participant_id: owner.participant_id, role: "member" }];
      }
      if (sql.includes("group_bots")) return [];
      return unexpected(sql);
    });
    const response = await app.request(path);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      members: [{ id: userId, role: "member" }],
      permissions: { canSend: true, canInviteHuman: false, canManage: false, canSetRole: false },
    });
  });
  it.each([
    ["messages", input],
    ["cursor", { pinned: true }],
    ["invites", { kind: "human", targetId: target.id }],
    ["invites", { kind: "bot", targetId: bot.id }],
    ["shares", { botId: bot.id }],
    [`members/${peer.participant_id}/role`, { role: "admin" }],
    [`members/${peer.participant_id}/remove`, {}],
    [`members/${peer.participant_id}/revoke`, {}],
    [`messages/tlm_${randomUUID()}/revoke`, {}],
    ["leave", {}],
  ] as const)("denies expired %s writes before any mutation", async (action, body) => {
    const { post, query } = http((sql) => {
      if (sql.includes("FOR UPDATE")) {
        expect(sql.indexOf("FOR UPDATE")).toBeLessThan(sql.indexOf("group_management_open"));
        return [g];
      }
      if (sql.startsWith("SELECT participant_id")) {
        expect(sql).toContain(
          "project_group_period_valid(org,space_id,subject_id,joined_at) IS TRUE",
        );
        return [];
      }
      return unexpected(sql);
    });
    const response = await post(`${path}/${action}`, body);
    expect(response.status).toBe(404);
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(query.mock.calls.some(([sql]) => /^(INSERT|UPDATE)/.test(sql))).toBe(false);
  });
  it("rolls back an allocated sequence when the deadline passes after author validation", async () => {
    const { post, query } = http((sql) => {
      if (sql.includes("FOR UPDATE")) return [g];
      if (sql.startsWith("SELECT participant_id")) return [owner];
      if (sql.startsWith("SELECT digest")) return [];
      if (sql.includes("next_seq=next_seq+1")) return [{ seq: g.next_seq }];
      if (sql.startsWith("INSERT INTO torchling_governance.group_messages")) {
        throw Object.assign(new Error("Invalid message authority"), { code: "42501" });
      }
      return unexpected(sql);
    });
    const response = await post(`${path}/messages`, input);
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("authority");
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });
  it("rechecks invitation authority after the group lock and before returning its name", async () => {
    const { post } = http((sql) => {
      if (sql.startsWith("SELECT group_id FROM")) return [{ group_id: g.group_id }];
      if (sql.includes("group_conversations")) return [g];
      if (sql.startsWith("SELECT * FROM torchling_governance.group_invites")) {
        expect(sql).toContain("group_invite_valid(group_id,inviter_period,target_id,created_at)");
        return [];
      }
      return unexpected(sql);
    });
    const response = await post(`${root}/invites/${pending.invite_id}/accept`, {});
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain(g.name);
  });
});

describe("owner loss and membership replacement", () => {
  const frozen = { ...g, management_frozen: true };
  const staleAdmin = { ...owner, role: "admin" };
  it.each(["human", "bot"] as const)(
    "denies a %s invitation even to a cached admin",
    async (kind) => {
      const { ctx } = fixture((sql) =>
        sql.startsWith("SELECT participant_id") ? [staleAdmin] : unexpected(sql),
      );
      await expect(invite(ctx, frozen, { kind, targetId: target.id })).rejects.toMatchObject({
        status: 403,
      });
    },
  );
  it.each(["pending", "accepted"] as const)(
    "checks the locked generation before %s invitation admission",
    async (state) => {
      const { ctx } = fixture((sql) => {
        if (sql.startsWith("SELECT group_id FROM")) return [{ group_id: g.group_id }];
        if (sql.includes("group_conversations") && sql.includes("FOR UPDATE")) {
          expect(sql).toContain(
            "NOT torchling_governance.group_management_open(org,space_id,group_id) AS management_frozen",
          );
          return [frozen];
        }
        if (sql.startsWith("SELECT * FROM torchling_governance.group_invites"))
          return [{ ...pending, state }];
        return unexpected(sql);
      });
      await expect(decide(ctx, pending.invite_id, "accept")).rejects.toMatchObject({ status: 403 });
    },
  );
  it("refuses an old target key even if a person with the same user id returns", async () => {
    const { ctx } = fixture((sql) => {
      if (sql.startsWith("SELECT group_id FROM")) return [{ group_id: g.group_id }];
      if (sql.includes("group_conversations")) return [g];
      if (sql.startsWith("SELECT * FROM torchling_governance.group_invites"))
        return [{ ...pending, target_key: "old-key" }];
      return unexpected(sql);
    });
    await expect(decide(ctx, pending.invite_id, "accept")).rejects.toMatchObject({ status: 404 });
  });
  it("offers a rebuilt member only against the current membership key", async () => {
    const { ctx } = fixture((sql) => {
      if (sql.startsWith("SELECT participant_id")) return [owner];
      if (sql.startsWith("SELECT u.id,u.name FROM")) {
        expect(sql).toContain("p.member_key=u.member_key");
        expect(sql).toContain("i.target_key=u.member_key");
        return [target];
      }
      if (sql.includes("group_bots")) return [];
      if (sql.startsWith("SELECT count")) return [{ total: 0 }];
      return unexpected(sql);
    });
    expect((await options(ctx, g)).humans).toEqual([{ id: target.id, name: target.name }]);
  });
  it("blocks role changes, removal and new sharing while letting a member revoke a share and leave", async () => {
    const { ctx } = fixture((sql) => {
      if (sql.startsWith("SELECT participant_id")) return [staleAdmin];
      if (sql.startsWith("UPDATE")) return 1;
      return unexpected(sql);
    });
    for (const action of ["admin", "member", "remove", "revoke"] as const) {
      await expect(manage(ctx, frozen, peer.participant_id, action)).rejects.toMatchObject({
        status: 403,
      });
    }
    await expect(share(ctx, frozen, bot.id)).rejects.toMatchObject({ status: 403 });
    await expect(unshare(ctx, frozen, bot.share_id!)).resolves.toEqual({ ok: true });
    await expect(leave(ctx, frozen)).resolves.toEqual({ ok: true });
  });
  it("exposes no management, invitations, or new sharing choices during freeze", async () => {
    const { ctx } = fixture((sql) => {
      if (sql.startsWith("SELECT c.group_id")) return [{ ...frozen, role: "admin", unread: 0 }];
      if (sql.startsWith("SELECT participant_id")) return [staleAdmin];
      if (sql.startsWith("SELECT u.id,u.name,p.participant_id")) return [];
      if (sql.includes("group_bots")) return [{ ...bot, own_private: true }];
      return unexpected(sql);
    });
    expect(await detail(ctx, frozen)).toMatchObject({
      pending: [],
      permissions: { canManage: false, canInviteHuman: false, canSetRole: false, canSend: true },
    });
    expect(await options(ctx, frozen)).toEqual({
      humans: [],
      bots: [],
      ownPrivateBots: [],
      shares: [{ groupId: g.group_id, botId: bot.id, shareId: bot.share_id }],
    });
  });
});

describe("human admissions", () => {
  it("does not give a group administrator the right to promote other participants", async () => {
    const { ctx } = fixture((sql, v) => {
      if (sql.startsWith("SELECT participant_id"))
        return v[1] === userId ? [{ ...owner, role: "admin" }] : [peer];
      return unexpected(sql);
    });
    await expect(manage(ctx, g, peer.participant_id, "admin")).rejects.toMatchObject({
      status: 403,
    });
  });
  it.each(["owner", "admin"] as const)(
    "lets a current %s issue a pending invitation",
    async (role) => {
      const { ctx } = fixture((sql, v) => {
        if (sql.startsWith("SELECT participant_id")) return [{ ...owner, role }];
        if (sql.includes("group_people")) return [target];
        if (sql.startsWith("UPDATE")) return 0;
        if (sql.startsWith("INSERT INTO torchling_governance.group_invites")) {
          expect(v.slice(3, 5)).toEqual([owner.participant_id, userId]);
          expect(v.slice(6, 8)).toEqual([target.id, target.member_key]);
          return [
            { ...pending, target_id: target.id, target_name: target.name, inviter_id: userId },
          ];
        }
        return unexpected(sql);
      });
      const result = await invite(ctx, g, { kind: "human", targetId: target.id });
      expect(result.state).toBe("pending");
      expect(result.target.id).toBe(target.id);
    },
  );
  it("does not let ordinary members invite a person or enumerate human candidates", async () => {
    const { ctx } = fixture((sql) => {
      if (sql.startsWith("SELECT participant_id")) return [{ ...owner, role: "member" }];
      if (sql.includes("group_bots")) return [];
      if (sql.startsWith("SELECT count")) return [{ total: 0 }];
      return unexpected(sql);
    });
    await expect(invite(ctx, g, { kind: "human", targetId: target.id })).rejects.toMatchObject({
      status: 403,
    });
    expect((await options(ctx, g)).humans).toEqual([]);
  });
  it("sends an exact period to the guarded demotion function without writing role directly", async () => {
    const { ctx } = fixture((sql, v) => {
      if (sql.startsWith("SELECT participant_id"))
        return v[1] === userId ? [owner] : [{ ...peer, role: "admin" }];
      if (sql.includes("group_people")) return [target];
      if (sql.includes("group_set_admin")) {
        expect(v).toEqual([org, spaceId, g.group_id, peer.participant_id, false]);
        return [{ changed: true }];
      }
      return unexpected(sql);
    });
    await manage(ctx, g, peer.participant_id, "member");
  });
  function decision(row: typeof pending, role: "admin" | "member", valid = true) {
    return fixture((sql, v) => {
      if (sql.startsWith("SELECT group_id FROM")) return [{ group_id: g.group_id }];
      if (sql.includes("group_conversations") && sql.includes("FOR UPDATE")) return [g];
      if (sql.startsWith("SELECT * FROM torchling_governance.group_invites")) return [row];
      if (sql.includes("group_people")) return [target];
      if (sql.startsWith("SELECT participant_id")) {
        expect(v).toEqual([g.group_id, peer.participant_id, target.id, target.member_key]);
        return [{ ...peer, role }];
      }
      if (sql.startsWith("UPDATE torchling_governance.group_invites")) {
        expect(sql).toContain("state='pending' AND expires_at>clock_timestamp()");
        return valid ? [{ ...row, state: v[2] }] : [];
      }
      if (sql.startsWith("INSERT INTO torchling_governance.group_participants")) {
        expect(v.slice(3)).toEqual([userId, key, me.name, row.invite_id, 31]);
        return 1;
      }
      if (sql.startsWith("UPDATE torchling_governance.group_conversations")) return 1;
      if (sql.startsWith("SELECT 1 FROM torchling_governance.group_participants"))
        return valid ? [{}] : [];
      return unexpected(sql);
    });
  }
  it("opens a new participant period at the next sequence only after acceptance", async () => {
    const { ctx } = decision(pending, "admin");
    expect((await decide(ctx, pending.invite_id, "accept")).state).toBe("accepted");
  });
  it("refuses an invitation whose inviter has lost the role", async () => {
    const { ctx } = decision(pending, "member");
    await expect(decide(ctx, pending.invite_id, "accept")).rejects.toMatchObject({ status: 403 });
  });
  it("cannot reuse an invitation after a membership has been replaced", async () => {
    const { ctx } = decision({ ...pending, target_key: "old" }, "admin");
    await expect(decide(ctx, pending.invite_id, "accept")).rejects.toMatchObject({ status: 404 });
  });
  it("cannot accept a Bot entry through the human decision route", async () => {
    const { ctx } = decision({ ...pending, kind: "bot" }, "admin");
    await expect(decide(ctx, pending.invite_id, "accept")).rejects.toMatchObject({ status: 404 });
  });
  it("does not open a period when an invitation expires while waiting", async () => {
    const { ctx } = decision(pending, "admin", false);
    await expect(decide(ctx, pending.invite_id, "accept")).rejects.toMatchObject({ status: 409 });
  });
  it("does not recreate an accepted period on replay or after departure", async () => {
    const row = { ...pending, state: "accepted" };
    const { ctx, query } = decision(row, "admin");
    expect((await decide(ctx, row.invite_id, "accept")).state).toBe("accepted");
    expect(query.mock.calls.some(([sql]) => sql.startsWith("INSERT"))).toBe(false);
    await expect(
      decide(decision(row, "admin", false).ctx, row.invite_id, "accept"),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("Bot participation", () => {
  function admission(choice: Bot, admitted = true) {
    return fixture((sql, v) => {
      if (sql.startsWith("SELECT participant_id")) return [{ ...owner, role: "member" }];
      if (sql.startsWith("SELECT * FROM torchling_governance.group_bots")) return [choice];
      if (sql.startsWith("SELECT count")) return [{ total: 0 }];
      if (sql.startsWith("INSERT INTO torchling_governance.group_invites")) {
        expect(sql).toContain("b.share_id IS NOT DISTINCT FROM $9::uuid");
        expect(sql).toContain("b.participant_id IS NULL");
        expect(sql).toContain("b.can_invite OR ($10::boolean");
        expect(sql).toContain(
          "AND torchling_governance.group_management_open($1,$2,$3) AND b.share_id IS NULL",
        );
        expect(v.slice(6, 9)).toEqual([bot.id, choice.bot_kind, choice.share_id]);
        return admitted
          ? [
              {
                ...pending,
                kind: "bot",
                target_id: bot.id,
                target_name: bot.name,
                state: "accepted",
              },
            ]
          : [];
      }
      if (sql.startsWith("INSERT INTO torchling_governance.group_participants")) {
        expect(v.slice(5, 7)).toEqual([choice.bot_kind, choice.share_id]);
        return 1;
      }
      if (sql.startsWith("UPDATE torchling_governance.group_conversations")) return 1;
      return unexpected(sql);
    });
  }
  const request = { kind: "bot", targetId: bot.id } as const;
  it("lists and admits the unshared local project assistant only while group management is open", async () => {
    const { ctx, query } = admission({
      ...bot,
      bot_kind: "project",
      can_invite: false,
      share_id: null,
    });
    ctx.projectSpace = true;
    expect((await options(ctx, g)).bots).toEqual([
      { id: bot.id, name: bot.name, botKind: "project" },
    ]);
    await expect(invite(ctx, g, request)).resolves.toMatchObject({ state: "accepted" });
    expect(
      query.mock.calls.find(([sql]) =>
        sql.startsWith("INSERT INTO torchling_governance.group_invites"),
      )?.[1]?.[9],
    ).toBe(true);
    const frozen = { ...g, management_frozen: true };
    expect((await options(ctx, frozen)).bots).toEqual([]);
    await expect(invite(ctx, frozen, request)).rejects.toMatchObject({ status: 403 });
    const shared = admission({ ...bot, bot_kind: "project", can_invite: false }).ctx;
    shared.projectSpace = true;
    await expect(invite(shared, g, request)).rejects.toMatchObject({ status: 403 });
  });
  it("refuses a private Bot without the owner's share", async () => {
    const { ctx } = admission({ ...bot, share_id: null });
    await expect(invite(ctx, g, request)).rejects.toMatchObject({ status: 403 });
  });
  it("refuses a project Bot when conversation access lacks an invitation grant", async () => {
    const { ctx } = admission({ ...bot, bot_kind: "project", can_invite: false, share_id: null });
    await expect(invite(ctx, g, request)).rejects.toMatchObject({ status: 403 });
  });
  it("does not admit a Bot if the share changes before insertion", async () => {
    const { ctx, query } = admission(bot, false);
    await expect(invite(ctx, g, request)).rejects.toMatchObject({ status: 409 });
    expect(
      query.mock.calls.some(([sql]) =>
        sql.startsWith("INSERT INTO torchling_governance.group_participants"),
      ),
    ).toBe(false);
  });
  it.each(["private", "public", "project"] as const)(
    "records a valid %s Bot admission without native side effects",
    async (kind) => {
      const { ctx } = admission({
        ...bot,
        bot_kind: kind,
        share_id: kind === "private" ? bot.share_id : null,
      });
      expect(await invite(ctx, g, request)).toMatchObject({ kind: "bot", state: "accepted" });
    },
  );
  it("allows the original owner to close the shared Bot period even after leaving", async () => {
    const { ctx, query } = fixture((sql, v) => {
      if (sql.includes("group_bot_shares"))
        expect(v).toEqual([g.group_id, bot.share_id, userId, key]);
      if (sql.includes("group_participants"))
        expect(v).toEqual([g.group_id, bot.share_id, userId, 30]);
      return 1;
    });
    await unshare(ctx, g, bot.share_id!);
    expect(query.mock.calls.map(([sql]) => sql)).toContainEqual(
      expect.stringContaining("end_kind='share_revoked'"),
    );
  });
});

describe("private AI organization history", () => {
  const archive = (respond: Respond) => http(respond, true, actor, "ai-organization");
  const messageId = `tlm_${randomUUID()}`;
  const invitation = { kind: "human", targetId: target.id };

  it("refuses creation and candidate discovery without consulting the directory", async () => {
    const { app, post } = archive(unexpected);
    expect((await post(root, { name: g.name, requestId: randomUUID() })).status).toBe(403);
    expect((await app.request(`${root}/candidates`)).status).toBe(403);
  });
  it("lists only history without provisioning groups or offering invitations on repeated reads", async () => {
    const empty = { ...g, group_id: `tlg_${randomUUID()}`, next_seq: 0 };
    const { app } = archive((sql, values) => {
      if (sql.startsWith("SELECT c.group_id FROM")) return [empty, g];
      if (sql.startsWith("SELECT c.group_id,c.thread_id")) {
        expect(values[4]).toEqual([empty.group_id, g.group_id]);
        expect(sql).toContain("AND c.next_seq > 0");
        return [{ ...g, role: "owner" }];
      }
      return unexpected(sql);
    });
    const read = async () => (await app.request(root)).json();
    const page = await read();
    expect(page).toMatchObject({ items: [{ groupId: g.group_id }], invitations: [] });
    expect(await read()).toEqual(page);
  });
  it.each(["", "/messages", `/messages/${messageId}`, "/options"])(
    "hides an empty group at its direct link %s",
    async (suffix) => {
      const { app } = archive((sql) =>
        sql.startsWith("WITH locked") ? [{ ...g, next_seq: 0 }] : unexpected(sql),
      );
      const response = await app.request(path + suffix);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "NOT_FOUND" });
    },
  );
  it.each(["owner", "member"])("returns a read-only roster for a current %s", async (role) => {
    const { app } = archive((sql) => {
      if (sql.startsWith("WITH locked")) return [{ ...g, space_manager: true }];
      if (sql.startsWith("SELECT c.group_id")) return [{ ...g, role }];
      if (sql.startsWith("SELECT u.id,u.name"))
        return [{ ...me, role, participant_id: owner.participant_id }];
      if (sql.includes("group_bots")) return [];
      if (sql.startsWith("SELECT participant_id")) return [{ ...owner, role }];
      return unexpected(sql);
    });
    const res = await app.request(path);
    expect(res.status).toBe(200);
    const result = await res.json();
    expect(result).toMatchObject({
      group: { groupId: g.group_id, active: true },
      members: [{ id: userId, role }],
      pending: [],
      permissions: {
        canSend: false,
        canManage: false,
        canInviteHuman: false,
        canPause: false,
        canSetRole: false,
        canLeave: false,
      },
    });
    expect(Object.values(result.permissions).every((v) => v === false)).toBe(true);
    expect(await (await app.request(`${path}/options`)).json()).toEqual({
      humans: [],
      bots: [],
      ownPrivateBots: [],
      shares: [],
    });
  });

  it("keeps message history and file metadata without revoke or reply retry actions", async () => {
    const { app } = archive((sql) => {
      if (sql.startsWith("WITH locked")) return [g];
      if (sql.startsWith("SELECT m.message_id"))
        return [
          {
            message_id: messageId,
            seq: 0,
            body: "\\record.txt",
            created_at: new Date(0),
            author_id: userId,
            display_name: me.name,
            kind: "human",
            file_mime: "text/plain",
            file_size: 42,
            can_revoke: true,
            replies: [
              {
                id: bot.id,
                state: "failed",
                pauseVersion: "0",
                participant: peer.participant_id,
                generation: "1.000000",
              },
            ],
          },
        ];
      if (sql.includes("group_mentions")) return [];
      return unexpected(sql);
    });
    const page = await app.request(`${path}/messages`);
    expect(page.status).toBe(200);
    const { items } = await page.json();
    expect(items).toMatchObject([
      {
        messageId,
        body: "record.txt",
        file: { mime: "text/plain", size: 42 },
        canRevoke: false,
        replies: [{ state: "failed" }],
      },
    ]);
    expect(items[0].replies[0]).not.toHaveProperty("retry");
    const direct = await app.request(`${path}/messages/${messageId}`);
    expect(await direct.json()).toEqual(items[0]);
  });

  it.each([
    [`${path}/messages`, input],
    [
      `${path}/messages/${messageId}/replies/${peer.participant_id}/regenerate`,
      { generation: "1.000000" },
    ],
    [`${path}/messages/${messageId}/revoke`, {}],
    [`${path}/pause`, { paused: true }],
    [
      `${path}/lifecycle`,
      {
        action: "dissolve",
        expectedVersion: 1,
        period: owner.participant_id,
        requestId: randomUUID(),
        confirmed: true,
        confirmation: g.name,
      },
    ],
    [`${path}/invite-batch`, { invitees: [invitation] }],
    [`${path}/invites`, invitation],
    [`${root}/invites/${pending.invite_id}/accept`, {}],
    [`${root}/invites/${pending.invite_id}/decline`, {}],
    [`${root}/invites/${pending.invite_id}/withdraw`, {}],
    [`${path}/shares`, { botId: bot.id }],
    [`${path}/shares/${bot.share_id}/revoke`, {}],
    [`${path}/members/${peer.participant_id}/role`, { role: "admin" }],
    [`${path}/members/${peer.participant_id}/remove`, {}],
    [`${path}/members/${peer.participant_id}/revoke`, {}],
    [`${path}/leave`, {}],
  ] as const)("denies POST %s before locking or mutating the group", async (url, data) => {
    const { post, query } = archive(unexpected);
    const res = await post(url, data);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "FORBIDDEN" });
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });

  it("denies binary uploads before publishing or sending a file", async () => {
    const { app, query } = archive(unexpected);
    const res = await app.request(`${path}/files`, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/octet-stream",
        "x-file-name": "file.txt",
        "x-request-id": randomUUID(),
      },
      body: "attachment",
    });
    expect(res.status).toBe(403);
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });
  it("blocks direct sends from other modules", async () => {
    const { ctx } = fixture(unexpected);
    await expect(send({ ...ctx, aiOrganization: true }, g, input)).rejects.toMatchObject({
      status: 403,
    });
  });
  it("still lets a current member mark visible history as read", async () => {
    const { post } = archive((sql, values) => {
      if (sql.startsWith("WITH locked")) return [g];
      if (sql.startsWith("SELECT participant_id")) return [owner];
      if (sql.includes("group_readable_messages")) return 1;
      if (sql.startsWith("UPDATE torchling_governance.group_participants")) {
        expect(values).toEqual([g.group_id, owner.participant_id, 0, null, null]);
        return [{ readSeq: 0, pinned: false, muted: false }];
      }
      return unexpected(sql);
    });
    const res = await post(`${path}/cursor`, { readSeq: 0 });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ readSeq: 0 });
  });
});

describe("collaboration inbox", () => {
  const path = `${root}/inbox`;
  const first = { id: "org-one", teamId: randomUUID(), name: "一组", kind: "ai-organization" };
  const shared = { id: "shared", name: "共享", kind: "shared" };
  const project = { id: spaceId, name: "项目", kind: "project" };
  function setup(who = actor, conflict?: string) {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
    const app = new Hono();
    const visible = who.userId === userId ? [project, first, shared] : [project];
    const directory = vi.fn(async (sql: string, values: string[]) => {
      expect(currentDbContext()).toEqual({ kind: "tenant", spaceId, userId: who.userId });
      expect(values).toEqual([org, who.userId]);
      expect(sql).toContain("visible_workspaces($1,$2)");
      expect(sql).toContain("WHERE kind IN ('shared','project') ORDER BY id");
      return { rows: visible.filter((ws) => ws.kind !== "ai-organization") };
    });
    const connect = vi.fn(async () => {
      const current = currentDbContext();
      if (current?.kind !== "tenant" || current.userId !== who.userId) throw Error("wrong tenant");
      const ws = visible.find((w) => w.id === current.spaceId)!;
      expect(ws.kind).not.toBe("ai-organization");
      const group = { ...g, group_id: `${ws.id}-group`, name: ws.name, next_seq: 0 };
      let bound = false;
      const { query, release } = fixture((sql, v) => {
        if (/^(BEGIN|SET LOCAL|COMMIT|ROLLBACK)/.test(sql)) return 0;
        if (sql.includes("set_config('app.org_id'")) {
          expect(v).toEqual([org]);
          bound = true;
          return 1;
        }
        expect(bound).toBe(true);
        if (sql.includes("AS ai_org")) {
          expect(v).toEqual([org, ws.id, who.userId]);
          return [
            {
              id: who.userId,
              name: "普通成员",
              space_name: ws.name,
              member_key: key,
              can_create: true,
              ai_org: false,
            },
          ];
        }
        if (sql.startsWith("SELECT c.group_id FROM")) {
          if (ws.id === conflict) throw Object.assign(Error("lock"), { code: "55P03" });
          return [group];
        }
        if (sql.startsWith("SELECT c.group_id,c.thread_id")) {
          expect(sql).not.toContain("c.next_seq > 0");
          return who.userId === userId ? [{ ...group, role: "owner", pinned: ws === shared }] : [];
        }
        if (sql.startsWith("WITH people"))
          return ws === project
            ? [{ ...pending, target_id: who.userId, group_name: "项目邀请" }]
            : [];
        if (sql.includes("extract(epoch"))
          return [{ id: group.group_id, stamp: ws === project ? 2 : 1 }];
        return unexpected(sql);
      });
      return { query, release };
    });
    const pool = { connect, query: directory } as unknown as Pool;
    const session = async () => ({ actor: who, sessionId: "session" });
    mountTorchlingGroups(
      app,
      pool,
      origin,
      {} as PrismaClient,
      session,
      {} as RouterDeps["events"],
    );
    return { app, pool, session, directory, connect };
  }

  it.each(["create", "rebuild_evolution", "applyV2"])(
    "does not create a group after %s commits",
    async (action) => {
      const { app, pool, session, connect } = setup();
      const committed = vi.fn();
      const lookup = vi.fn(async () => [{ spaceId: first.id }]);
      const studio = action === "applyV2";
      const result = studio
        ? { id: first.teamId, space: first.id }
        : action === "create"
          ? { id: first.teamId }
          : { teamId: first.teamId, spaceId: first.id };
      const db = {
        $transaction: async () => {
          committed();
          return result;
        },
        $queryRaw: lookup,
      } as unknown as PrismaClient;
      mountAiOrganizations(app, db, origin, session, pool);
      mountTorchlingOrg(app, pool, origin, db, session);
      const command = { action, requestId: randomUUID() };
      const members = ["a", "b", "c", "d"].map((name) => ({ name, template: "BOT-002" }));
      const input = studio
        ? {
            ...command,
            confirm: true,
            previewDigest: "a".repeat(64),
            ref: {
              kind: "platform",
              family: "ai-org-templates",
              id: "T",
              revision: 1,
              edition: "TL-PUBLIC-2",
              digest: "b".repeat(64),
            },
            target: {
              type: "team",
              name: first.name,
              members: members.map((m) => ({
                key: m.name.toUpperCase(),
                name: m.name,
                mode: "日常均衡",
              })),
            },
          }
        : action === "create"
          ? { ...command, kind: "custom", name: first.name, charter: "交付", members }
          : command;
      const url = "/api/v1/torchling/" + (studio ? "org/studio" : "ai-organizations");
      const response = await app.request(url, {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          cookie: "session=test",
          "x-rakazo-space-id": spaceId,
        },
        body: JSON.stringify(input),
      });
      expect(response.status).toBe(200);
      if (studio) expect(await response.json()).toMatchObject({ activationPending: true });
      expect(committed).toHaveBeenCalledOnce();
      expect(lookup).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
    },
  );

  it("includes empty shared and project groups in pinned order without reading private teams", async () => {
    const { app, connect } = setup();
    const response = await app.request(path);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      me: { id: userId },
      items: [
        { spaceId: shared.id, spaceName: shared.name, active: true },
        { spaceId, spaceName: project.name, active: true },
      ],
      invitations: [{ spaceId, spaceName: project.name, groupName: "项目邀请" }],
    });
    expect(connect).toHaveBeenCalledTimes(2);
  });
  it("continues after one workspace's lock conflict", async () => {
    const { app } = setup(actor, project.id);
    expect(await (await app.request(path)).json()).toMatchObject({
      items: [{ spaceId: shared.id }],
      invitations: [],
    });
  });
  it("never checks out another member's team or accepts a forged scope or bot credential", async () => {
    const { app, connect, directory } = setup({ ...actor, userId: target.id });
    for (const header of ["x-rakazo-space-id", "x-api-key", "x-bot-token"])
      expect((await app.request(path, { headers: { [header]: first.id } })).status).toBe(403);
    expect(directory).not.toHaveBeenCalled();
    const response = await app.request(path);
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.items).toEqual([]);
    expect(JSON.stringify(data)).not.toContain(first.name);
    expect(connect).toHaveBeenCalledTimes(1);
    expect((await http(unexpected, false).app.request(path)).status).toBe(401);
  });
});
