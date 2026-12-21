import { expect, it } from "vitest";
import { decision, difference } from "./org-confirm.js";
import { recallBody } from "./recall.js";

const id = "f0655b88-aabc-4d74-8e1e-d8244407649a";
it("pins a decision to team, actor, object and member revisions", () => {
  const args = ["owner", "team", "target", "1", "2", "charter"];
  const digest = difference(...args);
  for (const i of args.keys())
    expect(difference(...args.map((v, j) => (j === i ? v + "x" : v)))).not.toBe(digest);
  const body = {
    team: id,
    requestId: id,
    kind: "charter",
    revision: 1,
    memberRevision: 2,
    digest,
    confirm: true,
  };
  expect(decision.parse(body)).toEqual(body);
  for (const change of [
    { confirm: false },
    { memberRevision: 0 },
    { actor: "forged" },
    { digest: "x" },
  ])
    expect(decision.safeParse({ ...body, ...change }).success).toBe(false);
});
it("rejects client process and branch lists", () => {
  const body = { conversationId: "chat", turnId: "t", requestId: id, expectedRevision: "1" };
  expect(recallBody.parse(body)).toEqual(body);
  for (const k of ["pid", "processIds", "downstream", "actor", "runId"])
    expect(recallBody.safeParse({ ...body, [k]: ["x"] }).success).toBe(false);
});

import { Hono } from "hono";
import type { RecallDeps } from "./recall.js";
import { mountRecall } from "./recall.js";
import type { StatusPort } from "./subscription.js";
import { statusPath, subscribe } from "./subscription.js";

it.each(["/recall", "/recall/status"])(
  "refuses malformed JSON before accessing the pool %s",
  async (tail) => {
    const app = new Hono();
    const origin = "https://fixture.invalid";
    mountRecall(app, { origin } as RecallDeps);
    const r = await app.request("/api/v1/torchling/stage-a/messages/m" + tail, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: "{",
    });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: "请求内容无法解析，请从原消息重新操作。" });
  },
);
it("signals a gap rather than a denial to a continuously authorized session", async () => {
  const origin = "https://fixture.invalid",
    sent: unknown[] = [];
  const port: StatusPort = {
    origin,
    session: async () => "u",
    authorize: async () => ({
      orgId: "o",
      spaceId: "s",
      userId: "u",
      botId: "b",
      channel: "group",
      threadId: "t",
    }),
    async *subscribe() {
      for (const seq of ["2", "4"])
        yield {
          kind: seq === "2" ? "snapshot" : "changed",
          seq,
          accessEpoch: "1",
          subscriptionId: "x",
          object: { id: "r", rev: seq, digest: "1".repeat(64) },
        };
    },
  };
  await expect(
    subscribe(
      port,
      new Request(origin + statusPath, { headers: { origin } }),
      { subscriptionId: "x", lastAck: "0" },
      new AbortController().signal,
      (f) => sent.push(f),
    ),
  ).rejects.toMatchObject({ name: "SubscriptionGap" });
  expect(sent).toMatchObject([{ kind: "snapshot", seq: "2" }]);
});
