import { createAiMemberBot, ensureTeamComputers } from "@rakazo/db";
import { EvolutionError } from "@rakazo/db/stage-a";
import { z } from "zod";
import { proposeTeamMember } from "../../organization/ai-team-members.js";
import { reject } from "../../torchling-customer/http.js";
import { design, family, platformCatalog } from "../catalog.js";
import type { Item } from "./data.js";
import {
  digest,
  editionDigest,
  exactRef,
  item,
  publicCatalog,
  publicPresetCatalog,
  source,
  technicalTemplate,
} from "./data.js";
import { initializeMode } from "./modes.js";
import { assignPosition, inspectPosition, reviewRuleMatched } from "./positions.js";
import type { ApplyContext, Context } from "./receipts.js";
import { bind, once, scope } from "./receipts.js";
import type { Command, Job, Persona, Target } from "./schema.js";
import { snapshot } from "./schema.js";
import {
  advance,
  blueprintFor,
  blueprintPreview,
  createOrganization,
  inspectWorkflow,
  neutral,
} from "./workflow.js";

const tenantRow = z.looseObject({
  id: z.uuid(),
  family,
  revision: z.int().positive(),
  archived: z.boolean(),
  origin: z.unknown().optional(),
  design: z.looseObject({ schemaVersion: z.number().optional() }),
});
const listing = z.object({ editable: z.boolean(), items: z.array(tenantRow) });
function enterprise(t: z.infer<typeof tenantRow>) {
  if (t.design.schemaVersion !== 2)
    return { ...t, kind: "enterprise" as const, design: design.parse(t.design) };
  const p = snapshot.parse(t.design.payload);
  const value = item(p, t.id, t.revision, "enterprise");
  if (value.family !== t.family || digest(value.design) !== digest(t.design.design))
    reject("CONFLICT");
  return { ...t, ...value };
}
export async function compatible(c: Context, modern: boolean) {
  const data = listing.parse(await c.invoke({ action: "catalog" }));
  const items = data.items.map(enterprise);
  if (!modern)
    return {
      ...data,
      items: items.map(({ id, family, revision, archived, design, origin }) => ({
        id,
        family,
        revision,
        archived,
        design,
        origin,
      })),
      platform: platformCatalog,
    };
  const withReview = <T extends { family: string; design: { body: string } }>(row: T) =>
    row.family === "norms"
      ? { ...row, reviewRuleMatched: reviewRuleMatched(c.org, row.design.body) }
      : row;
  const presets = publicPresetCatalog(data.editable);
  const enabled = process.env.TORCHLING_PUBLIC_LIBRARY_READ !== "0";
  const writes = enabled && process.env.TORCHLING_PUBLIC_LIBRARY_WRITE === "1";
  return {
    editable: data.editable,
    items: items.map(withReview),
    platform: enabled ? presets.platform.map(withReview) : [],
    edition: enabled ? source.edition : "legacy",
    digest: enabled ? digest(presets.references) : editionDigest,
    writes,
    reviewGates: process.env.TORCHLING_PUBLIC_LIBRARY_REVIEW_GATES !== "0",
  };
}
export async function guardLegacy(c: Context, id: string) {
  const row = listing.parse(await c.invoke({ action: "catalog" })).items.find((t) => t.id === id);
  if (!row || row.design.schemaVersion === 2) reject("CONFLICT");
}
async function create(
  c: ApplyContext,
  t: Extract<Target, { type: "bot" }>,
  p: Persona,
  position?: Job,
  memberRole?: Item,
) {
  const { tx, session, org, op, invoke } = c;
  const { userId, spaceId } = session.actor;
  const job = memberRole && "positioning" in memberRole.payload ? memberRole.payload : undefined;
  const request = {
    requestId: op.requestId,
    spec: { name: t.name, template: null, library: op.ref.digest, target: digest(t) },
  };
  const claim = z
    .object({ bot: z.string().optional(), team: z.uuid().nullable() })
    .parse(await invoke({ ...request, action: "reserve" }));
  if (claim.bot || claim.team !== (t.team?.id ?? null)) reject("CONFLICT");
  const base = { spaceId, userId };
  let bot: string;
  if (t.team && job) {
    const member = await createAiMemberBot(tx, spaceId, userId, {
      template: technicalTemplate(job),
      name: t.name,
    });
    if (member.role !== job.base) reject("CONFLICT");
    bot = member.bot;
    await tx.bot.update({
      where: { id: bot },
      data: { instructions: neutral, description: p.tag },
    });
  } else {
    if (t.team) reject("INVALID_REQUEST");
    bot = (
      await tx.bot.create({
        data: {
          ...base,
          name: t.name,
          instructions: neutral,
          description: p.tag,
          color: "#0e7490",
          fleetManagement: false,
          crossSpaceCommunication: false,
          dailyCheckIns: false,
          threads: { create: { ...base, isHome: true } },
        },
        select: { id: true },
      })
    ).id;
    await ensureTeamComputers(tx, org, userId, spaceId, "private", bot);
  }
  await initializeMode(c, spaceId, bot, p, t.mode, op.ref);
  await invoke({ ...request, action: "record", bot });
  if (t.team && job && memberRole) {
    const { id, revision, memberRevision } = t.team;
    const proposal = await proposeTeamMember(tx, session, {
      action: "proposeMember",
      id,
      revision,
      memberRevision,
      change: { op: "attach", bot },
    });
    await bind(c, spaceId, "bot", bot, "candidate", exactRef(memberRole), job, {
      member: { team: id, proposal: proposal.id },
      state: "pending",
    });
    return { stage: "pending", bot, proposalId: proposal.id };
  }
  if (t.position && position) {
    const target = { type: "position" as const, bot, revision: 0, supplement: position.supplement };
    const info = await inspectPosition(c, target, position, true);
    if (info.ctx || info.preview.roles?.length !== 0) reject("CONFLICT");
    return assignPosition({ ...c, op: { ...op, ref: t.position } }, target, info);
  }
  return { stage: "unassigned", bot };
}
type Operation = Exclude<Command, { action: "catalogV2" }>;
async function resolve(c: Context, op: Operation) {
  const { ref, target } = op;
  if (process.env.TORCHLING_PUBLIC_LIBRARY_READ === "0") reject("FORBIDDEN");
  if (target.type === "configure") {
    const blueprint = await blueprintFor(c, target.team);
    if (!blueprint || digest(exactRef(blueprint.original)) !== digest(ref)) reject("CONFLICT");
    return blueprint.original;
  }
  const catalog = listing.parse(await c.invoke({ action: "catalog" }));
  if (target.type === "copy" && !catalog.editable) reject("FORBIDDEN");
  const row = catalog.items.find((x) => x.id === ref.id && !x.archived);
  const sourceItem =
    ref.kind === "platform"
      ? [
          ...publicPresetCatalog(catalog.editable).platform,
          ...(op.action === "previewV2" ? publicCatalog : []),
        ].find((t) => t.id === ref.id && t.revision === ref.revision)
      : row && enterprise(row);
  if (!sourceItem || !("payload" in sourceItem)) reject("CONFLICT");
  const value = sourceItem as Item;
  if (digest(exactRef(value)) !== digest(ref)) reject("CONFLICT");
  if (ref.kind === "enterprise") {
    const [status] = await c.tx.$queryRaw<
      { enabled: boolean }[]
    >`SELECT torchling_governance.org_template_enabled(${ref.id}::uuid,${ref.family},${ref.revision}::int,NULL::text) enabled`;
    if (!status?.enabled) reject("CONFLICT");
  }
  return value;
}
async function prepare(c: Context, op: Operation) {
  const value = await resolve(c, op);
  const { target: t, ref } = op;
  const p = value.payload;
  const lock = op.action !== "previewV2";
  if (t.type === "copy") {
    const payload = snapshot.parse({
      ...p,
      ...t.edits,
      ...(t.name ? ("title" in p ? { title: t.name } : { name: t.name }) : {}),
    });
    const saved = item(payload);
    return {
      preview:
        "title" in payload
          ? { ...saved.design, reviewRuleMatched: reviewRuleMatched(c.org, payload.content) }
          : saved.design,
      apply: async ({ op }: ApplyContext) => {
        const storage = {
          ...saved.design,
          schemaVersion: 2,
          design: saved.design,
          payload,
          edition: source.edition,
        };
        if (op.action === "deriveV2" && ref.kind === "platform")
          return c.invoke({
            action: "derive",
            revision: 0,
            family: value.family,
            origin: { id: ref.id, version: ref.revision, name: value.design.name },
            design: storage,
          });
        if (op.action === "saveV2" && ref.kind === "enterprise")
          return c.invoke({
            action: "save",
            id: value.id,
            family: value.family,
            revision: value.revision,
            design: storage,
          });
        reject("INVALID_REQUEST");
      },
    };
  }
  if (t.type === "position" && "positioning" in p) {
    const info = await inspectPosition(c, t, p, lock);
    return { preview: info.preview, apply: (a: ApplyContext) => assignPosition(a, t, info) };
  }
  if (t.type === "configure" && "charter" in p) {
    const info = await inspectWorkflow(c, t, value, lock);
    return { preview: info.preview, apply: (a: ApplyContext) => advance(a, info) };
  }
  if (t.type === "team" && "charter" in p)
    return {
      preview: blueprintPreview(p, t),
      apply: (a: ApplyContext) => createOrganization(a, p, t),
    };
  if (t.type === "bot" && "portrait" in p) {
    if (t.position) {
      if (t.team || t.position.family !== "role-templates") reject("INVALID_REQUEST");
      const position = (await resolve(c, { ...op, ref: t.position })).payload;
      if (!("positioning" in position)) reject("INVALID_REQUEST");
      return {
        preview: { stage: "assigned", job: position, position: t.position },
        apply: (a: ApplyContext) => create(a, t, p, position),
      };
    }
    const memberRole = t.team
      ? publicPresetCatalog(
          listing.parse(await c.invoke({ action: "catalog" })).editable,
        ).platform.find((x) => x.teamCompatible && x.id === t.team?.position)
      : undefined;
    const job = memberRole?.payload;
    if (t.team && !job) reject("INVALID_REQUEST");
    return {
      preview: { stage: job ? "pending" : "unassigned", job: job ?? null },
      apply: (a: ApplyContext) => create(a, t, p, undefined, memberRole),
    };
  }
  reject("INVALID_REQUEST");
}
export async function libraryCommand(c: Context, op: Command) {
  try {
    if (op.action === "catalogV2") {
      const response = await compatible(c, true);
      if (op.team && "writes" in response && response.writes) {
        await scope(c);
        return { ...response, blueprint: (await blueprintFor(c, op.team))?.original };
      }
      return response;
    }
    const fingerprint = (preview: unknown) =>
      digest({
        ref: op.ref,
        target: op.target,
        preview,
        org: c.org,
        actor: c.session.actor.userId,
        space: c.session.actor.spaceId,
      });
    if (op.action === "previewV2") {
      await scope(c);
      const { preview } = await prepare(c, op);
      return { preview, previewDigest: fingerprint(preview) };
    }
    if ((op.target.type === "copy") === (op.action === "applyV2")) reject("INVALID_REQUEST");
    const ctx = { ...c, op };
    await c.invoke({ action: "catalog" });
    return await once(ctx, async () => {
      const { preview, apply } = await prepare(c, op);
      if (fingerprint(preview) !== op.previewDigest) reject("CONFLICT");
      return apply(ctx);
    });
  } catch (error) {
    if (error instanceof EvolutionError) reject(error.status === 403 ? "FORBIDDEN" : "CONFLICT");
    if (error instanceof z.ZodError) reject("INVALID_REQUEST");
    throw error;
  }
}
