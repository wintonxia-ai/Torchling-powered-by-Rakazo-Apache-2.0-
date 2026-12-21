import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { Client } from "pg";
import type { Receipt } from "./receipts.js";
import { persistEvent, readReceiptCursor } from "./receipts.js";

const port = Number(process.argv[2]);
if (!Number.isSafeInteger(port) || port < 1024 || [55434, 56134, 54134, 53134].includes(port))
  throw Error("not disposable");
const client = new Client({
  host: "127.0.0.1",
  port,
  user: "rakazo_app",
  database: "postgres",
  ssl: false,
});
const acks: string[] = [];
try {
  await client.connect();
  await client.query(
    "SET search_path=torchling_governance; SET app.org_id='o';SET app.user_id='u';SET app.space_id='s';SET app.rls_bypass='off'",
  );
  const transaction = async <T,>(fn: (c: PoolClient) => Promise<T>) => {
    await client.query("BEGIN");
    try {
      const r = await fn(Object.assign(client, { release: () => {} }));
      await client.query("COMMIT");
      return r;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
  };
  const event = (n: number): Receipt => ({
    v: 1,
    connectionId: "cx",
    deviceId: "dev",
    runId: "r",
    kind: "event",
    seq: String(n),
    eventId: String(n),
    code: "ok",
    fence: "2",
    payload: { id: "e", rev: "1", digest: "b".repeat(64) },
  });
  const put = (f: Receipt) =>
    persistEvent(
      transaction,
      async () => ({ org: "o", spaceId: "s", userId: "u", commandId: "c", operationId: "op" }),
      f,
    );
  const cursor = (installationId = "i") =>
    transaction((c) =>
      readReceiptCursor(c, "r", {
        org: "o",
        spaceId: "s",
        userId: "u",
        commandId: "c",
        installationId,
      }),
    );
  await assert.rejects(cursor("other"), /receipt unavailable/);
  assert.deepEqual(await cursor(), { runId: "r", ack: "0" });
  for (const n of [1, 3, 2]) {
    const result = await put(event(n));
    assert.equal(result.gap, n === 3);
    assert.equal((await cursor()).ack, result.throughSeq);
    acks.push(result.throughSeq);
  }
  assert.deepEqual(acks, ["1", "1", "3"]);
  assert.equal((await put(event(2))).throughSeq, "3");
  assert.equal((await put({ ...event(2), code: "changed" })).conflict, true);
  await assert.rejects(cursor(), /receipt unavailable/);
  process.stdout.write(JSON.stringify(acks));
} finally {
  await client.end();
}
