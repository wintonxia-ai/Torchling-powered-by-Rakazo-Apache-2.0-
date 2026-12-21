import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "@rakazo/db";
import { currentDbContext } from "@rakazo/db";
import { Hono } from "hono";
import { mountCompanyPrivateChat } from "../../routes/company-private-chat.js";
import { isolatedOrg } from "../directory-grants/model.js";

type Fixture = {
  database: string;
  bot: string;
  sessionId: string;
  nonce: string;
};
const origin = "https://fixture.example.test";
const prompt = "A02b-3 synthetic history";

// Use a caller-supplied, isolated tenant connection. The HTTP handler's transaction
// boundaries are savepoints, so it sees our uncommitted revocation and cannot commit it.
function routePool(tx: PoolClient) {
  let revoked = false;
  let leased = false;
  async function query(sql: string, args?: unknown[]) {
    if (sql === "BEGIN") return tx.query("SAVEPOINT member_request");
    if (sql === "ROLLBACK") await tx.query("ROLLBACK TO SAVEPOINT member_request");
    if (sql === "ROLLBACK" || sql === "COMMIT") return tx.query("RELEASE SAVEPOINT member_request");
    // Even an unexpected success must not enqueue work, consume an identity or read a revoked DM.
    assert(/^\s*SELECT\b/i.test(sql), "Unexpected mutation on private-chat route");
    assert(!revoked || !sql.includes("bot_dm"), "Revoked request reached conversation storage");
    return tx.query(sql, args);
  }
  const pool = {
    async connect() {
      assert(!leased);
      leased = true;
      return {
        query,
        release: () => {
          leased = false;
        },
      };
    },
  } as unknown as Pool;
  return {
    pool,
    closeAudience() {
      revoked = true;
    },
  };
}

// No server, connection discovery, sign-in, model calls or fixture creation.
// The harness supplies the synthetic tenant, live test session and existing completed turn.
export async function probePrivateChat(pool: Pool, fixture: Fixture) {
  const org = isolatedOrg();
  const tenant = currentDbContext();
  assert(
    org &&
      tenant?.kind === "tenant" &&
      fixture.database &&
      fixture.bot &&
      fixture.sessionId &&
      fixture.nonce,
  );
  const { userId, spaceId } = tenant;
  const { database, bot, sessionId, nonce } = fixture;
  const tx = await pool.connect();
  let discard = true;
  try {
    await tx.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await tx.query("SET LOCAL statement_timeout='6s'");
    await tx.query("SET LOCAL lock_timeout='2s'");
    const role = await tx.query(
      `SELECT 1 FROM pg_roles WHERE rolname=current_user AND session_user=current_user
       AND current_user='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls
       AND current_database()=$1 AND current_setting('app.rls_bypass',true)='off'
       AND current_setting('app.user_id',true)=$2 AND current_setting('app.space_id',true)=$3`,
      [database, userId, spaceId],
    );
    assert(role.rowCount === 1, "Requires the named isolated, non-bypass app tenant");
    const fixtureRow = await tx.query<{ seq: string; revision: number }>(
      `SELECT t.seq::text,p.revision FROM torchling_governance.public_bot_catalog c
       JOIN public.bots b ON b.id=c.bot AND b."spaceId"=c.space
       JOIN torchling_governance.representative_posts p ON p.bot=c.bot
       JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=c.org
          AND w.state='approved' AND w.result_id=c.bot AND w.applicant<>$3
       JOIN torchling_governance.bot_dm d ON d.org=c.org AND d.bot=c.bot AND d.member_id=$3
       JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id
       WHERE c.org=$1 AND c.bot=$2 AND $3=ANY(p.recipients) AND t.nonce=$4
         AND t.prompt=$5 AND t.state='done' FOR UPDATE OF b,p`,
      [org, bot, userId, nonce, prompt],
    );
    const seq = fixtureRow.rows[0]?.seq;
    assert(seq && fixtureRow.rowCount === 1, "Missing synthetic listed member and completed turn");
    const bridge = routePool(tx);
    const app = new Hono();
    app.onError(() => {
      throw Error("Private chat rollback probe failed inside the route");
    });
    mountCompanyPrivateChat(
      app,
      bridge.pool,
      origin,
      async () => ({
        sessionId,
        actor: { userId, spaceId, email: "fixture@example.test", isDeploymentOwner: false },
      }),
      {} as Parameters<typeof mountCompanyPrivateChat>[4],
    );
    const base = `/api/v1/torchling/company-bots/${encodeURIComponent(bot)}/private-chat`;
    const earlier = `?before=${BigInt(seq) + 1n}`;
    for (const path of ["", earlier]) {
      const res = await app.request(base + path);
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        canSend: boolean;
        reviewer: boolean;
        turns: Array<{ id: string }>;
      };
      assert(
        data.canSend === true && data.reviewer === false && data.turns.some((t) => t.id === seq),
        "Requires an ordinary, authorized fixture member with a recent turn",
      );
    }
    await tx.query("SAVEPOINT before_revocation");
    const changed = await tx.query(
      `UPDATE torchling_governance.representative_posts SET recipients=array_remove(recipients,$2),revision=revision+1
       WHERE bot=$1 AND $2=ANY(recipients) RETURNING NOT ($2=ANY(recipients)) AS removed`,
      [bot, userId],
    );
    assert(changed.rowCount === 1 && changed.rows[0]?.removed === true);
    bridge.closeAudience();
    const refused = async (path: string, body?: object) => {
      const res = await app.request(
        base + path,
        body
          ? {
              method: "POST",
              headers: { origin, "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : undefined,
      );
      assert.equal(res.status, 403);
      const result = (await res.json()) as Record<string, unknown>;
      assert(Object.keys(result).length === 1 && result.error === "无法访问此私聊");
    };
    await refused("");
    await refused(earlier);
    await refused("/directory");
    await refused("/review", { conversation: randomUUID(), reason: "synthetic reason" });
    await refused("", { nonce, text: prompt });
    await refused("", { nonce, text: "changed" });
    await refused("", { nonce: randomUUID(), text: "new" });
    const preserved = await tx.query(
      `SELECT 1 FROM torchling_governance.public_bot_catalog c
       JOIN torchling_governance.bot_dm d ON d.org=c.org AND d.bot=c.bot
       JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id
       WHERE c.org=$1 AND c.bot=$2 AND d.member_id=$3 AND t.seq=$4 AND t.nonce=$5`,
      [org, bot, userId, seq, nonce],
    );
    assert.equal(preserved.rowCount, 1);
    await tx.query("ROLLBACK TO SAVEPOINT before_revocation");
    const restored = await tx.query(
      `SELECT 1 FROM torchling_governance.representative_posts
       WHERE bot=$1 AND $2=ANY(recipients) AND revision=$3`,
      [bot, userId, fixtureRow.rows[0]?.revision],
    );
    assert.equal(restored.rowCount, 1, "Recipients or revision not restored by rollback");
  } finally {
    try {
      await tx.query("ROLLBACK");
      discard = false;
    } finally {
      tx.release(discard);
    }
  }
}
