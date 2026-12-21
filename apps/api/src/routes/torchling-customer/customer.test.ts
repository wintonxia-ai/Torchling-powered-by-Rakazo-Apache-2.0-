import { randomUUID } from "node:crypto";
import { currentDbContext, runAsTenant } from "@rakazo/db";
import { beforeEach, expect, it, vi } from "vitest";
import { customerRoutes } from "./index.js";
import type { CustomerGateway, Store } from "./records.js";
import { sealCustomerText } from "./records.js";

const base = "/api/v1/nexusone/customer";
const admin = "/api/v1/torchling/customer";
const origin = "https://test.invalid";
const headers = { cookie: "fake=1" };
const id = randomUUID();
const generation = randomUUID();
const scope = {
  authorizationId: randomUUID(),
  customerKey: "customer-a",
  userKey: "contact-a",
  projectId: "source-a",
  purpose: "qa",
  botId: "a",
  permissionVersion: "1",
  spaceId: "project",
  userId: "operator",
};
const actor = {
  userId: "reader",
  spaceId: "home",
  email: "reader@example.invalid",
  isDeploymentOwner: false,
};
const dataKey = { id: "key", spaceId: scope.spaceId, key: new Uint8Array(32), version: 1 };
const keys = { current: async () => dataKey, byId: async () => dataKey };
const row = {
  id,
  scope,
  createdAt: "2026-12-13T15:59:00.000Z",
  expiresAt: "2026-12-13T16:00:00.000Z",
  line: 1,
  speaker: "customer",
  body: null,
};
const now = new Date("2026-12-13T15:59:59.999Z");
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});

function setup() {
  const sessionFor = vi.fn(async () => ({ actor, sessionId: "session" }));
  const gateway: CustomerGateway = {
    resolve: async () => scope,
    generation: async () => generation,
    current: async () => [scope.authorizationId],
  };
  const store = vi.fn<Store>(async () => ({ records: [row] }));
  const delivery = vi.fn(async () => true);
  const api = customerRoutes({ org: "org", origin, sessionFor, store, delivery, keys, gateway });
  return { api, gateway, store, delivery, sessionFor };
}

it("uses the service context and returns no customer mapping or authority on the customer surface", async () => {
  const { api, store, sessionFor } = setup();
  store.mockImplementationOnce(async () => {
    expect(currentDbContext()).toEqual({
      kind: "tenant",
      userId: scope.userId,
      spaceId: scope.spaceId,
    });
    return { records: [row] };
  });
  const response = await api.request(`${base}/records`);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    records: [
      { id, line: 1, speaker: "customer", createdAt: row.createdAt, expiresAt: row.expiresAt },
    ],
  });
  expect(sessionFor).not.toHaveBeenCalled();
});

it("rejects customer management links without listing staff or counts", async () => {
  const { api, store } = setup();
  for (const path of ["/replays", "/lines/1", "/lines/2", "/takeover", "/debug", "/export"]) {
    const response = await api.request(base + path);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "无权访问", code: "FORBIDDEN" });
  }
  expect(store).not.toHaveBeenCalled();
});

it("refuses mixed credentials, audience switches and tenant mismatches before storage", async () => {
  const { api, store } = setup();
  expect((await api.request(`${base}/records`, { headers })).status).toBe(403);
  expect((await api.request(`${admin}/replays?admin=true`, { headers })).status).toBe(400);
  expect(
    (await api.request(`${admin}/replays`, { headers: { authorization: "Bearer fake" } })).status,
  ).toBe(403);
  const result = await runAsTenant({ ...actor, spaceId: "other" }, () =>
    api.request(`${admin}/replays`, { headers }),
  );
  expect(result.status).toBe(403);
  expect(store).not.toHaveBeenCalled();
});

it("does not let a different end user see an otherwise identical scope", async () => {
  const { api, gateway } = setup();
  gateway.resolve = async () => ({ ...scope, userKey: "other" });
  expect((await api.request(`${base}/records`)).status).toBe(403);
});

it("rechecks the current tenant and administrator session for every replay", async () => {
  const { api, store } = setup();
  const response = await api.request(`${admin}/replays`, { headers });
  expect(await response.json()).toMatchObject({
    records: [{ customerKey: scope.customerKey, projectId: scope.projectId }],
  });
  expect(store.mock.calls[0]?.[0]).toMatchObject({ org: "org", sessionId: "session", line: 1 });
  store.mockResolvedValueOnce({ code: "FORBIDDEN" });
  expect((await api.request(`${admin}/replays`, { headers })).status).toBe(403);
});

it("does not return another line's content for a direct URL", async () => {
  const { api } = setup();
  expect((await api.request(`${admin}/lines/2/${id}`, { headers })).status).toBe(403);
});

it("shows only the selected encrypted second line and omits service identifiers", async () => {
  const { api, store } = setup();
  const body = await sealCustomerText(keys, "org", scope, id, 2, "admin", "review");
  store.mockResolvedValueOnce({ records: [{ ...row, line: 2, speaker: "admin", body }] });
  const response = await api.request(`${admin}/lines/2/${id}`, { headers });
  expect(await response.json()).toEqual({
    record: {
      id,
      line: 2,
      speaker: "admin",
      text: "review",
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      customerKey: scope.customerKey,
      userKey: scope.userKey,
      projectId: scope.projectId,
      purpose: scope.purpose,
      botId: scope.botId,
    },
  });
});

it("refuses a ciphertext copied between authorizations", async () => {
  const { api, store } = setup();
  const body = await sealCustomerText(
    keys,
    "org",
    { ...scope, authorizationId: randomUUID() },
    id,
    1,
    "customer",
    "private",
  );
  store.mockResolvedValueOnce({ records: [{ ...row, body }] });
  const response = await api.request(`${base}/records/${id}`);
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private");
});

it("rejects previous-day results at Shanghai midnight even if a cutoff is stale", async () => {
  const { api, store } = setup();
  expect(await (await api.request(`${base}/records`)).json()).toMatchObject({ records: [{ id }] });
  vi.setSystemTime(new Date(row.expiresAt));
  store.mockResolvedValueOnce({ records: [{ ...row, expiresAt: "2026-12-14T01:00:00Z" }] });
  expect(await (await api.request(`${base}/records`)).json()).toEqual({ records: [] });
});

it("drops an earlier deadline and rejects a late detail response", async () => {
  const { api, store } = setup();
  store.mockResolvedValueOnce({ records: [{ ...row, expiresAt: now.toISOString() }] });
  expect((await api.request(`${admin}/replays/${id}`, { headers })).status).toBe(404);
});

it("filters revoked records even if cleanup has not run", async () => {
  const { api, gateway } = setup();
  gateway.current = async () => [];
  expect(await (await api.request(`${admin}/replays`, { headers })).json()).toEqual({
    records: [],
  });
  expect((await api.request(`${base}/records`)).status).toBe(403);
});

it("fails closed when the generation changes while reading", async () => {
  const { api, gateway } = setup();
  gateway.generation = vi.fn().mockResolvedValueOnce(generation).mockResolvedValue(null);
  expect((await api.request(`${base}/records`)).status).toBe(503);
});

it("seals a customer write, checks the replay content and never forwards the body to SQL in clear", async () => {
  const { api, store } = setup();
  let first: { id: string; body: string } | undefined;
  store.mockImplementation(async (input) => {
    const replayed = !!first;
    expect(input).not.toHaveProperty("write");
    expect(input.sealed).toMatch(/^rkz1:/);
    first ??= { id: input.newId!, body: input.sealed! };
    return { ...first, replayed, expiresAt: row.expiresAt };
  });
  const requestId = randomUUID();
  const post = (text: string) =>
    api.request(`${base}/records`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ text, requestId }),
    });
  expect(await (await post("first")).json()).toMatchObject({ replayed: false });
  expect(await (await post("first")).json()).toMatchObject({ id: first?.id, replayed: true });
  expect((await post("changed")).status).toBe(409);
});

it("checks the administrator role again after decryption and upstream permission checks", async () => {
  const { api, store, delivery } = setup();
  const body = await sealCustomerText(keys, "org", scope, id, 1, "customer", "private");
  store.mockResolvedValueOnce({ records: [{ ...row, body }] });
  delivery.mockResolvedValueOnce(false);
  const response = await api.request(`${admin}/replays/${id}`, { headers });
  expect(response.status).toBe(403);
  expect(await response.text()).not.toContain("private");
  expect(delivery).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "session" }), [
    scope.authorizationId,
  ]);
});

it("rejects a request crossing midnight during the last delivery check", async () => {
  const { api, store, delivery } = setup();
  const body = await sealCustomerText(keys, "org", scope, id, 1, "customer", "private");
  store.mockResolvedValueOnce({ records: [{ ...row, body }] });
  delivery.mockImplementationOnce(async () => {
    vi.setSystemTime(new Date(row.expiresAt));
    return true;
  });
  expect((await api.request(`${base}/records/${id}`)).status).toBe(404);
});

it("blocks oversized, forged and cross-origin writes before submission", async () => {
  const { api, store } = setup();
  const write = (value: object, from = origin) =>
    api.request(`${base}/records`, {
      method: "POST",
      headers: { origin: from, "content-type": "application/json" },
      body: JSON.stringify(value),
    });
  expect((await write({ text: "x", line: 2, requestId: randomUUID() })).status).toBe(400);
  expect((await write({}, "https://other.invalid")).status).toBe(403);
  expect((await write({ text: "a".repeat(33000) })).status).toBe(413);
  expect(store).not.toHaveBeenCalled();
});
