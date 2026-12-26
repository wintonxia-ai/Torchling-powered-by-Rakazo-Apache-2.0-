import { randomUUID } from "node:crypto";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { digest } from "@rakazo/adapters/stage-a";
import type { LiveMeetingTranscript } from "@rakazo/contracts/live-meetings";
import { LIVE_MEETING_SKILL_ID } from "@rakazo/contracts/live-meetings";
import { ClientError, deadlineSignal } from "@rakazo/core";
import type { Pool, PoolClient } from "@rakazo/db";
import { contentEncryptionOf, runAsTenant } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { z } from "zod";
import { resolveBotExternalIdentity } from "../../../../../packages/db/src/live-meetings/external-identity.js";
import { createMeetingStore } from "../../../../../packages/db/src/live-meetings/meeting-store.js";
import { mountableBuiltinSkills } from "../../../../../packages/db/src/stage-a/composition/office-skills.prompt.js";
import type { AppEnv } from "../../env.js";
import type { RouterDeps } from "../../router.js";
import { dialogueScope } from "../../routes/torchling-dialogues/index.js";
import { send } from "../../routes/torchling-groups/messages.js";
import { authorize, lockGroup, member } from "../../routes/torchling-groups/store.js";
import type { WorkbenchRuntime } from "../../routes/torchling-workbench/index.js";
import { createSupervisionStorageExecutor } from "../../routes/torchling-workbench/supervision-storage.js";
import {
  liveGroupMessageId,
  meetingMessage,
  syncGroupCard,
} from "../live-meetings-runtime/group-card-sync.js";
import type {
  CardTransport,
  createLiveMeetingRuntime,
  LiveMeetingGrant,
  MeetingInference,
} from "../live-meetings-runtime/index.js";
import { archiveMinutes } from "../live-meetings-runtime/index.js";
import { createMediaBridge, enterpriseMeetingVoice } from "./bridge-auth.js";
import { minutesInstructions } from "./minutes.prompt.js";
import type { LiveActor, LiveMeetingDeps, RuntimeBridge } from "./routes.js";
import { createLiveKitRoomClient } from "./sfu/livekit-room-client.js";

export type MeetingEnv = Pick<
  AppEnv,
  | "livekitUrl"
  | "livekitPublicUrl"
  | "livekitApiKey"
  | "livekitApiSecret"
  | "liveMeetingBridgeUrl"
  | "liveMeetingBridgeSecret"
  | "liveMeetingMaxRooms"
>;
type Services = Pick<RouterDeps, "env" | "events" | "prisma" | "secrets">;
type Store = ReturnType<typeof createMeetingStore>;
type Factory = typeof createLiveMeetingRuntime;
const denied = () => new ClientError("FORBIDDEN", "会议权限已失效，请重新确认空间和席位。");

async function directPair(tx: PoolClient, a: LiveActor, host: string, peer: string) {
  if (!peer || peer === host || (a.userId !== host && a.userId !== peer)) throw denied();
  const { rows } = await tx.query<{ id: string; uid: string }>(
    `SELECT m.id,m."userId" AS uid FROM public.member m
     JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
     JOIN public.space_members sm ON sm."userId"=m."userId" AND sm."organizationId"=m."organizationId" AND sm."spaceId"=$2
     WHERE m."organizationId"=$1 AND m."userId" IN ($3,$4) AND m.role IN ('owner','admin','member')
     ORDER BY m.id FOR SHARE OF m,u,sm`,
    [a.orgId, a.spaceId, host, peer],
  );
  const sender = rows.find((r) => r.uid === host)?.id,
    recipient = rows.find((r) => r.uid === peer)?.id;
  if (!sender || !recipient) throw denied();
  return { sender, recipient };
}

function conversations(deps: Services) {
  async function group(tx: PoolClient, a: LiveActor, id: string, write = false) {
    const ctx = await authorize(
      tx,
      { org: a.orgId, userId: a.userId, spaceId: a.spaceId },
      contentEncryptionOf(deps.prisma)?.ring,
    );
    const g = await lockGroup(ctx, id, write);
    if (g.dissolved_at) throw denied();
    await member(ctx, g);
    return { ctx, g };
  }
  async function authorizeSource(
    tx: PoolClient,
    a: LiveActor,
    source: { groupId?: string | null; calendarEventId?: string | null; hostUserId?: string },
  ) {
    const { groupId, calendarEventId } = source;
    if (calendarEventId) {
      // Calendar IDs are opaque references, never a grant to read a calendar.
      if (groupId) return false;
      return (
        (
          await tx.query(
            "SELECT 1 FROM torchling_governance.personal_workspaces WHERE org=$1 AND uid=$2 AND space=$3",
            [a.orgId, a.userId, a.spaceId],
          )
        ).rowCount === 1
      );
    }
    if (!groupId) return true;
    if (groupId.startsWith("dm:"))
      await directPair(tx, a, source.hostUserId ?? a.userId, groupId.slice(3));
    else await group(tx, a, groupId);
    return true;
  }
  function cards(store: Store, a: LiveActor): CardTransport {
    const { orgId, spaceId } = a;
    return {
      async resolve(meetingId) {
        const { meeting } = await store.room(a, meetingId);
        const { groupId } = meeting;
        return groupId && meeting.hostUserId === a.userId
          ? {
              orgId,
              spaceId,
              meetingId,
              groupId,
              kind: groupId.startsWith("dm:") ? "direct" : "group",
            }
          : null;
      },
      async upsert(target, card) {
        const { meeting } = await store.room(a, target.meetingId);
        if (
          meeting.groupId !== target.groupId ||
          meeting.hostUserId !== a.userId ||
          (meeting.state === "ended") !== (card.type === "summary")
        )
          throw denied();
        const message = meetingMessage(meeting, card);
        const peer = target.groupId.slice(3);
        await store.transaction(a, async (tx) => {
          if (target.kind === "direct") {
            const { sender, recipient } = await directPair(tx, a, a.userId, peer);
            await tx.query(
              `INSERT INTO torchling_governance.direct_messages(org,sender,recipient,body,request_id)
              VALUES($1,$2,$3,$4,$5) ON CONFLICT(org,sender,request_id) DO NOTHING`,
              [orgId, sender, recipient, message.body, message.requestId],
            );
          } else {
            const { ctx, g } = await group(tx, a, target.groupId, true);
            const prior = await tx.query(
              "SELECT 1 FROM torchling_governance.group_readable_messages WHERE group_id=$1 AND message_id=$2",
              [target.groupId, "tlm_" + message.requestId],
            );
            if (!prior.rowCount) await send(ctx, g, message, true);
          }
        });
        if (target.kind === "direct") {
          for (const user of [a.userId, peer])
            deps.events.publishSpaceChange?.(dialogueScope(user), "directMessage");
        } else await deps.events.publishRosterChange?.({ spaceIds: [spaceId] });
      },
    };
  }
  return { authorizeSource, cards };
}

async function transcript(store: Store, a: LiveActor, id: string, signal: AbortSignal) {
  const rows: LiveMeetingTranscript[] = [];
  for (;;) {
    signal.throwIfAborted();
    const page = await store.transcripts(a, id, rows.at(-1)?.seq ?? 0);
    rows.push(...page.transcripts);
    if (!page.hasMore) return rows;
  }
}

async function runModel(
  w: WorkbenchRuntime,
  actor: LiveActor,
  botId: string,
  model: AgentRunRequest["model"],
  signal: AbortSignal,
  request: Pick<AgentRunRequest, "prompt" | "instructions" | "tools" | "executeTool">,
) {
  const runId = randomUUID();
  for await (const event of w.runtime.run(
    {
      ...request,
      history: [],
      runId,
      threadId: runId,
      botId,
      model,
      usageOperationKind: "setup",
    },
    {
      operationId: runId,
      traceId: runId,
      spaceId: actor.spaceId,
      userId: actor.userId,
      botId,
      signal,
    },
  )) {
    signal.throwIfAborted();
    if (event.type === "done" && event.text) {
      const body = event.text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
      try {
        return JSON.parse(body) as unknown;
      } catch {
        break;
      }
    }
  }
  throw new ClientError("SERVICE_UNAVAILABLE", "会议模型暂时无法生成有效结果，请稍后重试。");
}

export function meetingRuntime(
  store: Store,
  deps: Services,
  w: WorkbenchRuntime,
  factory: Factory,
  cards: (a: LiveActor) => CardTransport,
): RuntimeBridge {
  return {
    async infer(input) {
      const {
        orgId,
        spaceId,
        userId,
        sessionId,
        meetingId,
        seatId,
        botId,
        turnId,
        signal,
        deliveryMode,
      } = input;
      const a = { orgId, spaceId, userId, sessionId };
      const scope = { spaceId, userId, botId };
      const skill = mountableBuiltinSkills().find((x) => x.skill === LIVE_MEETING_SKILL_ID);
      if (!skill) throw denied();
      const { revision, body } = skill;
      const model = await w.resolveModel(scope);
      const disk = await createSupervisionStorageExecutor({
        prisma: deps.prisma,
        org: orgId,
        sessionId,
        scope,
      });
      async function resolve(): Promise<LiveMeetingGrant> {
        await store.recheck(a, meetingId, botId);
        const room = await store.room(a, meetingId);
        const seat = room.seats.find((s) => s.seatId === seatId);
        if (
          !room.seatId ||
          room.meeting.state !== "active" ||
          seat?.kind !== "bot" ||
          seat.botId !== botId ||
          seat.broughtByUserId !== userId
        )
          throw denied();
        return store.transaction(a, async (tx) => {
          const {
            rows: [grant],
          } = await tx.query<{
            role: LiveMeetingGrant["member"];
            source: LiveMeetingGrant["identitySource"];
            epoch: number | null;
          }>(
            `SELECT m.role,s.identity_source AS source,s.identity_fencing_epoch AS epoch
          FROM torchling_governance.a_live_meeting_seats s JOIN public.member m
            ON m."organizationId"=s.org_id AND m."userId"=s.brought_by_user_id
          JOIN public.session ss ON ss."userId"=m."userId" AND ss.id=$4 AND ss."expiresAt">now()
          WHERE s.meeting_id=$1 AND s.seat_id=$2 AND s.active_turn_id=$3
           AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=s.org_id)`,
            [meetingId, seatId, turnId, sessionId],
          );
          if (!grant) throw denied();
          const identity = await resolveBotExternalIdentity(tx, a, botId);
          const fileSpace = disk
            ? (
                await tx.query<NonNullable<LiveMeetingGrant["disk"]>>(
                  `SELECT e->>'id' AS id,e->>'native' AS native,e->>'kind' AS kind FROM jsonb_array_elements(
           torchling_governance.files($1,$2,'catalog_existing','{}'::jsonb)->'spaces') e
           WHERE e->>'id'=$3 AND e->>'native'=$4 AND e->>'kind' IN ('project','ai-org')`,
                  [orgId, sessionId, disk.disk, spaceId],
                )
              ).rows[0]
            : null;
          return {
            orgId,
            spaceId,
            meetingId,
            turnId,
            sessionId,
            roomState: "active",
            ownerOnline: true,
            member: grant.role,
            seat,
            identity,
            identitySource: grant.source,
            identityFencingEpoch: grant.epoch,
            skill: {
              id: LIVE_MEETING_SKILL_ID,
              active: true,
              revision,
              body,
            },
            model: {
              id: model.id,
              rev: "1",
              digest: digest([model.provider, model.id, model.connectionId ?? null]),
            },
            disk: fileSpace ?? null,
            policy: {},
            epoch: String(grant.epoch ?? 1),
          };
        });
      }
      const runtime = factory({
        target: { ...a, meetingId, seatId, botId },
        resolve,
        transcripts: () => transcript(store, a, meetingId, signal),
        infer: (stage: MeetingInference) =>
          runModel(w, a, botId, model, signal, {
            prompt: stage.latest[0]!.body,
            instructions: stage.system,
            tools: stage.tools.map((t) => ({ ...t, readOnly: true })),
            executeTool: stage.executeTool,
          }),
        async readSpace(_, read) {
          if (!disk || read.args.space !== disk.disk) throw denied();
          const result = await disk.executeTool(read.name, read.args, turnId);
          return JSON.stringify(result);
        },
        nextSeq: async () => input.nextSeq(),
        unicast: async (user, frame) => {
          if (user !== userId) throw denied();
          await input.progress(frame, true);
        },
        broadcast: (frame) => input.progress(frame, false),
        audit: (event) => getLogger().info("live meeting inference", event),
      });
      const idempotencyKey = turnId;
      return runtime.infer(
        turnId,
        deliveryMode === "private_preview"
          ? { deliveryMode, privatePrompt: input.privatePrompt, idempotencyKey }
          : { deliveryMode, idempotencyKey },
        signal,
      );
    },
    async archive({ orgId, spaceId, meetingId, hostUserId: userId, sessionId }) {
      const a = { orgId, spaceId, userId, sessionId };
      const args = [orgId, spaceId, meetingId, userId];
      await runAsTenant(a, () =>
        archiveMinutes(
          {
            source: async (_, signal) => ({
              orgId,
              room: (await store.room(a, meetingId)).meeting,
              transcripts: await transcript(store, a, meetingId, signal),
            }),
            async summarize({ transcripts, signal }) {
              if (!transcripts.length)
                return { conclusions: [], actionItems: [], openIssues: [], decisions: [] };
              const bot = await deps.prisma.bot.findFirst({
                where: { userId, spaceId, archivedAt: null, parentBotId: null },
                orderBy: [{ position: "asc" }, { id: "asc" }],
                select: { id: true },
              });
              if (!bot)
                throw new ClientError(
                  "SERVICE_UNAVAILABLE",
                  "主持人在当前空间尚未配置可生成纪要的助手。",
                );
              const model = await w.resolveModel({ userId, spaceId, botId: bot.id });
              return runModel(w, a, bot.id, model, signal, {
                instructions: minutesInstructions,
                prompt: transcripts.join("\n"),
                tools: [],
              });
            },
            transaction: (_, work) => store.transaction(a, (tx) => work(tx)),
            async lockEnded(tx) {
              const { rows } = await tx.query(
                `SELECT m.minutes_file_id AS file,
            (SELECT w.id FROM torchling_governance.work_orders w
            JOIN torchling_governance.group_conversations g
              ON (g.org,g.space_id,g.thread_id)=(w.org,w.space_id,w.thread_id)
            JOIN torchling_governance.group_readable_messages msg
              ON (msg.group_id,msg.message_id)=(g.group_id,w.message_id)
            WHERE w.org=m.org_id AND w.space_id=m.space_id AND g.group_id=m.group_id
            AND w.message_id=$5 AND msg.author_id=$4
            AND w.state IN ('open','returned') AND w.showcase_archived_at IS NULL
            AND (w.creator_id=$4 OR w.reviewer_id=$4)) AS work
            FROM torchling_governance.a_live_meetings m
            WHERE m.org_id=$1 AND m.space_id=$2 AND m.meeting_id=$3 AND m.host_user_id=$4 AND m.state='ended' FOR UPDATE OF m`,
                [...args, liveGroupMessageId(meetingId)],
              );
              if (!rows.length) throw denied();
              const { file, work } = z
                .object({ file: z.string().nullable(), work: z.uuid().nullable() })
                .parse(rows[0]);
              return {
                workItemId: work,
                receipt: file ? { minutesFileId: file, decisionCount: 0, actionCount: 0 } : null,
              };
            },
            async attach(tx, _, receipt) {
              const result = await tx.query(
                `UPDATE torchling_governance.a_live_meetings SET minutes_file_id=$5
             WHERE org_id=$1 AND space_id=$2 AND meeting_id=$3 AND host_user_id=$4 AND state='ended' AND minutes_file_id IS NULL RETURNING meeting_id`,
                [...args, receipt.minutesFileId],
              );
              if (result.rows.length !== 1) throw denied();
            },
            cards: cards(a),
          },
          { ...a, meetingId },
          deadlineSignal(80000),
        ),
      );
    },
  };
}

export function composeLiveMeetings(
  pool: Pool,
  env: MeetingEnv,
  deps: Services,
  w: WorkbenchRuntime,
  factory: Factory,
  session: LiveMeetingDeps["session"],
): LiveMeetingDeps {
  const {
    livekitUrl,
    livekitPublicUrl,
    livekitApiKey: apiKey,
    livekitApiSecret: apiSecret,
    liveMeetingBridgeUrl,
    liveMeetingBridgeSecret: bridgeSecret,
  } = env;
  if (
    !livekitUrl ||
    !livekitPublicUrl ||
    !apiKey ||
    !apiSecret ||
    !liveMeetingBridgeUrl ||
    !bridgeSecret
  )
    throw Error("Incomplete meeting configuration");
  const credentials = { apiKey, apiSecret };
  const { authorizeSource, cards } = conversations(deps);
  const store = createMeetingStore(pool, { authorizeSource, maxRooms: env.liveMeetingMaxRooms });
  const transport = (actor: LiveActor) => cards(store, actor);
  return {
    origin: new URL(deps.env.webOrigin).origin,
    session,
    credentials,
    serverUrl: livekitPublicUrl,
    store: {
      ...store,
      async join(a, id, mode, botId, open) {
        const room = await store.join(a, id, mode, botId, open);
        if (mode === "join" && room.meeting.groupId && room.meeting.hostUserId === a.userId)
          await syncGroupCard(transport(a), a.orgId, room.meeting);
        return room;
      },
    },
    sfu: createLiveKitRoomClient(livekitUrl, credentials),
    bridge: createMediaBridge(liveMeetingBridgeUrl, bridgeSecret),
    bridgeSecret,
    voice: enterpriseMeetingVoice(deps),
    runtimeBridge: meetingRuntime(store, deps, w, factory, transport),
  };
}
