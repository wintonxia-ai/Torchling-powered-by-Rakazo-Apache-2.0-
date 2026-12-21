import type { Pool } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import type { Docs } from "../torchling-documents/acl-and-tickets.js";
import { install } from "../torchling-documents/acl-and-tickets.js";
import { mountDialogues } from "./index.js";

afterEach(() => vi.unstubAllEnvs());

function route(members: string[], messages: { id: string; body: string }[] = []) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "example");
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes("FOR SHARE"))
      return { rows: members.map((uid) => ({ uid, id: "member-" + uid })) };
    if (sql.includes("WITH visible")) {
      expect(params?.slice(0, 3)).toEqual(["example", "member-me", "member-peer"]);
      expect(sql).toContain("LEFT JOIN visible q");
      return { rows: messages };
    }
    return { rows: [] };
  });
  const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  const app = new Hono();
  mountDialogues(
    app,
    pool,
    "http://localhost",
    async () => ({
      actor: { userId: "me", spaceId: "local", email: "me@example.test", isDeploymentOwner: false },
    }),
    {} as Parameters<typeof mountDialogues>[4],
  );
  return { get: (q: string) => app.request("/api/v1/torchling/dialogues/peer?" + q), query };
}

it.each([["me"], ["peer"], []])(
  "denies a revoked or foreign pair before reading content %j",
  async (...members) => {
    const { get, query } = route(members);
    for (const q of ["around=96", "q=09", "before=96"]) {
      const response = await get(q);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "会话不可用" });
    }
    expect(query.mock.calls.some(([sql]) => sql.includes("WITH visible"))).toBe(false);
  },
);

it("does not return neighboring rows when the target belongs to another conversation", async () => {
  const { get } = route(["me", "peer"], [{ id: "95", body: "sensitive" }]);
  const response = await get("around=96");
  expect(response.status).toBe(403);
  expect(await response.text()).not.toContain("sensitive");
});

it("keeps authorized human messages readable when document access is revoked, but never serves files", async () => {
  const sessionFor = vi.fn(async () => null);
  const uninstall = install({ org: "example", sessionFor } as unknown as Docs);
  try {
    const messages = [{ id: "91", body: "项目进度" }];
    const { get } = route(["me", "peer"], messages);
    const page = await get("spaceId=private-me");
    expect(page.status).toBe(200);
    expect(await page.json()).toEqual({ uid: "me", messages, nextBefore: null });
    expect((await get("file=91")).status).toBe(403);
    expect((await route(["me"]).get("")).status).toBe(403);
    expect(sessionFor).toHaveBeenCalledTimes(2);
  } finally {
    uninstall();
  }
});

it("does not let a missing document session pin hide a member's dialogue page", async () => {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("current_user as role"))
      return { rows: [{ role: "rakazo_doc_engine", login: "rakazo_doc_engine" }] };
    if (sql.includes("select id from public.member")) return { rows: [{ id: "member-me" }] };
    return { rows: [], rowCount: 0 };
  });
  const uninstall = install({
    org: "example",
    pool: { connect: async () => ({ query, release: vi.fn() }) },
    sessionFor: async () => ({ sessionId: "session", actor: { userId: "me" } }),
  } as unknown as Docs);
  try {
    const { get } = route(["me", "peer"], [{ id: "42", body: "已核对" }]);
    const page = await get("");
    expect(page.status).toBe(200);
    expect(await page.json()).toMatchObject({ messages: [{ id: "42", body: "已核对" }] });
    expect(query.mock.calls.some(([sql]) => sql.includes("activeOrganizationId"))).toBe(true);
    expect(query.mock.calls.some(([sql]) => sql.includes("a_doc_assets"))).toBe(false);
  } finally {
    uninstall();
  }
});

it("rejects ambiguous cursors and search parameters", async () => {
  const { get } = route(["me", "peer"]);
  for (const q of [
    "around=1&around=2",
    "around=1&before=1",
    "around=1&q=2",
    "around=invalid",
    "q=&q=2",
  ])
    expect((await get(q)).status).toBe(400);
});
