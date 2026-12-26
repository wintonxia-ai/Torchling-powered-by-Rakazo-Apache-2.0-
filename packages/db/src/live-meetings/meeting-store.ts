import { createHash, randomInt, randomUUID } from "node:crypto";
import type {
  InterruptCommand,
  LiveMeetingRequest,
  LiveMeetingSeat,
  LiveMeetingSeatState,
  LiveMeetingSummary,
  LiveMeetingVisualCard,
  SpeakCommand,
  TranscriptChunkPayload,
} from "@rakazo/contracts/live-meetings";
import {
  canTransitionLiveMeetingSeat,
  LIVE_MEETING_MAX_BOTS_PER_ROOM,
  LIVE_MEETING_MAX_PEOPLE_PER_ROOM,
  LiveMeetingSeatSchema,
  LiveMeetingSummarySchema,
  LiveMeetingVisualCardSchema,
  SpokenSummarySchema,
} from "@rakazo/contracts/live-meetings";
import { ClientError } from "@rakazo/core";
import type { Pool, PoolClient } from "pg";
import { readJsonColumn } from "../database/json-column.js";
import { runAsTenant } from "../database/row-security.js";
import type { MeetingActor } from "./external-identity.js";
import { checkAdmission, listEligibility, ownedBots } from "./external-identity.js";
import {
  appendTranscript,
  readTranscripts,
  requireAttendance,
  resolveTrack,
} from "./transcript-store.js";

const rooms = "torchling_governance.a_live_meetings",
  seats = "torchling_governance.a_live_meeting_seats",
  turns = "torchling_governance.a_live_meeting_turns";
const active = "state NOT IN ('left','evicted')";
type Seat = LiveMeetingSeat & {
  session: string;
  offline: boolean;
  source: string;
  epoch: number | null;
  turnId: string | null;
};
type Bot = Extract<Seat, { kind: "bot" }>;
type Room = {
  meeting: LiveMeetingSummary;
  roomName: string;
  roomSid: string | null;
  seats: Seat[];
};
type TurnInput = LiveMeetingRequest<"speak"> | LiveMeetingRequest<"publishPreview">;
type Result = { visual_card: LiveMeetingVisualCard; spoken_summary: string | null };
type Control = {
  reason: InterruptCommand["reason"];
  botId?: string;
  turnId?: string;
  userId?: string;
  participantSid?: string;
};
type Media = {
  roomSid: string;
  identity: string;
  participantSid: string;
  event: string;
  trackSid?: string;
};
const columns = `m.meeting_id AS "meetingId",m.meeting_number AS "meetingNumber",m.title,m.space_id AS "spaceId",
 m.host_user_id AS "hostUserId",m.group_id AS "groupId",m.calendar_event_id AS "calendarEventId",m.state,
 m.scheduled_at AS "scheduledAt",m.started_at AS "startedAt",m.ended_at AS "endedAt",m.minutes_file_id AS "minutesFileId",
 (SELECT count(*)::int FROM ${seats} s WHERE s.meeting_id=m.meeting_id AND s.seat_kind='human' AND ${active}) AS "humanCount",
 (SELECT count(*)::int FROM ${seats} s WHERE s.meeting_id=m.meeting_id AND s.seat_kind='bot' AND ${active}) AS "botCount"`;
const session = (a: MeetingActor) => createHash("sha256").update(a.sessionId).digest("hex");
function allow(ok: unknown, message = "无权操作本场会议"): asserts ok {
  if (!ok) throw new ClientError("FORBIDDEN", message);
}
function available(ok: unknown): asserts ok {
  if (!ok) throw new ClientError("CONFLICT", "发言已处理或当前席位正忙");
}
async function transition(tx: PoolClient, s: Seat, to: LiveMeetingSeatState) {
  available(canTransitionLiveMeetingSeat(s.state, to));
  const r = await tx.query(
    `UPDATE ${seats} SET state=$3,active_turn_id=CASE WHEN $3 IN ('listening','interrupted','evicted','left')
    THEN NULL ELSE active_turn_id END WHERE seat_id=$1 AND state=$2`,
    [s.seatId, s.state, to],
  );
  available(r.rowCount);
  s.state = to;
}
async function load(tx: PoolClient, id: string, lock = true): Promise<Room> {
  const {
    rows: [m],
  } = await tx.query(
    `SELECT ${columns},m.livekit_room_name,m.room_sid FROM ${rooms} m
    WHERE m.meeting_id::text=$1 ${lock ? "FOR UPDATE OF m" : ""}`,
    [id],
  );
  allow(m);
  const { livekit_room_name: roomName, room_sid: roomSid, ...summary } = m;
  for (const field of ["scheduledAt", "startedAt", "endedAt"])
    summary[field] = summary[field]?.toISOString() ?? null;
  const { rows } = await tx.query(
    `SELECT seat_id AS "seatId",seat_kind AS kind,display_name AS name,state,
    user_id,bot_id,brought_by_user_id,session_hash,disconnected_at,identity_source,identity_fencing_epoch,active_turn_id
    FROM ${seats} WHERE meeting_id=$1 AND ${active} ORDER BY seat_id`,
    [id],
  );
  return {
    meeting: LiveMeetingSummarySchema.parse(summary),
    roomName,
    roomSid,
    seats: rows.map((r) => {
      const seat = LiveMeetingSeatSchema.parse({
        seatId: r.seatId,
        kind: r.kind,
        name: r.name,
        state: r.state,
        ...(r.kind === "human"
          ? { userId: r.user_id }
          : { botId: r.bot_id, broughtByUserId: r.brought_by_user_id }),
      });
      return {
        ...seat,
        session: r.session_hash,
        offline: !!r.disconnected_at,
        source: r.identity_source,
        epoch: r.identity_fencing_epoch,
        turnId: r.active_turn_id,
      };
    }),
  };
}
function view(r: Room, a: MeetingActor) {
  return {
    ...r,
    seats: r.seats.map(({ session, offline, source, epoch, turnId, ...s }) => s),
    seatId:
      r.seats.find(
        (s) =>
          s.kind === "human" && s.userId === a.userId && s.session === session(a) && !s.offline,
      )?.seatId ?? null,
  };
}
function owner(r: Room, a: MeetingActor) {
  allow(
    r.meeting.state === "active" &&
      r.seats.some(
        (s) =>
          s.kind === "human" &&
          s.userId === a.userId &&
          s.session === session(a) &&
          !s.offline &&
          s.state === "listening",
      ),
    "会议已结束或主人已离线",
  );
  const bot = r.seats.find(
    (s): s is Bot => s.kind === "bot" && s.broughtByUserId === a.userId && s.session === session(a),
  );
  allow(bot, "当前助手未入会或权限已撤销");
  return bot;
}
async function addSeat(tx: PoolClient, a: MeetingActor, id: string, botId?: string) {
  const auth = botId ? await checkAdmission(tx, a, botId) : null;
  const name = botId
    ? (await ownedBots(tx, a, botId))[0]?.name
    : (await tx.query('SELECT name FROM public."user" WHERE id=$1', [a.userId])).rows[0]?.name;
  allow(name);
  const {
    rows: [row],
  } = await tx.query(
    `INSERT INTO ${seats}
    (org_id,space_id,meeting_id,seat_kind,user_id,bot_id,brought_by_user_id,display_name,session_hash,identity_source,identity_fencing_epoch)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING seat_id`,
    [
      a.orgId,
      a.spaceId,
      id,
      botId ? "bot" : "human",
      botId ? null : a.userId,
      botId,
      a.userId,
      name,
      session(a),
      auth?.source,
      auth?.epoch,
    ],
  );
  const seat = (await load(tx, id, false)).seats.find((x) => x.seatId === row.seat_id);
  allow(seat);
  await transition(tx, seat, "admitted");
  await transition(tx, seat, "listening");
}

async function release(tx: PoolClient, id: string, turnId: string, epoch: number) {
  return (
    await tx.query(
      `UPDATE ${rooms} SET speaking_bot_id=NULL,speaking_turn_id=NULL,speaking_lock_expires_at=NULL
    WHERE meeting_id=$1 AND speaking_turn_id=$2 AND speaking_fencing_epoch=$3`,
      [id, turnId, epoch],
    )
  ).rowCount;
}
async function claim(tx: PoolClient, r: Room, bot: Bot, turnId: string) {
  const id = r.meeting.meetingId;
  const {
    rows: [lock],
  } = await tx.query(
    `UPDATE ${rooms} SET speaking_bot_id=$2,speaking_turn_id=$3,
    speaking_fencing_epoch=speaking_fencing_epoch+1,speaking_lock_expires_at=clock_timestamp()+interval '90 seconds'
    WHERE meeting_id=$1 AND state='active' AND (speaking_bot_id IS NULL OR speaking_lock_expires_at<=clock_timestamp())
    RETURNING speaking_fencing_epoch::float8 AS epoch`,
    [id, bot.botId, turnId],
  );
  available(lock);
  return lock.epoch as number;
}
async function currentLock(tx: PoolClient, id: string, turnId: string) {
  const {
    rows: [lock],
  } = await tx.query(
    `SELECT speaking_fencing_epoch::float8 AS epoch FROM ${rooms}
    WHERE meeting_id=$1 AND speaking_turn_id=$2 AND speaking_lock_expires_at>clock_timestamp()`,
    [id, turnId],
  );
  return lock?.epoch as number | undefined;
}

export function createMeetingStore(
  pool: Pool,
  options: {
    maxRooms?: number;
    authorizeSource?: (
      tx: PoolClient,
      a: MeetingActor,
      source: { groupId?: string | null; calendarEventId?: string | null },
    ) => Promise<boolean>;
  } = {},
) {
  function run<T>(a: MeetingActor, fn: (tx: PoolClient) => Promise<T>) {
    return runAsTenant(a, async () => {
      const tx = await pool.connect();
      let discard = false;
      try {
        await tx.query("BEGIN");
        await tx.query("SET LOCAL ROLE rakazo_app");
        await tx.query(
          `SELECT set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),
          set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true),set_config('app.exec_bot_id','',true)`,
          [a.orgId, a.spaceId, a.userId],
        );
        allow(
          (
            await tx.query("SELECT WHERE torchling_governance.live_actor($1,$2)=$3", [
              a.orgId,
              a.spaceId,
              a.userId,
            ])
          ).rowCount,
          "已移出空间或账号已停用",
        );
        const result = await fn(tx);
        await tx.query("COMMIT");
        return result;
      } catch (e) {
        try {
          await tx.query("ROLLBACK");
        } catch (f) {
          discard = true;
          throw new AggregateError([e, f]);
        }
        if (e instanceof Error && "code" in e && e.code === "23505")
          throw new ClientError("CONFLICT", "重复请求或席位已占用");
        throw e;
      } finally {
        tx.release(discard);
      }
    });
  }
  async function source(
    tx: PoolClient,
    a: MeetingActor,
    m: { groupId?: string | null; calendarEventId?: string | null },
  ) {
    if (m.groupId || m.calendarEventId) allow(await options.authorizeSource?.(tx, a, m));
  }
  return {
    transaction: run,
    create: (a: MeetingActor, input: LiveMeetingRequest<"create">, key: string) =>
      run(a, async (tx) => {
        allow(input.spaceId === a.spaceId);
        await source(tx, a, input);
        for (let n = 0; n < 5; n++) {
          const id = randomUUID();
          const result = await tx.query(
            `INSERT INTO ${rooms}
          (org_id,space_id,meeting_id,meeting_number,host_user_id,title,group_id,calendar_event_id,scheduled_at,livekit_room_name,request_key)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(meeting_number) DO NOTHING`,
            [
              a.orgId,
              a.spaceId,
              id,
              String(randomInt(1_000_000_000)).padStart(9, "0"),
              a.userId,
              input.title,
              input.groupId,
              input.calendarEventId,
              input.scheduledAt,
              `lm-${id}`,
              key,
            ],
          );
          if (result.rowCount) return (await load(tx, id)).meeting;
        }
        throw new ClientError("CONFLICT", "会议号已占用，请重试");
      }),
    resolveNumber: (a: MeetingActor, number: string) =>
      run(a, async (tx) => {
        const {
          rows: [m],
        } = await tx.query(
          `SELECT meeting_id FROM ${rooms} WHERE meeting_number=$1 AND state<>'ended'`,
          [number],
        );
        allow(m);
        const r = await load(tx, m.meeting_id, false);
        await source(tx, a, r.meeting);
        return r.meeting;
      }),
    room: (a: MeetingActor, id: string) =>
      run(a, async (tx) => {
        const r = await load(tx, id, false);
        await source(tx, a, r.meeting);
        return view(r, a);
      }),
    eligibility: (a: MeetingActor) => run(a, (tx) => listEligibility(tx, a)),
    join: (
      a: MeetingActor,
      id: string,
      mode: "join" | "bringBot" | "renewToken",
      botId: string | undefined,
      open: (roomName: string) => Promise<string>,
    ) =>
      run(a, async (tx) => {
        const r = await load(tx, id);
        await source(tx, a, r.meeting);
        allow(r.meeting.state !== "ended");
        if (botId) await checkAdmission(tx, a, botId);
        if (r.meeting.state === "scheduled") {
          allow(
            mode === "join" &&
              (!r.meeting.scheduledAt || Date.parse(r.meeting.scheduledAt) <= Date.now()),
          );
          await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1080))", [a.spaceId]);
          const count = await tx.query(`SELECT FROM ${rooms} WHERE state='active'`);
          available((count.rowCount ?? 0) < (options.maxRooms ?? 2));
          const sid = await open(r.roomName);
          allow(sid);
          await tx.query(
            `UPDATE ${rooms} SET state='active',started_at=clock_timestamp(),room_sid=$2,stt_owner_id=$3 WHERE meeting_id=$1`,
            [id, sid, `bridge:${id}`],
          );
        }
        const human = r.seats.find((s) => s.kind === "human" && s.userId === a.userId);
        if (human) {
          allow(human.session === session(a) && !human.offline);
        } else {
          allow(mode === "join");
          available(r.meeting.humanCount < LIVE_MEETING_MAX_PEOPLE_PER_ROOM);
          await addSeat(tx, a, id);
        }
        const bot = r.seats.find(
          (s): s is Bot => s.kind === "bot" && s.broughtByUserId === a.userId,
        );
        if (bot) {
          allow(!botId || botId === bot.botId);
          await checkAdmission(tx, a, bot.botId, bot);
        } else if (botId) {
          allow(
            !(
              await tx.query(
                `SELECT FROM ${seats} WHERE meeting_id=$1 AND bot_id=$2 AND state='evicted'`,
                [id, botId],
              )
            ).rowCount,
          );
          available(r.meeting.botCount < LIVE_MEETING_MAX_BOTS_PER_ROOM);
          await addSeat(tx, a, id, botId);
        }
        return view(await load(tx, id), a);
      }),
    begin: (a: MeetingActor, id: string, input: TurnInput, issuedAt: number) =>
      run(a, async (tx) => {
        const r = await load(tx, id);
        const bot = owner(r, a);
        allow(r.roomSid);
        await checkAdmission(tx, a, bot.botId, bot);
        allow(Math.abs(Date.now() - issuedAt) <= 30000);
        // A crashed speaker may leave the unique seat occupied after expiry.
        // Retire it under the same room row lock before accepting a new turn.
        const expired = await tx.query<{ speaking_turn_id: string }>(
          `SELECT speaking_turn_id FROM ${rooms}
          WHERE meeting_id=$1 AND speaking_lock_expires_at<=clock_timestamp()`,
          [id],
        );
        const stale = expired.rows[0]?.speaking_turn_id;
        if (stale) {
          const previous = r.seats.find((s) => s.turnId === stale);
          if (previous) {
            await transition(tx, previous, "interrupted");
            await transition(tx, previous, "listening");
          }
          await tx.query(
            `UPDATE ${rooms} SET speaking_turn_id=NULL,speaking_bot_id=NULL,speaking_lock_expires_at=NULL
            WHERE meeting_id=$1 AND speaking_turn_id=$2`,
            [id, stale],
          );
        }
        available(bot.state === "listening");
        const publish = "turnId" in input;
        const turnId = publish ? input.turnId : randomUUID();
        const voice = input.deliveryMode === "voice_and_card";
        available(
          !(
            await tx.query(
              `SELECT FROM ${turns} WHERE meeting_id=$1 AND seat_id=$2 AND (idempotency_key=$3 OR publish_key=$3)`,
              [id, bot.seatId, input.idempotencyKey],
            )
          ).rowCount,
        );
        const epoch = voice ? await claim(tx, r, bot, turnId) : 0;
        await transition(tx, bot, "queued");
        await tx.query(`UPDATE ${seats} SET active_turn_id=$2 WHERE seat_id=$1`, [
          bot.seatId,
          turnId,
        ]);
        let preview: Result | undefined;
        if (publish) {
          const {
            rows: [saved],
          } = await tx.query(
            `UPDATE ${turns} SET publish_key=$5,private_only=false,delivery_mode=$6,speaking_fencing_epoch=$7
          WHERE meeting_id=$1 AND seat_id=$2 AND turn_id::text=$3 AND session_hash=$4 AND private_only AND state='ready'
          RETURNING visual_card,spoken_summary`,
            [id, bot.seatId, turnId, session(a), input.idempotencyKey, input.deliveryMode, epoch],
          );
          allow(saved);
          preview = {
            visual_card: readJsonColumn(
              LiveMeetingVisualCardSchema,
              saved.visual_card,
              { table: "a_live_meeting_turns", column: "visual_card", id: turnId },
              "reject",
            ),
            spoken_summary: SpokenSummarySchema.nullable().parse(saved.spoken_summary),
          };
        } else {
          await tx.query(
            `INSERT INTO ${turns}(org_id,space_id,meeting_id,seat_id,turn_id,owner_user_id,session_hash,
          idempotency_key,delivery_mode,private_only,speaking_fencing_epoch,state)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'inferring')`,
            [
              a.orgId,
              a.spaceId,
              id,
              bot.seatId,
              turnId,
              a.userId,
              session(a),
              input.idempotencyKey,
              input.deliveryMode,
              input.deliveryMode === "private_preview",
              epoch,
            ],
          );
        }
        if (!publish || !voice || preview?.spoken_summary === null)
          await transition(tx, bot, "inferring");
        return {
          meetingId: id,
          roomSid: r.roomSid,
          roomName: r.roomName,
          seatId: bot.seatId,
          botId: bot.botId,
          turnId,
          speakingFencingEpoch: epoch,
          preview,
        };
      }),
    ready: (a: MeetingActor, id: string, turnId: string, result: Result) =>
      run(a, async (tx) => {
        const r = await load(tx, id);
        const bot = owner(r, a);
        allow(bot.turnId === turnId);
        await checkAdmission(tx, a, bot.botId, bot);
        const {
          rows: [t],
        } = await tx.query(
          `SELECT delivery_mode,speaking_fencing_epoch::float8 AS epoch FROM ${turns}
        WHERE meeting_id=$1 AND seat_id=$2 AND turn_id=$3 AND session_hash=$4 AND state IN ('inferring','ready')`,
          [id, bot.seatId, turnId, session(a)],
        );
        allow(t);
        const summary = SpokenSummarySchema.nullable().parse(result.spoken_summary);
        const requestedVoice = t.delivery_mode === "voice_and_card";
        const voice = requestedVoice && summary !== null;
        if (requestedVoice) {
          allow((await currentLock(tx, id, turnId)) === t.epoch);
          if (!voice) available(await release(tx, id, turnId, t.epoch));
        }
        const mode = requestedVoice && !voice ? "card_only" : t.delivery_mode;
        const saved = await tx.query(
          `UPDATE ${turns} SET visual_card=$2,spoken_summary=$3,state=$4,delivery_mode=$5 WHERE turn_id=$1`,
          [
            turnId,
            LiveMeetingVisualCardSchema.parse(result.visual_card),
            summary,
            voice ? "speaking" : mode === "private_preview" ? "ready" : "completed",
            mode,
          ],
        );
        available(saved.rowCount === 1);
        await transition(tx, bot, voice ? "speaking" : "listening");
        return view(r, a);
      }),
    speech: (a: MeetingActor, input: SpeakCommand) =>
      run(a, async (tx) => {
        const r = await load(tx, input.meetingId);
        const bot = owner(r, a);
        allow(
          bot.turnId === input.turnId &&
            bot.seatId === input.seatId &&
            bot.botId === input.botId &&
            bot.state === "speaking" &&
            r.roomSid === input.roomSid &&
            (await currentLock(tx, input.meetingId, input.turnId)) === input.speakingFencingEpoch,
        );
        await checkAdmission(tx, a, bot.botId, bot);
        const {
          rows: [v],
        } = await tx.query<{ voiceId: string | null }>(
          `SELECT b."voiceId" FROM ${turns} t JOIN public.bots b ON b.id=$1
        WHERE turn_id=$2 AND state='speaking' AND NOT private_only AND spoken_summary=$3 AND speaking_fencing_epoch=$4`,
          [bot.botId, input.turnId, input.spoken_summary, input.speakingFencingEpoch],
        );
        allow(v);
        return v.voiceId;
      }),
    finish: (a: MeetingActor, id: string, turnId: string, epoch: number, ok: boolean) =>
      run(a, async (tx) => {
        const r = await load(tx, id);
        const s = r.seats.find(
          (x) =>
            x.kind === "bot" &&
            x.broughtByUserId === a.userId &&
            x.session === session(a) &&
            x.turnId === turnId,
        );
        if (!s) return;
        if (epoch && !(await release(tx, id, turnId, epoch))) return;
        await tx.query(`UPDATE ${turns} SET state=$2 WHERE turn_id=$1`, [
          turnId,
          ok ? "completed" : "interrupted",
        ]);
        if (!ok) await transition(tx, s, "interrupted");
        await transition(tx, s, "listening");
      }),
    control: (a: MeetingActor, id: string, input: Control) =>
      run(a, async (tx) => {
        const r = await load(tx, id);
        allow(r.meeting.state === "active");
        const bot = r.seats.find(
          (s): s is Bot =>
            s.kind === "bot" &&
            (input.botId
              ? s.botId === input.botId
              : s.broughtByUserId === (input.userId ?? a.userId)),
        );
        if (input.botId) allow(bot);
        const uid = bot?.broughtByUserId ?? input.userId ?? a.userId;
        const human = r.seats.find((x) => x.kind === "human" && x.userId === uid);
        allow(
          human &&
            ((a.userId === uid && human.session === session(a)) ||
              a.userId === r.meeting.hostUserId),
        );
        if (input.participantSid)
          allow(
            (
              await tx.query(`SELECT FROM ${seats} WHERE seat_id=$1 AND participant_sid=$2`, [
                human.seatId,
                input.participantSid,
              ])
            ).rowCount,
          );
        if (input.turnId) allow(bot?.turnId === input.turnId);
        let interrupt: InterruptCommand | undefined;
        if (bot?.turnId && r.roomSid) {
          const epoch = (await currentLock(tx, id, bot.turnId)) ?? 0;
          interrupt = {
            meetingId: id,
            roomSid: r.roomSid,
            botId: bot.botId,
            seatId: bot.seatId,
            turnId: bot.turnId,
            speakingFencingEpoch: epoch,
            reason: input.reason,
          };
          if (epoch) await release(tx, id, bot.turnId, epoch);
          const target = [id, bot.seatId, bot.turnId];
          const match = "meeting_id=$1 AND seat_id=$2 AND turn_id=$3";
          // Host moderation must not acquire access to private drafts. A hidden
          // draft can be cancelled at the seat without mutating the owner's row.
          const visible =
            uid === a.userId ||
            bot.state === "speaking" ||
            epoch > 0 ||
            (await tx.query(`SELECT 1 FROM ${turns} WHERE ${match}`, target)).rowCount === 1;
          if (visible) {
            const interrupted = await tx.query(
              `UPDATE ${turns} SET state='interrupted' WHERE ${match} AND state IN ('inferring','ready','speaking')`,
              target,
            );
            available(interrupted.rowCount === 1);
          }
          await transition(tx, bot, "interrupted");
          await transition(tx, bot, "listening");
        }
        if (input.reason === "owner_offline") {
          await tx.query(
            `UPDATE ${seats} SET disconnected_at=clock_timestamp(),track_sids='{}' WHERE seat_id=$1`,
            [human.seatId],
          );
        }
        if (input.reason === "owner_left") await transition(tx, human, "left");
        const evict = input.reason !== "stop" && input.reason !== "owner_offline";
        if (evict && bot)
          await transition(tx, bot, input.reason === "owner_left" ? "left" : "evicted");
        return {
          roomName: r.roomName,
          roomSid: r.roomSid,
          interrupt,
          humanSeatId: human.seatId,
          evicted: bot && evict ? { botId: bot.botId, seatId: bot.seatId } : undefined,
        };
      }),
    media: (a: MeetingActor, id: string, event: Media) =>
      run(a, async (tx) => {
        const r = await load(tx, id);
        allow(r.meeting.state === "active" && r.roomSid === event.roomSid);
        const seat = r.seats.find(
          (x) => x.kind === "human" && `human:${x.seatId}` === event.identity,
        );
        allow(seat && seat.kind === "human");
        const args = [seat.seatId, event.participantSid];
        if (event.event === "participant_joined") {
          allow(
            (
              await tx.query(
                `UPDATE ${seats} SET participant_sid=$2,heartbeat_at=clock_timestamp(),
          disconnected_at=NULL,track_sids=CASE WHEN participant_sid=$2 THEN track_sids ELSE '{}' END
          WHERE seat_id=$1 AND (disconnected_at IS NULL OR disconnected_at>clock_timestamp()-interval '15 seconds')`,
                args,
              )
            ).rowCount,
          );
        } else if (event.event === "track_published" || event.event === "track_unpublished") {
          allow(event.trackSid);
          const fn = event.event === "track_published" ? "array_append" : "array_remove";
          allow(
            (
              await tx.query(
                `UPDATE ${seats} SET track_sids=${fn}(track_sids,$3)
          WHERE seat_id=$1 AND participant_sid=$2 AND disconnected_at IS NULL`,
                [...args, event.trackSid],
              )
            ).rowCount,
          );
        } else {
          allow(
            (await tx.query(`SELECT FROM ${seats} WHERE seat_id=$1 AND participant_sid=$2`, args))
              .rowCount,
          );
        }
        return seat.userId;
      }),
    end: (a: MeetingActor, id: string) =>
      run(a, async (tx) => {
        const r = await load(tx, id);
        allow(a.userId === r.meeting.hostUserId);
        if (r.meeting.state !== "ended") {
          for (const s of r.seats) {
            if (s.turnId) await transition(tx, s, "interrupted");
            await transition(tx, s, "left");
          }
          await tx.query(
            `UPDATE ${rooms} SET state='ended',ended_at=clock_timestamp(),stt_owner_id=NULL,
          speaking_bot_id=NULL,speaking_turn_id=NULL,speaking_lock_expires_at=NULL WHERE meeting_id=$1`,
            [id],
          );
        }
        return view(await load(tx, id), a);
      }),
    transcripts: (a: MeetingActor, id: string, lastSeq: number) =>
      run(a, (tx) => readTranscripts(tx, id, lastSeq)),
    track: (
      a: MeetingActor,
      input: Pick<
        TranscriptChunkPayload,
        "meetingId" | "roomSid" | "participantIdentity" | "trackSid"
      >,
    ) => run(a, (tx) => resolveTrack(tx, input)),
    append: (a: MeetingActor, input: TranscriptChunkPayload) =>
      run(a, (tx) => appendTranscript(tx, a, input)),
    decisions: (a: MeetingActor, id: string) =>
      run(a, async (tx) => {
        await requireAttendance(tx, id);
        const { rows } = await tx.query<{
          title: string;
          decisionId: string;
          workDecisionId: string;
          summary: string;
        }>(
          `SELECT decision_id AS "decisionId",
        work_decision_id AS "workDecisionId",title,summary FROM torchling_governance.a_live_meeting_decisions WHERE meeting_id=$1`,
          [id],
        );
        return { decisions: rows };
      }),
    history: (a: MeetingActor, cursor?: string) =>
      run(a, async (tx) => {
        const { rows } = await tx.query<{ meeting_id: string }>(
          `SELECT meeting_id FROM ${rooms}
        WHERE state='ended' AND torchling_governance.live_attended(meeting_id)
        AND ($1::text IS NULL OR meeting_id::text<$1) ORDER BY meeting_id DESC LIMIT 26`,
          [cursor],
        );
        const meetings: LiveMeetingSummary[] = [];
        for (const row of rows.slice(0, 25))
          meetings.push((await load(tx, row.meeting_id, false)).meeting);
        return {
          meetings,
          nextCursor: rows.length > 25 ? (meetings.at(-1)?.meetingId ?? null) : null,
        };
      }),
    recheck: (a: MeetingActor, id: string, botId: string) =>
      run(a, async (tx) => {
        const bot = owner(await load(tx, id), a);
        allow(bot.botId === botId);
        await checkAdmission(tx, a, botId, bot);
      }),
  };
}
