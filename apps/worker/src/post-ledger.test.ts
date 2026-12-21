import { randomUUID } from "node:crypto";
import { safeCell } from "@rakazo/contracts/public-ledger";
import type { Pool } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { postSandbox } from "./post-ledger.js";

const turn = {
  org: "tenant",
  space: "svc",
  member_id: "operator",
  seq: "2",
  conversation: "dm",
  bot: "buy",
};
const draft = {
  fileName: "合同.md",
  folder: "drafts",
  media: "text/markdown",
  content: "条款",
  idempotencyKey: randomUUID(),
};
const name = "post_space_write_draft",
  append = "post_space_append_ledger";
function setup(writeMode = "scoped_ledger_write") {
  const writes: unknown[] = [];
  const policy = {
    writeMode,
    version: 1,
    maxBytesPerWrite: 1024,
    allowedFolders: ["ledgers", "drafts", "receipts"],
    allowedExtensions: [".md", ".csv"],
  };
  const query = vi.fn(async (sql: string, args: unknown[]) => {
    if (!sql.includes("post_ledger_write")) return { rows: [] };
    if (args[2] === "policy") return { rows: [{ result: policy }] };
    if (policy.writeMode === "none") throw Object.assign(Error("off"), { code: "42501" });
    writes.push(JSON.parse(String(args[3])));
    return { rows: [{ result: { fileName: writes.length === 1 ? "合同.md" : "合同-v2.md" } }] };
  });
  const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  return {
    policy,
    writes,
    query,
    start: () =>
      postSandbox(pool, turn, { runRef: "holder", epoch: "4", authorize: async () => true }),
  };
}
it("defaults to no write tools and checks revocation again for an existing turn", async () => {
  const off = await setup("none").start();
  expect(off.tools).toEqual([]);
  const fixture = setup(),
    s = await fixture.start();
  expect(s.tools.map((t) => t.name)).toEqual([name, append, "post_space_archive_receipt"]);
  expect(JSON.stringify(s.tools)).not.toMatch(/space_id|fileSpaceId|"path"/);
  fixture.policy.writeMode = "none";
  expect(await s.execute(name, draft)).toHaveProperty("error");
  expect(fixture.writes).toHaveLength(0);
});
it("uses the authenticated holder and relays server version receipts", async () => {
  const f = setup(),
    s = await f.start();
  expect(await s.execute(name, draft)).toEqual({ fileName: "合同.md" });
  expect(await s.execute(name, { ...draft, idempotencyKey: randomUUID() })).toEqual({
    fileName: "合同-v2.md",
  });
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining("post_ledger_write"), [
    "tenant",
    "buy",
    "write_draft",
    expect.any(String),
    "dm:2",
    "holder",
    "4",
  ]);
  const row = {
    ledgerKey: "daily",
    row: { amount: "-128.50" },
    columns: ["amount"],
    idempotencyKey: randomUUID(),
    rowStatus: "reversal",
    reversesEntryId: randomUUID(),
  };
  await s.execute(append, row);
  expect(f.writes[2]).toEqual(row);
  expect(await s.execute(append, { ...row, rowStatus: "confirmed" })).toHaveProperty("error");
});
it.each([
  { space_id: "elsewhere" },
  { fileSpaceId: "elsewhere" },
  { fileName: "../a.md" },
  { fileName: "a/b.md" },
  { fileName: "a\\b.md" },
  { fileName: "a\n.md" },
  { content: "元".repeat(342) },
])("rejects invalid scope or content %j", async (extra) => {
  const f = setup(),
    s = await f.start();
  expect(await s.execute(name, { ...draft, ...extra })).toHaveProperty("error");
  expect(f.writes).toHaveLength(0);
});
it("protects formula strings and leaves numeric credits intact", () => {
  for (const v of ["=HYPERLINK()", " +cmd", "-text", "@a", "\t123", "\r1"])
    expect(safeCell(v)).toBe(`'${v}`);
  expect(safeCell("-128.50")).toBe("-128.50");
});
