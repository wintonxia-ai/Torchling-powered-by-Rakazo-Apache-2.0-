import { DatabaseSync } from "node:sqlite";
import type { PoolClient } from "@rakazo/db";
import { expect, it } from "vitest";
import { scope, signal, trace } from "../access/fixture.js";
import type { Runtime } from "./tenant.js";
import { asksForEffect, authority } from "./tenant.js";

it("allocates position revisions 11 and 12 after revisions 1 through 10", async () => {
  const sql = new DatabaseSync(":memory:");
  try {
    sql.exec(`ATTACH ':memory:' AS torchling_governance;
    CREATE TABLE torchling_governance.a_position_version(
      org,space_id,bot_id,subject_id,role_key,revision INTEGER,
      appointment_ref,source_rev,six_ref,digest,is_default,source_map_ref,
      PRIMARY KEY(org,space_id,bot_id,subject_id,role_key,revision)
    );`);
    const seed = sql.prepare(
      "INSERT INTO torchling_governance.a_position_version(org,space_id,bot_id,subject_id,role_key,revision) VALUES(?,?,?,?,?,?)",
    );
    for (let i = 1; i <= 10; i++)
      seed.run(scope.orgId, scope.spaceId, scope.botId, scope.userId, "bot:" + scope.botId, i);
    seed.run(scope.orgId, scope.spaceId, scope.botId, "another", "bot:" + scope.botId, 11);
    let name = "初始";
    const db = {
      async query(text: string, args: string[] = []) {
        if (text.includes("a_position_version")) {
          // Preserve PostgreSQL's implicit output name for the text cast.
          const stmt = sql.prepare(
            text
              .replace("revision::text", "CAST(revision AS TEXT) AS revision")
              .replace(/\$\d+/g, "?"),
          );
          return { rows: stmt.all(...args) };
        }
        if (text.includes("public.member"))
          return { rows: [{ space_role: "owner", policy: true }] };
        if (text.includes("public.bots"))
          return { rows: [{ name, owner: scope.userId, epoch: "1", skill_disabled: true }] };
        return { rows: [], rowCount: 1 };
      },
    } as unknown as PoolClient;
    const runtime = { org: scope.orgId, signal } as Runtime;
    for (const revision of ["11", "12"]) {
      name = "岗位" + revision;
      expect((await authority(runtime, db, scope, trace)).position.primary.rev).toBe(revision);
    }
    expect(
      sql.prepare("SELECT count(*) AS n FROM torchling_governance.a_position_version").get()?.n,
    ).toBe(13);
  } finally {
    sql.close();
  }
});

import { action, expiry, ref } from "../access/fixture.js";
import { classifyEffect } from "../intent/effects.js";

it("matches the action and scope instead of freezing all model sends", () => {
  const send = action("send");
  for (const rule of ["delete", "send_email", "跨组织外发", "service:send", "elsewhere:send"])
    expect(asksForEffect([rule], scope, send)).toBe(false);
  for (const rule of ["send", "native:send", scope.spaceId + ":send"])
    expect(asksForEffect([rule], scope, send)).toBe(true);
});
it.each([
  ["delete", 4, 0, false],
  ["update", 5, 0, true],
  ["move", 6, 0, true],
  ["export", 1, 10 * 1024 * 1024, true],
] as const)("keeps inclusive thresholds for %s and %i objects", (name, count, bytes, ask) => {
  const result = classifyEffect(
    {
      scope,
      actor: scope.userId,
      decider: scope.userId,
      operationId: "op",
      action: name,
      objects: [ref("doc")],
      recipients: [],
      count,
      bytes,
      reversible: true,
      impact: "records",
      contentDigest: ref("doc").digest,
      expiresAt: expiry,
    },
    { ref: ref("policy"), batch: 5, largeBytes: 65536, mandatory: [] },
  );
  expect(!!result.requiredApprovals.length).toBe(ask);
});
