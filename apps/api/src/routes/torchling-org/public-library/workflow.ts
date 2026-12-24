import { assertLibrarySeat } from "@rakazo/db";
import {
  evolutionRollout,
  loadEffectivePositionSix,
  proposalInputs,
  submitEvolution,
} from "@rakazo/db/stage-a";
import { z } from "zod";
import { reject } from "../../torchling-customer/http.js";
import type { Item } from "./data.js";
import { digest, exactRef, fields, item, technicalTemplate } from "./data.js";
import { initializeMode } from "./modes.js";
import { positionInput, propose, teamContext } from "./positions.js";
import type { ApplyContext, Context } from "./receipts.js";
import { bind, scope } from "./receipts.js";
import type { Payload, Target } from "./schema.js";
import { reference, snapshot } from "./schema.js";

type Blueprint = Extract<Payload, { charter: string }>;
type Creation = Extract<Target, { type: "team" }>;
const seat = z.strictObject({
  key: z.string(),
  bot: z.string(),
  name: z.string(),
  membership: z.uuid(),
  link: z.int(),
  mode: z.string(),
});
const saved = z.strictObject({
  payload: snapshot,
  seats: z.array(seat).length(4),
  name: z.string(),
  revision: z.int(),
  memberRevision: z.int(),
});
type Seat = z.infer<typeof seat>;
export function teamInput(p: Blueprint, t: Creation, requestId: string) {
  return {
    kind: "custom" as const,
    name: t.name,
    requestId,
    charter: p.charter,
    members: p.members.map(({ position }, i) => ({
      template: technicalTemplate(position),
      name: t.members[i]!.name,
    })),
  };
}
export function workflowInput(
  p: Blueprint,
  seats: Seat[],
  team: string,
  name: string,
  version: number,
  enabled: boolean,
) {
  if (
    seats.length !== 4 ||
    new Set(seats.map((x) => x.bot)).size !== 4 ||
    new Set(seats.map((x) => x.membership)).size !== 4
  )
    reject("CONFLICT");
  const nodes = p.nodes.map(({ seat, ...node }) => {
    const owner = seats.find((s) => s.key === seat);
    if (!owner) reject("CONFLICT");
    return { ...node, assigneeBotId: owner.bot };
  });
  return proposalInputs.workflow.parse({
    mode: "update",
    workflowId: team,
    baseVersion: version,
    routeSource: "default",
    name: name + "内部交付",
    purpose: p.purpose,
    enabled,
    summary: "用已核对的四席五步分工替换初始默认流，独立复核退回后须同版复验。仅影响新单。",
    nodes,
  });
}
export const neutral = "";
// Binding and rollout are available to the application login, whereas decisions require the
// evolution login to equal session_user. Never commit a team while that boundary is split.
export function blueprintPreview(p: Blueprint, t: Creation) {
  if (
    p.nodes.length !== 5 ||
    p.nodes.map((n) => n.seat).join("") !== "ABCDA" ||
    t.members.length !== 4
  )
    reject("CONFLICT");
  return {
    name: t.name,
    stage: "preview",
    previewOnly: true,
    members: t.members,
    workflow: {
      edition: 1,
      version: 1,
      name: t.name + "内部交付",
      purpose: p.purpose,
      nodes: p.nodes.map((n) => ({
        ...n,
        assignee: t.members.find((m) => m.key === n.seat)?.name,
      })),
      reviewNodeId: p.nodes[3]!.nodeId,
    },
  };
}
export function createOrganization(_c: ApplyContext, _p: Blueprint, _t: Creation): never {
  reject("FORBIDDEN");
}
export async function assembleOrganization(c: ApplyContext, p: Blueprint, t: Creation, id: string) {
  const {
    tx,
    org,
    session: {
      actor: { userId: uid },
    },
    op,
  } = c;
  const [team] = await tx.$queryRaw<
    { space: string; leader: string; revision: number; memberRevision: number; name: string }[]
  >`SELECT space_id AS space,leader,revision,member_revision AS "memberRevision",name
 FROM torchling_governance.ai_organizations WHERE id=${id}::uuid AND org=${org} AND owner_id=${uid} AND request_id=${op.requestId}::uuid
 AND NOT is_default AND charter=${p.charter} AND EXISTS (
 SELECT FROM public.spaces s WHERE s.id=space_id AND s."organizationId"=${org} AND s.xmin=pg_current_xact_id()::xid)`;
  if (!team) reject("CONFLICT");
  const { space, leader, revision, memberRevision, name } = team;
  await scope(c, space);
  const rows = await tx.$queryRaw<
    {
      bot: string;
      membership: string;
      link: number;
      template: string;
      name: string;
      role: string;
    }[]
  >`SELECT m.bot,m.membership_instance_id AS membership,m.link_revision AS link,m.template_id AS template,b.name,pp.roles[1] AS role
 FROM torchling_governance.ai_org_members m JOIN public.bots b ON b.id=m.bot AND b."spaceId"=${space} AND b."userId"=${uid}
 JOIN torchling_governance.private_bot_positions pp ON pp.bot=m.bot AND pp.owner_id=${uid} AND pp.space_id=${space} AND cardinality(pp.roles)=1
 JOIN public.agent_imports i ON i."botId"=b.id AND i."spaceId"=${space} AND i."userId"=${uid} AND i.source='template'
 AND i.created#>>'{templateOrigin,templateId}'=m.template_id AND i.created#>>'{templateOrigin,revision}'=m.template_revision::text AND i.created#>>'{templateOrigin,role,id}'=pp.roles[1]
 WHERE m.ai_org=${id}::uuid AND m.link_space_id IS NULL AND b."archivedAt" IS NULL AND b.xmin=pg_current_xact_id()::xid AND m.xmin=pg_current_xact_id()::xid AND i.xmin=pg_current_xact_id()::xid`;
  if (rows.length !== 4) reject("CONFLICT");
  const seats: Seat[] = [];
  for (const [i, member] of t.members.entries()) {
    const { position, personality, revision: memberVersion } = p.members[i]!;
    const verified = rows.find(
      (r) =>
        r.name === member.name &&
        r.template === technicalTemplate(position) &&
        r.role === position.base,
    );
    if (!verified || (verified.bot === leader) !== (i === 0)) reject("CONFLICT");
    const { bot, membership, link } = verified;
    const mapped = seat.parse({ ...member, bot, membership, link });
    seats.push(mapped);
    await tx.bot.update({
      where: { id: bot },
      data: { description: personality.tag, instructions: neutral },
    });
    await initializeMode(
      c,
      space,
      bot,
      personality,
      member.mode,
      exactRef(item(personality, personality.id, memberVersion)),
    );
    await bind(
      c,
      space,
      "team",
      id,
      "seat/" + member.key,
      exactRef(item(position, position.id, memberVersion)),
      position,
      {
        member: mapped,
        state: "pending",
      },
    );
  }
  workflowInput(p, seats, id, name, 1, false);
  await bind(
    c,
    space,
    "team",
    id,
    "blueprint",
    op.ref,
    saved.parse({ payload: p, seats, name, revision, memberRevision }),
    { state: "pending" },
  );
  return { id, space, leader, stage: "created", seats };
}
export async function blueprintFor(c: Context, id: string) {
  const {
    tx,
    org,
    session: { actor },
  } = c;
  const [row] = await tx.$queryRaw<
    { payload_snapshot: unknown; snapshot_digest: string; template_ref: unknown }[]
  >`SELECT payload_snapshot,snapshot_digest,template_ref FROM torchling_governance.public_library_bindings
 WHERE org=${org} AND space=${actor.spaceId} AND owner_id=${actor.userId} AND object_kind='team' AND object_id=${id} AND slot='blueprint' ORDER BY revision DESC LIMIT 1`;
  if (!row) return;
  if (row.snapshot_digest !== digest(row.payload_snapshot)) reject("CONFLICT");
  const data = saved.parse(row.payload_snapshot);
  const ref = reference.parse(row.template_ref);
  if (!("charter" in data.payload)) reject("CONFLICT");
  const original = item(data.payload, ref.id, ref.revision, ref.kind);
  if (original.digest !== ref.digest) reject("CONFLICT");
  return { ...data, payload: data.payload, original };
}
export async function inspectWorkflow(
  c: Context,
  t: Extract<Target, { type: "configure" }>,
  original: Item,
  lock: boolean,
) {
  const ctx = await teamContext(c, t.team, lock);
  const { team, db, s } = ctx;
  const saved = await blueprintFor(c, t.team);
  if (
    !saved ||
    saved.original.digest !== original.digest ||
    saved.revision !== team.revision ||
    saved.memberRevision !== team.member_revision ||
    saved.name !== team.name ||
    saved.seats[0]?.bot !== team.leader
  )
    reject("CONFLICT");
  const { seats, payload: p } = saved;
  const w = (
    await db.query(
      `SELECT w.version,w.nodes,w.route_source,w.enabled,w.name,w.purpose,w.evolution_decision_id,a.charter
 FROM torchling_governance.ai_org_internal_workflows w JOIN torchling_governance.ai_organizations a ON a.id=w.team
 WHERE w.team=$1::uuid AND w.workflow_id=w.team ORDER BY w.edition DESC LIMIT 1`,
      [team.id],
    )
  ).rows[0];
  if (!w || w.route_source !== null || w.charter !== p.charter) reject("CONFLICT");
  const flow = workflowInput(p, seats, team.id, team.name, w.version, t.enabled);
  const ready =
    w.evolution_decision_id &&
    digest(w.nodes) === digest(flow.nodes) &&
    w.name === flow.name &&
    w.purpose === flow.purpose;
  if (w.version !== 1 && !ready) reject("CONFLICT");
  const base = {
    team: team.id,
    leader: team.leader,
    version: w.version,
    enabled: w.enabled,
    workflow: w.name,
    revision: team.revision,
    memberRevision: team.member_revision,
  };
  const missing: { key: string; input: ReturnType<typeof positionInput> }[] = [];
  let count = 0;
  for (const [i, member] of seats.entries()) {
    const info = await loadEffectivePositionSix(
      db,
      { ...s, botId: member.bot },
      { teamId: team.id },
    );
    const m = info.post!;
    if (
      m.membership_instance_id !== member.membership ||
      m.link_revision !== member.link ||
      m.name !== member.name ||
      m.membership_kind !== "native"
    )
      reject("CONFLICT");
    const job = p.members[i]!.position;
    if (info.profileRevision) {
      if (digest(info.previous) !== digest(fields(job))) reject("CONFLICT");
      count++;
    } else missing.push({ key: member.key, input: positionInput(member.bot, info.revision, job) });
  }
  const next = missing[0]?.input;
  const kind = next ? "position" : "workflow";
  const input = next ?? flow;
  const prior = (
    await db.query(
      `SELECT id,state,payload_json,expires_at>clock_timestamp() AS active FROM torchling_governance.a_evolution_proposals
 WHERE org=$1 AND space_id=$2 AND ai_org_id=$3::uuid AND owner_id=$4 AND kind=$5 AND ($6::text IS NULL OR payload_json->>'targetBotId'=$6) ORDER BY created_at DESC LIMIT 1`,
      [s.orgId, s.spaceId, team.id, s.userId, kind, next?.targetBotId ?? null],
    )
  ).rows[0];
  const pending = prior?.state === "pending" && prior.active;
  if (
    pending &&
    digest(prior.payload_json) !== digest(input) &&
    (next ||
      typeof prior.payload_json?.enabled !== "boolean" ||
      digest(prior.payload_json) !== digest({ ...flow, enabled: prior.payload_json.enabled }))
  )
    reject("CONFLICT");
  const stage = next ? "position" : ready && w.enabled ? "active" : ready ? "disabled" : "workflow";
  return {
    ctx,
    missing,
    flow,
    seats,
    ready: !!ready && !!w.enabled,
    kind,
    input,
    preview: {
      ...base,
      stage,
      count,
      assignee: next ? seats.find((x) => x.bot === next.targetBotId)?.name : null,
      input,
      prior: prior?.id ?? null,
      pending: pending ? prior.id : null,
    },
  };
}
export async function advance(c: ApplyContext, info: Awaited<ReturnType<typeof inspectWorkflow>>) {
  const { ctx, preview, input } = info;
  if (c.op.target.type === "configure" && c.op.target.enabled) {
    return {
      id: ctx.team.id,
      space: ctx.s.spaceId,
      leader: ctx.team.leader,
      stage: "created",
      seats: info.seats,
    };
  }
  if (preview.pending)
    return { stage: "pending", proposalId: preview.pending, leader: ctx.team.leader };
  if (preview.stage === "active") return preview;
  if (
    !("targetBotId" in input) &&
    input.enabled &&
    process.env.TORCHLING_PUBLIC_LIBRARY_REVIEW_GATES === "0"
  )
    reject("FORBIDDEN");
  const result = await propose(
    ctx,
    "targetBotId" in input ? "position" : "workflow",
    input,
    c.op.requestId,
  );
  return { stage: "pending", leader: ctx.team.leader, ...result };
}

export async function submitBlueprint(
  c: Context,
  id: string,
  requestId: string,
  ref: ApplyContext["op"]["ref"],
) {
  await scope(c);
  const saved = await blueprintFor(c, id);
  if (!saved || digest(exactRef(saved.original)) !== digest(ref)) reject("CONFLICT");
  const { ctx, missing, flow, ready, preview, seats } = await inspectWorkflow(
    c,
    { type: "configure", team: id, enabled: true },
    saved.original,
    true,
  );
  const { db, s, team, policies } = ctx;
  const result = { id, leader: team.leader, space: s.spaceId, seats };
  if (!missing.length && ready) {
    await assertLibrarySeat(db, s);
    return { active: true as const, result, workflowVersion: preview.version };
  }
  if (
    process.env.TORCHLING_PUBLIC_LIBRARY_WRITE !== "1" ||
    process.env.TORCHLING_PUBLIC_LIBRARY_REVIEW_GATES === "0"
  )
    reject("FORBIDDEN");
  const allowed = await evolutionRollout(db, s, team.id, policies);
  const proposals: { id: string; kind: "position" | "workflow"; input: object }[] = [];
  async function submit(
    kind: "position" | "workflow",
    suffix: string,
    call: string,
    input: object,
  ) {
    if (!allowed.includes(kind)) reject("FORBIDDEN");
    // A configure retry has a fresh receipt but must reuse the very same pending draft.
    const pending = (
      await db.query<{ id: string; payload_json: unknown }>(
        `SELECT id,payload_json FROM torchling_governance.a_evolution_proposals
 WHERE org=$1 AND space_id=$2 AND ai_org_id=$3::uuid AND owner_id=$4 AND kind=$5
 AND state='pending' AND expires_at>clock_timestamp() AND payload_json=$6::jsonb
 ORDER BY created_at DESC LIMIT 1`,
        [s.orgId, s.spaceId, id, s.userId, kind, JSON.stringify(input)],
      )
    ).rows[0];
    const seed = requestId + ":" + suffix;
    const hex = digest(seed);
    const key = [
      hex.slice(0, 8),
      hex.slice(8, 12),
      "8" + hex.slice(13, 16),
      "a" + hex.slice(17, 20),
      hex.slice(20, 32),
    ].join("-");
    const proposalId =
      pending?.id ??
      (
        await submitEvolution(
          ctx,
          kind,
          { ...input, idempotencyKey: key },
          "blueprint-init:" + seed,
          "public-library/" + kind,
          "public-library/" + call,
        )
      ).proposalId;
    proposals.push({ id: proposalId, kind, input });
  }
  for (const { key, input } of missing)
    await submit("position", "seat:" + key, "position/" + key, input);
  if (!ready) await submit("workflow", "workflow", "workflow", flow);
  // Only the application role may read bindings. Pin these immutable rows across the role switch.
  const bindings = (
    await db.query(
      `SELECT org,space,owner_id,object_kind,object_id,slot,revision,membership_ref,payload_snapshot,snapshot_digest
 FROM torchling_governance.public_library_bindings WHERE org=$1 AND space=$2 AND owner_id=$3 AND object_kind='team'
 AND object_id=$4 AND (slot='blueprint' OR slot LIKE 'seat/%') ORDER BY slot,revision DESC`,
      [s.orgId, s.spaceId, s.userId, id],
    )
  ).rows;
  if (
    bindings.length !== 5 ||
    bindings.some((b) => digest(b.payload_snapshot) !== b.snapshot_digest)
  )
    reject("CONFLICT");
  return {
    active: false as const,
    result,
    proposals,
    bindings,
    s,
    team,
    policies,
    session: c.session,
  };
}
