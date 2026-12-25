import { z } from "zod";
import { family } from "../catalog.js";

export const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((x) => !x.includes("\0"));
export const mode = z.enum(["极速出稿", "日常均衡", "严谨复核", "团队协同"]);
const level = z.literal([0, 25, 50, 75, 100]);
const lines = z.array(text(400)).min(1).max(20);
const keys = z.enum(["A", "B", "C", "D"]);
const jobId = z.string().regex(/^J(?:0[1-9]|[1-9]\d)$/);
const styleId = z.string().regex(/^P0[1-7]$/);
const unique = (a: string[]) => new Set(a).size === a.length;
export const persona = z.strictObject({
  id: styleId,
  name: text(80),
  tag: text(400),
  portrait: text(16000),
  communication: text(400),
  strength: text(400),
  avoid: text(400),
  recommend: z.array(jobId).min(1).refine(unique),
  modes: z.record(mode, z.array(level).length(6)),
});
export const job = z.strictObject({
  id: jobId,
  name: text(80),
  base: z.enum([
    "ROLE-002",
    "ROLE-003",
    "ROLE-004",
    "ROLE-005",
    "ROLE-006",
    "ROLE-007",
    "ROLE-008",
    "ROLE-009",
    "ROLE-010",
    "ROLE-012",
    "ROLE-015",
  ]),
  positioning: text(400),
  responsibilities: lines,
  boundaries: lines,
  acceptanceCriteria: lines,
  recommendedSkillIds: z
    .array(z.string().regex(/^SK-\d{3}$/))
    .min(1)
    .refine(unique),
  supplement: z
    .string()
    .trim()
    .max(2000)
    .refine((x) => !x.includes("\0")),
});
export const organization = z
  .strictObject({
    id: z.string().regex(/^O(?:0[1-9]|1[0-9])$/),
    name: text(60),
    purpose: text(400),
    charter: text(4000),
    seats: z
      .array(
        z.strictObject({
          key: keys,
          positionId: jobId,
          personaId: styleId,
          displayName: text(60).optional(),
        }),
      )
      .length(4),
    nodes: z
      .array(
        z.strictObject({
          nodeId: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/),
          name: text(60),
          seat: keys,
          entry: text(400),
          duty: text(400),
          handoff: text(400),
        }),
      )
      .length(5),
  })
  .refine(
    (o) =>
      o.seats.map((s) => s.key).join("") === "ABCD" &&
      o.nodes.map((n) => n.seat).join("") === "ABCDA" &&
      unique(o.nodes.map((n) => n.nodeId)) &&
      unique(o.seats.map((s) => s.positionId)) &&
      o.charter.length + 2 + o.purpose.length <= 4000,
  );
const norm = z.strictObject({
  id: z.enum(["N00", "N01", "N02"]),
  title: text(80),
  category: text(80),
  scope: text(500),
  content: text(32000),
});
export const library = z
  .strictObject({
    edition: z.literal("TL-PUBLIC-2"),
    revision: z.literal(1),
    axes: z.tuple([
      z.literal("exploration"),
      z.literal("focus"),
      z.literal("action"),
      z.literal("verification"),
      z.literal("caution"),
      z.literal("collaboration"),
    ]),
    defaultMode: z.literal("日常均衡"),
    skillNames: z.record(
      z.enum([
        "SK-103",
        "SK-104",
        "SK-105",
        "SK-301",
        "SK-302",
        "SK-303",
        "SK-304",
        "SK-001",
        "SK-002",
        "SK-003",
        "SK-004",
        "SK-005",
      ]),
      text(100),
    ),
    families: z.strictObject({
      "bot-templates": z.array(persona).length(7),
      "role-templates": z.array(job).length(10),
      "ai-org-templates": z.array(organization).length(5),
      norms: z.array(norm).length(2),
    }),
  })
  .refine(({ families: f, skillNames }) => {
    const all = Object.values(f).flat();
    return (
      unique(all.map((t) => t.id)) &&
      unique(all.map((t) => ("title" in t ? t.title : t.name))) &&
      f["role-templates"].every((j) =>
        j.recommendedSkillIds.every((id) => Object.hasOwn(skillNames, id)),
      ) &&
      unique(f["ai-org-templates"].flatMap((o) => o.nodes.map((n) => n.nodeId)))
    );
  });
export type Persona = z.infer<typeof persona>;
export type Job = z.infer<typeof job>;
export type Organization = z.infer<typeof organization>;
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const snapshot = z.union([
  persona,
  job,
  norm,
  organization.safeExtend({
    members: z
      .array(
        z.strictObject({
          position: job,
          personality: persona,
          revision: z.int().positive(),
          positionDigest: hash,
          personaDigest: hash,
        }),
      )
      .length(4),
  }),
]);
export type Payload = z.infer<typeof snapshot>;
const revision = z.int().positive().max(2147483646);
export const reference = z
  .strictObject({
    kind: z.enum(["platform", "enterprise"]),
    family,
    id: text(80),
    revision,
    edition: z.literal("TL-PUBLIC-2"),
    digest: hash,
  })
  .refine((x) => x.kind === "platform" || z.uuid().safeParse(x.id).success);
const name = text(80).refine((x) => !/[\r\n]/.test(x));
const destination = z.discriminatedUnion("type", [
  z
    .strictObject({
      type: z.literal("bot"),
      name,
      mode,
      position: reference.refine((r) => r.family === "role-templates").optional(),
      team: z
        .strictObject({ id: z.uuid(), revision, memberRevision: revision, position: jobId })
        .optional(),
    })
    .refine((t) => !(t.position && t.team)),
  z.strictObject({
    type: z.literal("team"),
    name: text(60),
    members: z
      .array(z.strictObject({ key: keys, name, mode }))
      .length(4)
      .refine(
        (m) =>
          m.map((x) => x.key).join("") === "ABCD" &&
          unique(m.map((x) => x.name.normalize("NFKC").toLowerCase())),
      ),
  }),
  z.strictObject({
    type: z.literal("position"),
    bot: text(180),
    revision: z.int().nonnegative(),
    supplement: job.shape.supplement,
  }),
  z.strictObject({
    type: z.literal("copy"),
    name: name.optional(),
    edits: z
      .union([
        persona.pick({
          portrait: true,
          tag: true,
          communication: true,
          strength: true,
          avoid: true,
        }),
        job.pick({
          positioning: true,
          responsibilities: true,
          boundaries: true,
          acceptanceCriteria: true,
          supplement: true,
        }),
        z.strictObject({ charter: text(4000), purpose: text(400) }),
        norm.pick({ scope: true, content: true }),
      ])
      .optional(),
  }),
  z.strictObject({ type: z.literal("configure"), team: z.uuid(), enabled: z.boolean() }),
]);
const operation = { ref: reference, target: destination };
export const v2 = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("catalogV2"), team: z.uuid().optional() }),
  z.strictObject({ action: z.literal("previewV2"), ...operation }),
  z.strictObject({
    action: z.enum(["applyV2", "deriveV2", "saveV2"]),
    ...operation,
    requestId: z.uuid(),
    previewDigest: hash,
    confirm: z.literal(true),
  }),
]);
export type Command = z.infer<typeof v2>;
export type Target = z.infer<typeof destination>;
export type Ref = z.infer<typeof reference>;
