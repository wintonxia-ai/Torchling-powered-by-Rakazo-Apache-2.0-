import { randomUUID } from "node:crypto";
import { check, org } from "../rehearsal/clone.mjs";

const path = "/api/v1/torchling/ai-organizations";
export async function members(ctx, hit, id) {
  const load = async () => (await hit("team-reopen", path)).value?.items?.find((t) => t.id === id);
  let team = await load();
  if (!team) return;
  ctx.useSpace(team.space);
  try {
    const thread = await ctx.one(
      `SELECT id FROM public.threads WHERE "botId"=$1 AND "spaceId"=$2 AND "userId"=$3`,
      [team.leader, team.space, ctx.uid],
    );
    check(thread?.id, "leader thread");
    const change = async (change) => {
      const { value } = await hit(`propose-${change.op}`, path, {
        action: "proposeMember",
        id,
        revision: team.revision,
        memberRevision: team.memberRevision,
        change,
      });
      if (!value?.id) return;
      const cmd = {
        teamId: id,
        proposalId: value.id,
        nonce: randomUUID(),
        confirm: true,
        leader: team.leader,
        threadId: thread.id,
      };
      const { row, value: receipt } = await hit(
        `confirm-${change.op}`,
        `${path}/member-confirmations`,
        cmd,
      );
      if (!receipt?.applied) return;
      const was = team;
      team = await load();
      row.persisted =
        team.memberRevision === receipt.memberRevision && team.memberRevision > was.memberRevision;
      const repeat = await hit(`retry-${change.op}`, `${path}/member-confirmations`, cmd);
      repeat.row.sameReceipt = repeat.value?.auditId === receipt.auditId;
      return { row, was };
    };
    const added = await change({ op: "add", template: "BOT-007" });
    if (!added) return;
    const bot = team.members.find((m) => !added.was.members.some((x) => x.id === m.id))?.id;
    if (!bot) {
      added.row.persisted = false;
      return;
    }
    const position = await hit(
      "team-position",
      `/api/v1/torchling/positions?bot=${encodeURIComponent(bot)}`,
    );
    if (Number.isInteger(position.value?.revision)) {
      const assigned = await change({
        op: "assign",
        bot,
        roles: ["ROLE-002"],
        positionRevision: position.value.revision,
      });
      if (assigned)
        assigned.row.persisted &&=
          (
            await ctx.one(
              `SELECT roles=ARRAY['ROLE-002']::text[] AS ok FROM torchling_governance.private_bot_positions WHERE bot=$1 AND owner_id=$2 AND space_id=$3`,
              [bot, ctx.uid, team.space],
            )
          )?.ok === true;
    }
    const removed = await change({ op: "remove", bot });
    if (removed)
      removed.row.persisted &&=
        !team.members.some((m) => m.id === bot) &&
        (
          await ctx.one(
            `SELECT b."archivedAt" IS NOT NULL AS ok FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" WHERE b.id=$1 AND b."userId"=$2 AND s."organizationId"=$3`,
            [bot, ctx.uid, org],
          )
        )?.ok === true;
  } finally {
    ctx.useSpace(ctx.home);
  }
}
export async function usage(ctx, hit, phase) {
  const kinds = ["private", "shared", "project", "ai-organization", "project"];
  const spaces = ctx.menu.spaces;
  const lines = [761, 762, 763, 764, 765];
  if (phase === "original")
    check(
      (await ctx.one("SELECT NOT EXISTS(SELECT FROM public.usage_records) AS ok")).ok,
      "usage empty baseline",
    );
  for (const [i, kind] of kinds.entries()) {
    const target = spaces.filter((s) => s.kind === kind).sort((a, b) => a.id.localeCompare(b.id))[
      i === 4 ? 1 : 0
    ];
    check(target, "usage space");
    const count = 101 + i;
    if (phase === "original")
      await ctx.db.query(
        `INSERT INTO public.usage_records(id,"spaceId","userId",provider,model,"inputTokens","outputTokens","totalTokens","costUsd") VALUES ($1,$2,$3,'r13-local','r13',$4,1,$5,0.01)`,
        [randomUUID(), target.id, ctx.uid, count - 1, count],
      );
    const { row, value } = await hit(`usage-${lines[i]}`, "/rpc/usage/breakdown", {
      range: "30d",
      spaceId: target.id,
    });
    row.kind = kind;
    if (value) row.matches = value.totals.totalTokens === count && value.totals.modelCalls === 1;
  }
}
