import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { Access } from "./t23.js";
import { nativeT23 } from "./t23.js";

const port = Number(process.argv[2]);
if (!Number.isSafeInteger(port) || port < 1024 || [55434, 56134, 54134, 53134].includes(port))
  throw Error("not disposable");
const pool = new Pool({
  host: "127.0.0.1",
  port,
  user: "binding_test",
  database: "postgres",
  ssl: false,
});
const profile = async (deviceId: string) => ({
  deviceId,
  proofRef: deviceId,
  accountRef: "a",
  installationId: "i",
  engines: [],
});
const access: Access = {
  tenant: { org: "o", spaceId: "s", userId: "u" },
  sessionDigest: Buffer.alloc(32),
  authorize: async () => {},
  currentProof: profile,
  pairing: profile,
  pending: async () => [],
  prepare: async () => randomUUID(),
  consumeConfirmation: async () => {},
  invalidateTicketsAndDelayed: async () => {},
};
async function change(botId: string, deviceId: string, revision: string, confirm = true) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const answer = await nativeT23(
      client,
      access,
      { botId, deviceId, requestId: randomUUID(), revision },
      confirm ? randomUUID() : undefined,
    );
    await client.query("COMMIT");
    return answer;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
try {
  const results = await Promise.allSettled([
    change("first", "one", "0"),
    change("first", "two", "0"),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const view = async () =>
    (
      await pool.query(
        "SELECT device_id,binding_version::text AS rev FROM torchling_governance.bot_device_binding WHERE bot_id='first' AND ends_at IS NULL",
      )
    ).rows;
  const before = await view();
  assert.equal(before.length, 1);
  await change("first", "new", "1", false);
  assert.deepEqual(await view(), before);
  await change("first", "new", "1");
  await change("second", "new", "0");
  assert.deepEqual(await view(), [{ device_id: "new", rev: "2" }]);
  await assert.rejects(change("first", "delayed", "1"), /stale binding/);
  assert.equal(
    (
      await pool.query(
        "SELECT * FROM torchling_governance.bot_device_binding WHERE device_id='new' AND ends_at IS NULL",
      )
    ).rowCount,
    2,
  );
  assert.equal(
    (await pool.query("SELECT * FROM torchling_governance.device_binding_events")).rowCount,
    3,
  );
} finally {
  await pool.end();
}
