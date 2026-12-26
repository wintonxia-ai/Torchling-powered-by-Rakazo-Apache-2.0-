import {
  BOT_MESSAGE_MAX_HOPS,
  classifyProactiveTier,
  effectiveProactiveLimits,
  isQuietHours,
  nextBriefingWindow,
  proactiveDay,
} from "@rakazo/core";
import type { PoolClient } from "@rakazo/db";
import type { Notice, ProactiveActor } from "./proactive-store.js";
import {
  dailyCount,
  enqueueNotice,
  insertRoutineOffer,
  lockProactive,
  markDispatched,
  monthlyUsage,
  orgPolicy,
  proactiveReady,
  userSettings,
} from "./proactive-store.js";

// Worker entry points take the caller's system transaction. Never elevate a
// tenant connection. The dispatch callback persists the alert in this same tx.
export type ImmediateDelivery = (
  tx: PoolClient,
  alert: Notice & { id: string; userId: string; exitBotId: string; exitSpaceId: string },
) => Promise<void>;

export async function resolveProactiveExit(tx: PoolClient, a: ProactiveActor) {
  // visible_workspaces derives "shared"/"project" from ownership. Only an
  // actual personal home or an owned, active AI team can be a private source.
  const {
    rows: [row],
  } = await tx.query<{
    main: string | null;
    home: string;
    leader: string | null;
    leader_name: string | null;
    team: string | null;
    timezone: string | null;
    private_source: boolean;
  }>(
    `SELECT main.id AS main,h.space AS home,leader.id AS leader,leader.name AS leader_name,t.name AS team,u.timezone,
    (h.space=s.id OR leader.id IS NOT NULL) AND
    NOT EXISTS(SELECT FROM torchling_governance.public_bot_resource_spaces p
      WHERE p.org=$1 AND (p.bot=b.id OR p.space=s.id)) AND
    NOT torchling_governance.proactive_linked_bot($1,b.id) AS private_source
 FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=$1
 JOIN public.member m ON m."organizationId"=$1 AND m."userId"=$2 AND m.role IN ('admin','owner','member')
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN torchling_governance.personal_workspaces h ON h.org=$1 AND h.uid=$2
 LEFT JOIN public.bots main ON main.id=h.main_bot AND main."spaceId"=h.space AND main."archivedAt" IS NULL
 LEFT JOIN torchling_governance.ai_organizations t ON t.org=$1 AND t.owner_id=$2 AND t.space_id=s.id
   AND t.archived_at IS NULL AND t.paused_at IS NULL AND (t.leader=b.id OR EXISTS(
   SELECT FROM torchling_governance.ai_org_members am WHERE am.ai_org=t.id AND am.bot=b.id))
 LEFT JOIN public.bots leader ON leader.id=t.leader AND leader."spaceId"=s.id AND leader."archivedAt" IS NULL
 WHERE b.id=$4 AND s.id=$3 AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 AND public.app_rls_bypass()`,
    [a.org, a.userId, a.spaceId, a.sourceBotId],
  );
  return row;
}

async function context(tx: PoolClient, a: ProactiveActor) {
  if (!(await proactiveReady(tx))) return null;
  await lockProactive(tx, a);
  const exit = await resolveProactiveExit(tx, a);
  if (!exit?.private_source) return null;
  const policy = await orgPolicy(tx, a.org);
  const settings = await userSettings(tx, a, policy);
  const limits = effectiveProactiveLimits(settings, policy);
  return { exit, policy, settings, limits };
}

export async function admitProactiveRun(
  tx: PoolClient,
  a: ProactiveActor & {
    trigger: "user" | "routine" | "strategic-initiative" | "stale_task" | "wave5_deadline";
    now?: Date;
    refId?: string;
    refKind?: string;
  },
) {
  if (a.trigger === "user") return { admitted: true } as const;
  const now = a.now ?? new Date();
  const state = await context(tx, a);
  // Without durable counters we cannot prove headroom. Stay silent before SQL 59.
  if (!state) return { admitted: false, reason: "proactive_unavailable" } as const;
  const { exit, policy, settings, limits } = state;
  // One receipt per affected item, bot and local day. A single monthly budget
  // notice cannot stand in for the individual decisions the evaluator needs.
  async function receipt(
    reason: "suppressed_daily_cap" | "suppressed_proactive_budget" | "quiet_hours",
  ) {
    if (!a.refId) return;
    const source =
      a.trigger === "wave5_deadline"
        ? "wave5_deadline"
        : a.trigger === "routine"
          ? "routine_digest"
          : "stale_task";
    const dedupeKey = JSON.stringify([
      "brake",
      reason,
      proactiveDay(now, exit.timezone).day,
      a.sourceBotId,
      a.refKind,
      a.refId,
    ]);
    await enqueueNotice(
      tx,
      a,
      { source, dedupeKey, title: "", refKind: a.refKind ?? "run", refId: a.refId },
      { tier: "L0", exit: exit.main, reason, now, release: null },
    );
  }
  if (isQuietHours(now, exit.timezone, settings)) {
    await receipt("quiet_hours");
    return { admitted: false, reason: "quiet_hours" } as const;
  }
  const usage = await monthlyUsage(tx, a, now);
  if (!usage.org) throw new Error("Worker requires organization usage");
  if (
    usage.org.costCny >= policy.monthlyProactiveCapCny ||
    usage.org.tokens >= policy.monthlyProactiveTokenCap ||
    usage.user.costCny >= limits.monthlyProactiveCapCny ||
    usage.user.tokens >= limits.monthlyProactiveTokenCap
  ) {
    await receipt("suppressed_proactive_budget");
    const release =
      exit.main && limits.botDailyProactiveCap > 0
        ? nextBriefingWindow(now, exit.timezone, settings)
        : null;
    await enqueueNotice(
      tx,
      a,
      {
        source: "budget_notice",
        dedupeKey: `budget:${usage.month}`,
        title: "本月主动巡检预算已达上限，已自动切换静默模式，不影响你的正常对话",
      },
      { tier: "L1", exit: exit.main, reason: "suppressed_proactive_budget", now, release },
    );
    return { admitted: false, reason: "proactive_budget_exhausted" } as const;
  }
  if ((await dailyCount(tx, a, now, exit.timezone)) >= limits.botDailyProactiveCap) {
    await receipt("suppressed_daily_cap");
    return { admitted: false, reason: "suppressed_daily_cap" } as const;
  }
  return { admitted: true } as const;
}

export async function gateProactiveDelivery(
  tx: PoolClient,
  a: ProactiveActor & Notice & { now?: Date; snoozedUntil?: Date; text?: string },
  dispatch?: ImmediateDelivery,
) {
  const tier = classifyProactiveTier(a.source, a.text ?? a.title);
  if (tier === "L0") return { tier, reason: "silent" } as const;
  const now = a.now ?? new Date();
  const state = await context(tx, a);
  if (!state) return { tier: "L0", reason: "proactive_unavailable" } as const;
  const { exit, settings, limits } = state;
  if (tier === "L2") {
    const bot = exit.leader ?? exit.main;
    const send = bot && !(a.snoozedUntil && a.snoozedUntil > now);
    if (send && !dispatch)
      throw new Error("Immediate delivery requires a transactional dispatcher");
    const notice = {
      ...a,
      title: exit.team ? `【${exit.team} · 负责人 ${exit.leader_name} 转呈】${a.title}` : a.title,
    };
    const id = await enqueueNotice(tx, a, notice, {
      tier,
      exit: bot,
      now,
      release: send ? now : null,
      reason: send ? "immediate" : bot ? "snoozed" : "missing_exit",
    });
    if (!id) return { tier: "L0", reason: "duplicate" } as const;
    if (!send || !bot || !dispatch)
      return { tier: "L0", reason: bot ? "snoozed" : "missing_exit" } as const;
    await dispatch(tx, {
      ...notice,
      id,
      exitBotId: bot,
      exitSpaceId: exit.leader ? a.spaceId : exit.home,
    });
    await markDispatched(tx, [id], now);
    return { tier, id, reason: "dispatched" } as const;
  }
  const capped = (await dailyCount(tx, a, now, exit.timezone)) >= limits.botDailyProactiveCap;
  const release = !capped && exit.main ? nextBriefingWindow(now, exit.timezone, settings) : null;
  const reason = capped
    ? "suppressed_daily_cap"
    : !exit.main
      ? "missing_exit"
      : !release
        ? "digest_muted"
        : isQuietHours(now, exit.timezone, settings)
          ? "buffered_quiet_hours"
          : "queued_digest";
  const id = await enqueueNotice(
    tx,
    a,
    { ...a, title: exit.team ? `【${exit.team}】${a.title}` : a.title },
    { tier, reason, exit: exit.main, release, now },
  );
  if (!id) return { tier: "L0", reason: "duplicate" } as const;
  return { tier: release ? tier : "L0", reason, id, release } as const;
}

export function escalateHopExhausted(
  tx: PoolClient,
  a: ProactiveActor & { chainId: string; now?: Date; snoozedUntil?: Date },
  dispatch: ImmediateDelivery,
) {
  return gateProactiveDelivery(
    tx,
    {
      ...a,
      source: "hop_exhausted_l2",
      dedupeKey: `hop:${a.chainId}`,
      refKind: "run",
      refId: a.chainId,
      title: `内部协作已连续流转 ${BOT_MESSAGE_MAX_HOPS} 轮尚未收敛，已自动暂停，请您介入拍板下一步`,
    },
    dispatch,
  );
}

export async function recordRoutineOffer(
  tx: PoolClient,
  a: ProactiveActor & { patternHash: string },
) {
  const state = await context(tx, a);
  if (!state?.settings.routineOfferEnabled || state.exit.leader) return false;
  return insertRoutineOffer(tx, a, a.patternHash);
}

export const proactiveGate = {
  admitProactiveRun,
  gateProactiveDelivery,
  resolveProactiveExit,
  escalateHopExhausted,
  recordRoutineOffer,
};
