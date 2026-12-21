import { expect, it } from "vitest";
import { backfill } from "./backfill.mts";
import { compare } from "./compare.mts";
import { BOT_TEMPLATES, inventory, sha } from "./inventory.mts";
import { plan } from "./plan.mts";
import { rollback } from "./rollback.mts";
import { switchWriter } from "./switch.mts";

const tail = Buffer.from("\r\n自己写的内容，保留空格  \r\n");
const rows = BOT_TEMPLATES.map((t) => ({
  org: "org",
  space: "home",
  botId: `existing-${t.id}`,
  template: t.id,
  templateRevision: t.version,
  sourceRevision: "7",
  original: Buffer.concat([Buffer.from(t.instructions), tail]).toString("base64"),
  templateHash: sha(t.instructions),
  splitAt: Buffer.byteLength(t.instructions),
  selfHash: sha(tail),
  active: [t.profile!.role.id],
  revoked: ["removed"],
  skills: [],
  grants: ["read"],
  models: ["model"],
  deviceRefs: [],
  work: [],
  billing: [],
  memory: ["memory"],
  evidence: [],
  personality: { focus: 25 },
}));
const snapshot = {
  scope: "scope",
  revision: "7",
  quiescent: true,
  backupVerified: true,
  recoveryVerified: true,
  rows,
};
it("proves 13/15 mappings, 12 studio templates, and preserves the 6 unmatched capabilities", () => {
  const inv = inventory(snapshot);
  expect(inv.catalogMap).toHaveLength(13);
  expect(inv.catalogMap.filter((m) => m.studio)).toHaveLength(12);
  expect(inv.catalogMap.map((m) => m.position)).toEqual(
    [1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14, 15].map((x) => `ROLE-${String(x).padStart(3, "0")}`),
  );
  expect(inv.governanceOnly).toEqual(["ROLE-009", "ROLE-010"]);
  expect(inv.catalogMap.reduce((s, m) => s + m.exact, 0)).toBe(39);
  expect(inv.catalogMap.reduce((s, m) => s + m.total, 0)).toBe(45);
  const p = plan(snapshot);
  expect(p.rows.filter((r) => r.unresolved).length).toBe(2);
  const shadow = backfill(snapshot, p.planHash, "scope", "7");
  expect(compare(snapshot, shadow)).toMatchObject({ paused: 2, drift: 0, ready: false });
  expect(() => switchWriter(compare(snapshot, shadow), "scope", p.planHash, "A1", true)).toThrow();
});
it("keeps source bytes and user edits, detects drift and verifies a pointer-only rollback", () => {
  const s = { ...snapshot, rows: rows.slice(2) };
  const p = plan(s);
  const shadow = backfill(s, p.planHash, "scope", "7");
  expect(backfill(s, p.planHash, "scope", "7")).toEqual(shadow);
  for (const [i, r] of shadow.rows.entries()) {
    expect(r.original).toEqual(s.rows[i]?.original);
    expect(r.projection?.userBytes).toEqual(tail.toString("base64"));
    expect(r.projection?.personality.focus).toBe(25);
    expect(r.projection?.personality.caution).toBe(50);
  }
  const checked = compare(s, shadow);
  expect(checked).toMatchObject({ ready: true, drift: 0, total: 11 });
  const pointer = switchWriter(checked, "scope", p.planHash, "A1", true);
  expect(rollback(checked, pointer, "scope")).toMatchObject({
    verifiedOnly: true,
    writer: "legacy",
    restoreGrants: false,
  });
  shadow.rows[0]!.projection!.active.push("removed");
  expect(() => rollback(compare(s, shadow), pointer, "scope")).toThrow();
  expect(() => backfill({ ...s, revision: "8" }, p.planHash, "scope", "7")).toThrow();
  expect(plan({ ...s, rows: [{ ...rows[2], splitAt: 1 }] }).rows[0]?.unresolved).toBe(true);
});
