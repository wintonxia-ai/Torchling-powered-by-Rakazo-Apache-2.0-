import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "@rakazo/db";
import { currentDbContext } from "@rakazo/db";
import { isolatedOrg } from "./model.js";

type Fixture = {
  database: string;
  sessionId: string;
  botId: string;
  bindingId: string;
  bindingVersion: number;
};

// Explicitly invoked by the isolated test harness. No connection discovery or
// startup side effects. Both clients roll back, even on an unexpected success.
export async function probeDirectoryContention(pool: Pool, fixture: Fixture) {
  const tenant = currentDbContext();
  const org = isolatedOrg();
  assert(org && tenant?.kind === "tenant" && fixture.database && fixture.sessionId);
  const { spaceId, userId } = tenant;
  const keys = [org, spaceId, fixture.sessionId, fixture.bindingId, fixture.bindingVersion];
  async function transaction(work: (tx: PoolClient, pid: number) => Promise<void>) {
    const tx = await pool.connect();
    let discard = true;
    try {
      await tx.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await tx.query("SET LOCAL statement_timeout='6s'");
      const {
        rows: [peer],
      } = await tx.query<{ pid: number }>(
        `
        SELECT pg_backend_pid() AS pid FROM pg_roles WHERE rolname=current_user
          AND current_user='rakazo_app' AND session_user=current_user AND NOT rolsuper AND NOT rolbypassrls
          AND current_database()=$1 AND current_setting('app.rls_bypass',true)='off'
          AND current_setting('app.user_id',true)=$2 AND current_setting('app.space_id',true)=$3`,
        [fixture.database, userId, spaceId],
      );
      assert(peer, "Requires direct non-bypass app connections to the named fixture database");
      await work(tx, peer.pid);
    } finally {
      try {
        await tx.query("ROLLBACK");
        discard = false;
      } finally {
        tx.release(discard);
      }
    }
  }
  const snapshot = async (tx: PoolClient) => {
    const {
      rows: [row],
    } = await tx.query<{ grants: unknown }>(
      "SELECT torchling_governance.directory_list($1,$2,$3,$4,$5) AS grants",
      keys,
    );
    assert(Array.isArray(row?.grants), "Requires a current fixture binding");
    return row.grants;
  };
  let before: unknown;
  await transaction(async (holding, firstPid) => {
    // directory_list takes the same T23 share lock as a T24 action check.
    before = await snapshot(holding);
    await transaction(async (contending, secondPid) => {
      assert.notEqual(firstPid, secondPid);
      await assert.rejects(
        contending.query(
          "SELECT torchling_governance.directory_change($1,$2,$3,$4,$5,'revoke',$6,$7,1,NULL,NULL)",
          [...keys, randomUUID(), randomUUID()],
        ),
        { code: "55P03" },
      );
    });
    await transaction(async (contending, secondPid) => {
      assert.notEqual(firstPid, secondPid);
      await assert.rejects(
        contending.query(
          "SELECT torchling_governance.device_change($1,$2,$3,$4,'unbind',$5,$6,NULL,NULL,false)",
          [org, spaceId, fixture.sessionId, fixture.botId, randomUUID(), fixture.bindingVersion],
        ),
        { code: "55P03" },
      );
    });
  });
  await transaction(async (tx) => {
    assert.deepEqual(await snapshot(tx), before);
    const {
      rows: [row],
    } = await tx.query<{ code: string }>(
      "SELECT torchling_governance.directory_change($1,$2,$3,$4,$5,'revoke',$6,$7,1,NULL,NULL)->>'code' AS code",
      [...keys, randomUUID(), randomUUID()],
    );
    assert.equal(row?.code, "NOT_FOUND");
  });
}
