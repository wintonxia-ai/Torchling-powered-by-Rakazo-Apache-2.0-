import { afterCommit, disposition, streamChannel } from "@rakazo/adapters/stage-a";
import type { Scope, StreamFrame } from "@rakazo/contracts/stage-a";
import { RefSchema } from "@rakazo/contracts/stage-a";
import type { PoolClient } from "@rakazo/db";
import { bindScope, readable } from "@rakazo/db/stage-a";
import type { Hono } from "hono";
import { mountRecall } from "../../routes/stage-a/live/recall.js";
import { mountStream } from "../../routes/stage-a/live/stream.js";
import { mountRuntime } from "../stage-a-gateway/bind.js";
import type { Mount } from "./status.js";
import { statusService, transact } from "./status.js";

export function mountLive(app: Hono, m: Mount) {
  const { pool, origin, org, live } = m;
  const status = statusService(app, m);
  mountRuntime(app, m);
  const channel = streamChannel(live.realtime, live.key);
  async function grant(req: Request, db: PoolClient, conversation: string, message: string) {
    const user = await m.session(req);
    if (!user || !/^\d{1,18}$/.test(message)) return null;
    const userId = user.actor.userId;
    const row = (
      await db.query(
        'select d.bot,coalesce(p.space,b."spaceId") as space from torchling_governance.bot_dm d left join public.bots b on b.id=d.bot left join torchling_governance.public_chat_state p on p.org=d.org and p.bot=d.bot and p.reason is null where d.id::text=$1 and d.org=$2 and d.member_id=$3',
        [conversation, org, userId],
      )
    ).rows[0];
    if (!row?.space) return null;
    const scope: Scope = {
      userId,
      orgId: org,
      spaceId: row.space,
      channel: "service",
      threadId: conversation,
      botId: row.bot,
    };
    await bindScope(db, scope);
    if (!(await readable(db, scope, message))) return null;
    return scope;
  }
  mountRecall(app, {
    pool,
    origin,
    authorize: grant,
    reduce: disposition,
    async invalidateApprovals(db, scope, turns) {
      // A service reply has no approval-capable tools. Never dismiss another channel's approvals.
      if (!turns.length) return;
      const unverified = await db.query(
        "select turn_id from torchling_governance.a_turn_control where org=$1 and space_id=$2 and turn_id=any($3::text[]) and channel<>'service'",
        [scope.orgId, scope.spaceId, turns],
      );
      if (unverified.rowCount) throw Error("存在待核对的关联操作");
    },
    async receipts(db, scope, root) {
      const args = [scope.orgId, scope.spaceId, root];
      const { rows } = await db.query(
        "select object_ref as id,rev_after::text as rev,digest,kind from torchling_governance.a_event where org=$1 and space_id=$2 and stream_id in (select turn_id from torchling_governance.a_turn_control where org=$1 and space_id=$2 and root_turn=$3) and kind in ('end','deliver','irreversible')",
        args,
      );
      const holds = await db.query(
        "select t.run_ref from torchling_governance.a_cost_hold h join torchling_governance.a_turn_control t on h.org=t.org and h.space_id=t.space_id and h.run_id=t.turn_id where t.org=$1 and t.space_id=$2 and t.root_turn=$3 and h.state='held'",
        args,
      );
      return {
        receipts: rows.map(({ id, rev, digest }) => RefSchema.parse({ id, rev, digest })),
        irreversible: rows.some((r) => r.kind === "irreversible"),
        unknown: holds.rows.map((r) => r.run_ref),
      };
    },
  });
  mountStream(app, {
    origin,
    async authorize(req, turn) {
      const split = turn.lastIndexOf(":"),
        conversation = turn.slice(0, split),
        messageId = turn.slice(split + 1);
      if (split < 1) return null;
      const db = await pool.connect();
      try {
        await db.query("begin");
        const scope = await grant(req, db, conversation, messageId);
        if (!scope) return null;
        const row = (
          await db.query(
            "select access_epoch::text as epoch from torchling_governance.a_turn_control where org=$1 and space_id=$2 and sender_id=$3 and turn_id=$4 and message_id=$5 and disposition_id is null and stop_state in ('active','completed')",
            [org, scope.spaceId, scope.userId, turn, messageId],
          )
        ).rows[0];
        return row ? { scope, epoch: row.epoch, messageId } : null;
      } finally {
        try {
          await db.query("rollback");
        } finally {
          db.release();
        }
      }
    },
    async *read(grant, turn, _after, signal) {
      await status.listen();
      const { scope, epoch, messageId } = grant;
      const snapshot = async (): Promise<StreamFrame[]> =>
        transact(pool, scope, async (db) => {
          const event = (
            await db.query(
              "select kind,digest,rev_after::text as seq from torchling_governance.a_event where org=$1 and space_id=$2 and stream_id=$3 and kind in ('end','error') order by seq desc limit 1",
              [org, scope.spaceId, turn],
            )
          ).rows[0];
          if (!event) return [];
          const common = { messageId, turnId: turn, seq: event.seq, accessEpoch: epoch };
          return [
            event.kind === "end"
              ? { ...common, kind: "end", digest: event.digest }
              : { ...common, kind: "error", code: "FAILED" },
          ];
        });
      const early: StreamFrame[] = [];
      let emit = (f: StreamFrame) => {
        early.push(f);
      };
      const off = await channel.listen(scope, turn, (f) => emit(f));
      try {
        yield* afterCommit<StreamFrame>(
          AbortSignal.any([live.signal, signal]),
          (push) => {
            emit = push;
            for (const f of early) push(f);
            const change = () => {
              void snapshot().then(
                (rows) => {
                  for (const f of rows) push(f);
                },
                () =>
                  push({
                    messageId,
                    turnId: turn,
                    kind: "error",
                    seq: "1",
                    code: "RELOAD",
                    accessEpoch: epoch,
                  }),
              );
            };
            status.watchers.add(change);
            return () => status.watchers.delete(change);
          },
          snapshot,
        );
      } finally {
        await off();
      }
    },
  });
  return status.accept;
}
