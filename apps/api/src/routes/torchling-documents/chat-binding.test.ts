import { createHmac, randomUUID } from "node:crypto";
import type { DocActor } from "@rakazo/db/doc-engine";
import { DocError, openTicket } from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import type { Docs } from "./acl-and-tickets.js";
import { canSubscribe, chatActor, docs, mountAcl } from "./acl-and-tickets.js";

const id = randomUUID(),
  ticketId = randomUUID();
const scope = { botId: "bot", conversationId: "dm", spaceId: "space" };
const actor: DocActor = {
  org: "org",
  userId: "owner",
  memberId: "member",
  sessionId: "session",
  actorType: "human",
};
const asset = {
  source_kind: "chat_upload",
  owner_kind: "public_bot_conversation",
  owner_object_id: "dm",
  created_by: "owner",
  created_member_id: "member",
  bot_id: "bot",
  conversation_id: "dm",
  space_id: null,
};
const ticket = {
  id: ticketId,
  user_id: "owner",
  member_id: "member",
  session_id: "session",
  channel_kind: "api_bearer",
  bot_id: "bot",
  conversation_id: "dm",
  bound_user_epoch: 1,
  bound_global_epoch: 1,
  token_hash: randomUUID(),
  expires_at: new Date(Date.now() + 60000),
};
vi.mock("@rakazo/db/doc-engine", async (original) => {
  const real = await original<typeof import("@rakazo/db/doc-engine")>();
  return {
    ...real,
    engineTx: (_pool: unknown, _org: string, fn: (tx: unknown) => unknown) =>
      fn({
        query: async (_sql: string, args: string[]) => ({
          rows: args.length === 2 ? [{ id: "member" }] : [],
        }),
      }),
    lockDocument: async () => ({ asset, tickets: [ticket], personal: 1, global: 1 }),
    verifySpace: async (_tx: unknown, _actor: unknown, s: { space_id: string }) =>
      real.requireDoc(s.space_id === scope.spaceId),
    authorize: async () => ({ source_layer: "public_bot_conv_owner" }),
    openTicket: vi.fn(async () => ({ ticketId, wsRevokeChannel: { topic: "topic" } })),
  };
});
it("binds only the signed-in chat owner to the exact space, Bot, conversation and WS ticket", async () => {
  const app = new Hono();
  const d = {
    org: actor.org,
    origin: "https://app.invalid",
    sessionFor: async () => ({
      actor: { userId: actor.userId, spaceId: scope.spaceId },
      sessionId: actor.sessionId,
    }),
  } as unknown as Docs;
  app.onError((err, c) => {
    if (err instanceof DocError) return c.json({}, err.status);
    throw err;
  });
  mountAcl(app, d);
  const post = (conversationId: string) =>
    app.request(`${docs}/${id}/tickets`, {
      method: "POST",
      headers: { origin: d.origin, "content-type": "application/json" },
      body: JSON.stringify({ botId: scope.botId, conversationId }),
    });
  expect((await post("other")).status).toBe(403);
  expect(openTicket).not.toHaveBeenCalled();
  const issued = await post("dm");
  expect(issued.status).toBe(200);
  expect(await issued.json()).toMatchObject({ ticket: { wsRevokeChannel: { chat: scope } } });
  expect(openTicket).toHaveBeenCalledWith(
    d.pool,
    expect.objectContaining({ botId: "bot", conversationId: "dm", userId: "owner" }),
    id,
    undefined,
    undefined,
    undefined,
  );
  for (const [who, where] of [
    [actor, { ...scope, conversationId: "other" }],
    [actor, { ...scope, conversationId: "assignment:abc" }],
    [actor, { ...scope, botId: "other" }],
    [actor, { ...scope, spaceId: "other" }],
    [{ ...actor, userId: "other" }, scope],
    [{ ...actor, memberId: "other" }, scope],
    [{ ...actor, org: "other" }, scope],
  ] as const)
    await expect(chatActor(d, who, id, where)).rejects.toMatchObject({ status: 403 });
  const bound = await chatActor(d, actor, id, scope);
  const topic = ["doc.acl", actor.org, id, actor.userId, actor.sessionId].join(":");
  const proof = createHmac("sha256", ticket.token_hash).update(topic).digest("base64url");
  expect((await canSubscribe(d, bound, id, ticketId, proof)).topic).toBe(topic);
  for (const wrong of [{ sessionId: "other" }, { userId: "other" }, { conversationId: "other" }])
    await expect(
      canSubscribe(d, { ...bound, ...wrong }, id, ticketId, proof),
    ).rejects.toMatchObject({ status: 403 });
});
