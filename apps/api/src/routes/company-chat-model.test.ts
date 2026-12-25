import type { Pool } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { chatModel } from "./company-chat-model.js";

vi.mock("@rakazo/adapters", () => ({ listPiCatalog: () => [] }));

function fixture(access = true) {
  const query = vi.fn(async (sql: string, params: string[]) => {
    if (sql.includes("visible_workspaces")) return { rowCount: Number(access) };
    if (sql.includes("platform_reply_models"))
      return {
        rows: [
          { id: "reply_primary", position: 0, provider: "first", modelId: "primary" },
          { id: "reply_backup", position: 1, provider: "second", modelId: "backup" },
        ],
      };
    if (sql.includes("SELECT connection")) return { rows: [] };
    if (/^(INSERT|DELETE)/.test(sql) && sql.includes("chat_reply_choice")) return { rowCount: 1 };
    throw Error("Unexpected model access " + params.length);
  });
  const db = { query } as unknown as Pick<Pool, "query">;
  return {
    query,
    select: (id?: string | null) => chatModel(db, "org", "member", "space", "bot", id),
  };
}

describe("platform chat reply picker", () => {
  it("defaults to automatic and lists only ordered reply roles", async () => {
    const { select, query } = fixture();
    const data = await select();
    expect(data?.selected).toBeNull();
    expect(data?.models.map((m) => m.label)).toEqual(["primary", "backup"]);
    expect(query.mock.calls[1]?.[0]).toContain("ORDER BY position");
  });
  it.each(["reply_primary", "reply_backup", null])(
    "saves only the caller's Bot preference: %s",
    async (id) => {
      const { select, query } = fixture();
      await select(id);
      expect(query.mock.calls[2]?.[1]).toEqual(["org", "member", "bot", ...(id ? [id] : [])]);
      expect(query.mock.calls[2]?.[0]).toContain(id ? "INSERT INTO" : "DELETE FROM");
    },
  );
  it("rejects router-only or foreign connections before writing", async () => {
    const { select, query } = fixture();
    expect(await select("router-only")).toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
  });
  it("does not enumerate models without Bot access", async () => {
    const { select, query } = fixture(false);
    expect(await select()).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });
});

it("keeps each Bot's selection independent across reload, reset and unavailable choices", async () => {
  const saved = new Map<string, string>();
  const tx = {
    query: async (sql: string, params: string[]) => {
      const key = JSON.stringify(params.slice(0, 3));
      if (sql.includes("visible_workspaces")) return { rowCount: 1 };
      if (sql.includes("platform_reply_models"))
        return {
          rows: ["alpha", "beta"].map((id, position) => ({
            id,
            position,
            provider: "mock",
            modelId: id,
          })),
        };
      if (sql.startsWith("INSERT")) saved.set(key, params[3]!);
      if (sql.startsWith("DELETE")) saved.delete(key);
      return { rows: [{ connection: saved.get(key) }] };
    },
  } as unknown as Pick<Pool, "query">;
  const select = (bot: string, choice?: string | null) =>
    chatModel(tx, "org", "user", "space", bot, choice);
  await select("a", "alpha");
  await select("b", "beta");
  expect((await select("a"))?.selected).toBe("alpha");
  expect(await select("b", "unknown")).toBeNull();
  expect((await select("a", null))?.selected).toBeNull();
  expect((await select("b"))?.selected).toBe("beta");
});

it("locks public service and shared project Bots as read-only and rejects chatModel writes", async () => {
  const query = vi.fn(async (sql: string, params: unknown[]) => {
    if (sql.includes("visible_workspaces")) {
      const readOnly = params[4] === true;
      return readOnly
        ? { rowCount: 1, rows: [{ id: "pub-bot", editable: false }] }
        : { rowCount: 0, rows: [] };
    }
    if (sql.includes("platform_reply_models")) {
      return {
        rows: [{ id: "reply_primary", position: 0, provider: "first", modelId: "primary" }],
      };
    }
    if (sql.includes("SELECT connection")) {
      expect(params[3]).toBe(false);
      return { rows: [] };
    }
    throw Error("Unexpected write on locked public/project bot");
  });
  const db = { query } as unknown as Pick<Pool, "query">;
  const read = await chatModel(db, "org", "member", "space", "pub-bot");
  expect(read).toMatchObject({
    editable: false,
    inheritedReason: "service_policy",
    selected: null,
  });
  expect(await chatModel(db, "org", "member", "space", "pub-bot", "reply_primary")).toBeNull();
  expect(query.mock.calls[0]?.[0]).toContain(
    "pub.bot IS NULL AND v.kind IN ('private','ai-organization')",
  );
});
