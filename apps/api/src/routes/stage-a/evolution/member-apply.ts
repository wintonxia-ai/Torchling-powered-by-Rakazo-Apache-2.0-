import { enqueueBotTorchLinkLifecycle } from "@rakazo/db";
import {
  drift,
  EvolutionError,
  evolutionDigest,
  loadEffectivePositionSix,
  memberFacts,
  proposalInputs,
  publishPosition,
} from "@rakazo/db/stage-a";
import {
  applyMember,
  proposeTeamMember,
  validateMemberTemplate,
} from "../../organization/ai-team-members.js";
import type { Apply, Prepared } from "./schemas.js";

export async function prepareMember(c: Apply): Promise<Prepared> {
  const { team, s, tx, session, row } = c;
  const p = proposalInputs.member_bot.parse(row.payload_json);
  const diff = c.plan.result.diff;
  if (diff.kind !== "member_bot" || diff.targetOrganization.currentMemberCount >= 16) throw drift();
  const template = validateMemberTemplate(diff.templateId, diff.botName);
  if (template.version !== diff.templateVersion || template.role !== diff.roleId) throw drift();
  const before = await tx.bot.count({ where: { spaceId: s.spaceId, userId: s.userId } });
  const proposal = await proposeTeamMember(tx, session, {
    action: "proposeMember",
    id: team.id,
    revision: team.revision,
    memberRevision: team.member_revision,
    change:
      p.mode === "add"
        ? { op: "add", template: p.templateId, name: p.name }
        : { op: "attach", bot: p.existingBotId },
  });
  const applied = await applyMember(tx, session, s.orgId, {
    teamId: team.id,
    proposalId: proposal.id,
    nonce: c.requestId,
    leader: team.leader,
    threadId: team.thread,
    confirm: true,
  });
  if (p.mode === "add")
    await enqueueBotTorchLinkLifecycle(tx, {
      orgId: s.orgId,
      spaceId: s.spaceId,
      userId: s.userId,
      botId: applied.bot,
      action: "create",
    });
  const members = await memberFacts(c);
  const actual = members.find((x) => x.bot === applied.bot);
  const after = await tx.bot.count({ where: { spaceId: s.spaceId, userId: s.userId } });
  if (
    !actual ||
    after - before !== (p.mode === "add" ? 1 : 0) ||
    members.length !== diff.targetOrganization.currentMemberCount + 1 ||
    actual.link_space_id ||
    actual.template?.templateId !== template.template ||
    actual.template.revision !== template.version ||
    evolutionDigest(actual.flags) !== evolutionDigest(diff.flags) ||
    (p.mode === "attach" && p.existingBotId !== actual.bot) ||
    (p.mode === "add" &&
      (actual.apps !== 0 ||
        actual.drive ||
        actual.flags.fleetManagement ||
        actual.flags.dailyCheckIns ||
        actual.flags.crossSpaceCommunication))
  )
    throw new EvolutionError(409, "PERMISSION_DRIFT", "实际权限与提案不符。");
  const target = { ...s, botId: applied.bot };
  const position = await loadEffectivePositionSix(c.db, target, {
    confirmation: true,
    teamId: team.id,
    changes: p.initialDuties ? { responsibilities: [p.initialDuties] } : undefined,
  });
  return {
    resultRef: "bot:" + applied.bot,
    rollbackRevision: String(team.member_revision),
    readback: {
      botId: applied.bot,
      teamId: team.id,
      revision: applied.revision,
      memberRevision: applied.memberRevision,
      mode: p.mode,
      roleId: template.role,
      flags: actual.flags,
      actualTools: diff.actualTools,
      dataAccessScope: diff.dataAccessScope,
      modelCostBoundary: diff.modelCostBoundary,
    },
    publish: () => publishPosition(c.db, target, row.id, position),
  };
}
