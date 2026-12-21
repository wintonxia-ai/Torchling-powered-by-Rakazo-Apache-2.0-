import { multiPositionAfterTool as sample } from "@rakazo/contracts/stage-a/fixtures";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { mountScheduleDebug } from "./debug.js";
import { scenario } from "./fixture.js";

const path = "/api/v1/torchling/stage-a/debug";
const turn = `${path}/turns/turn/inferences`;
it("keeps an authorized lookup local when there are no visible records", async () => {
  const s = scenario();
  const url = path + "/replies/unknown/turn";
  expect((await s.request(url, "empty")).status).toBe(404);
  expect((await s.request(url, "member")).status).toBe(403);
});
it("marks a record denial only while management authorization remains current", async () => {
  const s = scenario();
  const url = path + "/replies/R/turn";
  expect((await s.request(url, "denied")).headers.get("X-Torchling-Debug-Denial")).toBe("record");
  expect((await s.request(url, "expired")).headers.has("X-Torchling-Debug-Denial")).toBe(false);
});
it.each(["member", "expired", "other", "denied"])(
  "refuses known identifiers and both routes for %s",
  async (role) => {
    const s = scenario();
    for (const url of [turn, `${turn}/I1`, `${path}/replies/R/action`, `${path}/replies/R/turn`]) {
      const r = await s.request(url, role);
      expect(r.status).toBe(403);
      expect(r.headers.get("Cache-Control")).toContain("no-store");
      expect(await r.text()).not.toContain("复核员");
    }
  },
);
it("approved user reads I1 only, no admin shortcut, never widens to I2", async () => {
  const s = scenario();
  await s.next();
  expect((await s.request(`${path}/entry`, "approved")).status).toBe(200);
  expect((await s.request(`${path}/replies/R/action`, "approved")).status).toBe(403);
  expect((await s.request(`${turn}/I1?entry=bubble`, "approved")).status).toBe(403);
  expect(await (await s.request(turn, "approved")).json()).toHaveLength(1);
  expect((await s.request(`${turn}/I2`, "approved")).status).toBe(403);
  expect((await s.request(`${turn}/I1`, "approved")).status).toBe(200);
});
it("exact reply association, per-inference values, wrong turn and query refused", async () => {
  const s = scenario();
  await s.next();
  expect(await (await s.request(`${path}/replies/R/action`)).json()).toEqual({
    action: "positionDebug",
    replyId: "R",
    turnId: "turn",
  });
  expect((await s.request(`${turn}?replyId=other`)).status).toBe(403);
  expect((await s.request(`${turn}/I1?entry=bubble&entry=management`)).status).toBe(403);
  expect((await s.request(`${turn}/I1?scope=other`)).status).toBe(403);
  expect((await s.request(turn.replace("/turn/", "/other/"))).status).toBe(403);
  for (const entry of ["management", "bubble"]) {
    expect(await (await s.request(`${turn}/I2?entry=${entry}`)).json()).toMatchObject({
      entry,
      inferenceId: "I2",
      metrics: { activationReason: "inFlight", cacheHitTokens: null },
    });
  }
});
it.each(["tool", "data", "disabled", "ban", "appointment"] as const)(
  "62 §10 independent %s withdrawal stops I2 before any reservation",
  async (deny) => {
    const s = scenario();
    s.edit();
    s.tool();
    expect(await s.next(deny)).toBe(false);
    expect(s.log.join()).not.toContain("reserve/I2");
    expect(s.log.join()).not.toContain("receipt/I2");
    if (deny === "appointment") expect(s.log).toContain("rejudge");
  },
);

it("same-session workspace advertises approved debugging without adding management privileges", async () => {
  const s = scenario();
  for (const role of ["member", "admin", "approved", "expired"]) {
    const response = await s.request("/api/v1/torchling/workspaces", role);
    expect(response.headers.get("X-Torchling-Debug-View")).toBe(
      ["admin", "approved"].includes(role) ? "management" : null,
    );
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(await response.json()).toEqual({ uid: "actor" });
  }
});

it.each(["msg", "run"])(
  "only accepts a verified lookup alias for %s in the actor's organization",
  async (id) => {
    const app = new Hono();
    const scope = { ...sample.before.scope, spaceId: "team" };
    let revoked = false;
    mountScheduleDebug(app, async (_, read) =>
      read({
        actor: scope.userId,
        orgId: scope.orgId,
        admin: true,
        approvals: [],
        resolve: async () => [
          { scope, turnId: "run", replyId: "run", lookupId: id, inferenceId: "I1", ordinal: 1 },
        ],
        canRead: async () => true,
        read: async () => {
          throw Error("unexpected content read");
        },
        audit: async () => {},
        current: async () => !revoked,
      }),
    );
    const action = path + "/replies/" + id + "/action";
    const list = path + "/turns/" + id + "/inferences";
    expect(await (await app.request(action)).json()).toEqual({
      action: "positionDebug",
      turnId: "run",
      replyId: "run",
      lookupId: id,
      spaceId: "team",
    });
    for (const entry of ["management", "bubble"]) {
      expect(await (await app.request(list + "?entry=" + entry)).json()).toEqual([
        { turnId: "run", replyId: "run", inferenceId: "I1", ordinal: 1 },
      ]);
    }
    expect((await app.request(list + "?replyId=unrelated")).status).toBe(403);
    expect((await app.request(path + "/replies/unrelated/action")).status).toBe(403);
    revoked = true;
    expect((await app.request(action)).status).toBe(403);
    expect((await app.request(list)).status).toBe(403);
  },
);
