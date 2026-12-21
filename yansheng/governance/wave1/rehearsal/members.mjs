import { randomUUID } from "node:crypto";
import { check } from "./clone.mjs";
import { ref } from "./prepare.mjs";

const route = "/api/v1/torchling/ai-organizations";
const confirm = route + "/member-confirmations";

export async function members(ctx, stage, delegate) {
  const { http, rpc, report, one, state } = ctx;
  const calls = () => report.httpStub.length;
  const initial = calls();
  const { id } = await http(route, {
    action: "create",
    requestId: randomUUID(),
    kind: "custom",
    name: "件数核对小组",
    charter: "接收数量问题，委派给在职成员核算，由负责人汇总。",
    members: [{ template: "BOT-002" }, { template: "BOT-005" }],
  });
  check(id, "create custom team");
  stage.team = ref(id);
  const current = async () => (await http(route)).items.find((x) => x.id === id);
  const team = await current();
  check(team?.canManageMembers === true, "owner manages private team");
  stage.canManageMembers = true;
  check(
    team.members.length === 2 && team.leader && Number.isInteger(team.memberRevision),
    "created roster",
  );
  const original = ctx.team,
    prior = state.executor;
  const other = team.members.find((x) => x.id !== team.leader);
  ctx.useSpace(team.space);
  const { threadId } = await rpc("threads.head", { botId: team.leader });
  const wrong = await rpc("threads.head", { botId: other.id });
  const before = await one(`select count(*)::int n from public.messages where "threadId"=$1`, [
    threadId,
  ]);
  const { id: proposalId } = await http(route, {
    action: "proposeMember",
    id,
    revision: team.revision,
    memberRevision: team.memberRevision,
    change: { op: "add", template: "BOT-007" },
  });
  check(proposalId, "member proposal");
  stage.proposal = ref(proposalId);
  const pending = async () =>
    (
      await http(
        confirm +
          "?leader=" +
          encodeURIComponent(team.leader) +
          "&threadId=" +
          encodeURIComponent(threadId),
      )
    ).items;
  check(
    (await pending()).some((item) => item.id === proposalId),
    "pending member receipt",
  );
  const payload = {
    proposalId,
    teamId: id,
    leader: team.leader,
    threadId,
    nonce: randomUUID(),
    confirm: true,
  };
  const reserved = "确认组织成员 " + proposalId;
  state.privateMarkers = [reserved, proposalId, payload.nonce];
  await http(
    confirm,
    { ...payload, threadId: wrong.threadId, nonce: randomUUID() },
    { status: 403 },
  );
  await rpc(
    "threads.send",
    { botId: team.leader, text: reserved, clientNonce: randomUUID() },
    { status: 400 },
  );
  const pre = await current();
  check(
    pre.memberRevision === team.memberRevision && pre.members.length === 2 && calls() === initial,
    "rejected confirmations",
  );
  const accepted = await http(confirm, payload);
  check(
    accepted.applied &&
      accepted.proposalId === proposalId &&
      accepted.auditId &&
      calls() === initial,
    "dedicated confirmation",
  );
  const repeat = await http(confirm, payload);
  check(
    repeat.auditId === accepted.auditId &&
      repeat.bot === accepted.bot &&
      repeat.memberRevision === accepted.memberRevision,
    "same nonce replays same receipt",
  );
  await http(confirm, { ...payload, nonce: randomUUID() }, { status: 409 });
  check(
    !(await pending()).some((item) => item.id === proposalId),
    "applied proposal no longer pending",
  );
  const after = await current();
  const added = after.members.filter((m) => !team.members.some((old) => old.id === m.id));
  check(
    added.length === 1 &&
      added[0].id === accepted.bot &&
      after.members.length === 3 &&
      after.memberRevision === team.memberRevision + 1 &&
      after.memberRevision === accepted.memberRevision,
    "only one member revision",
  );
  const counts = await one(
    `select
 (select count(*)::int from public.messages where "threadId"=$1) messages,
 (select count(*)::int from public.tasks where "threadId"=$1) tasks,
 (select count(*)::int from public.runs where "threadId"=$1) runs`,
    [threadId],
  );
  check(
    before.n === counts.messages && counts.tasks === 0 && counts.runs === 0 && calls() === initial,
    "business receipt without model conversation",
  );
  Object.assign(stage, {
    before: team.memberRevision,
    after: after.memberRevision,
    member: ref(accepted.bot),
    audit: ref(accepted.auditId),
    replayed: repeat.auditId === accepted.auditId,
    added: added.length,
    counts,
    confirmationCalls: calls() - initial,
  });
  ctx.team = after;
  state.executor = added[0].id;
  state.phase = "new-member";
  stage.dispatch = {};
  await delegate(ctx, stage.dispatch);
  ctx.useSpace(team.space);
  state.phase = "remove-member";
  const removalStart = calls();
  const removal = await http(route, {
    action: "proposeMember",
    id,
    revision: after.revision,
    memberRevision: after.memberRevision,
    change: { op: "remove", bot: accepted.bot },
  });
  check(removal.id, "removal proposal");
  const request = { ...payload, proposalId: removal.id, nonce: randomUUID() };
  state.privateMarkers.push(removal.id, request.nonce);
  const removed = await http(confirm, request);
  const remaining = await current();
  check(
    removed.applied &&
      removed.bot === accepted.bot &&
      remaining.members.length === 2 &&
      remaining.members.every((m) => m.id !== accepted.bot) &&
      remaining.memberRevision === after.memberRevision + 1 &&
      calls() === removalStart,
    "confirmed removal",
  );
  const access = await one(
    `select b."archivedAt" is not null as archived,
    torchling_governance.bot_access_workspace(s."organizationId",b."userId",b.id,b."spaceId") is null as unavailable
    from public.bots b join public.spaces s on s.id=b."spaceId" where b.id=$1 and s.id=$2 and b."userId"=$3`,
    [accepted.bot, team.space, ctx.uid],
  );
  check(access?.archived && access.unavailable, "removed bot inaccessible");
  stage.removal = {
    audit: ref(removed.auditId),
    after: remaining.memberRevision,
    ...access,
    confirmationCalls: calls() - removalStart,
  };
  ctx.team = remaining;
  state.removed = accepted.bot;
  state.executor = other.id;
  state.phase = "remaining-member";
  stage.remaining = {};
  await delegate(ctx, stage.remaining);
  const candidate = report.httpStub
    .slice(removalStart)
    .find((x) => x.kind === "route" && x.mode === "HANDOFF");
  stage.removal.absentFromCandidates = candidate?.removedAbsent;
  const previous = await one(
    "select count(*)::int n from torchling_governance.task_delegations where executor=$1 and initiator=$2",
    [accepted.bot, team.leader],
  );
  stage.removal.preservedDelegations = previous.n;
  check(
    candidate?.removedAbsent && previous.n === 1,
    "archived member excluded from subsequent routing",
  );
  const dispatch = report.httpStub.slice(initial);
  check(
    dispatch.length > 0 && dispatch.every((x) => x.confirmationAbsent === true),
    "no confirmation in dispatch context",
  );
  stage.checkedRequests = dispatch.length;
  ctx.team = original;
  state.executor = prior;
  ctx.useSpace(ctx.home);
}
