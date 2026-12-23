import { publicJobRoles } from "@rakazo/core";
import { canonicalHash, measurePosition } from "@rakazo/db";
import type { Design } from "../catalog.js";
import { design, presetCatalog } from "../catalog.js";
import raw from "./data.json" with { type: "json" };
import type { Job, Payload, Ref } from "./schema.js";
import { library, snapshot } from "./schema.js";

export const digest = canonicalHash;
export const source = library.parse(raw);
export const jobs = source.families["role-templates"];
const adapters = publicJobRoles;
export function technicalTemplate(j: Job) {
  if (adapters[j.id] !== j.base) throw Error("岗位适配码不匹配");
  return j.base.replace(/^ROLE-/, "BOT-");
}
export function fields(j: Job) {
  const { positioning, responsibilities, boundaries, acceptanceCriteria, supplement } = j;
  return { positioning, responsibilities, boundaries, acceptanceCriteria, supplement };
}
export function project(payload: Payload): Design {
  const p = snapshot.parse(payload);
  const template = { members: [], base: p.id };
  if ("portrait" in p)
    return design.parse({ ...template, name: p.name, body: p.portrait, notes: p.tag });
  if ("title" in p)
    return design.parse({ ...template, name: p.title, body: p.content, notes: p.scope });
  if ("positioning" in p) {
    technicalTemplate(p);
    measurePosition(
      [p.positioning, p.responsibilities, p.boundaries, p.acceptanceCriteria, [], p.supplement],
      8192,
    );
    const body = [p.positioning, ...p.responsibilities, ...p.acceptanceCriteria].join("\n");
    if (body.length > 1500) throw Error("岗位正文超出 1500 字");
    return design.parse({
      ...template,
      name: p.name,
      base: p.base,
      body,
      notes: p.boundaries.join("\n"),
    });
  }
  return design.parse({
    base: p.id,
    name: p.name,
    body: p.charter,
    notes: p.purpose,
    members: p.members.map(
      ({ position, personality, revision, positionDigest, personaDigest }, i) => {
        if (
          item(position, position.id, revision).digest !== positionDigest ||
          item(personality, personality.id, revision).digest !== personaDigest
        )
          throw Error("席位引用摘要不匹配");
        if (position.id !== p.seats[i]?.positionId || personality.id !== p.seats[i]?.personaId)
          throw Error("席位不匹配");
        return {
          name: p.seats[i]?.displayName ?? position.name,
          template: technicalTemplate(position),
        };
      },
    ),
  });
}
export function item(
  payload: Payload,
  id = payload.id,
  revision: number = source.revision,
  kind: Ref["kind"] = "platform",
) {
  const family: Ref["family"] =
    "portrait" in payload
      ? "bot-templates"
      : "title" in payload
        ? "norms"
        : "charter" in payload
          ? "ai-org-templates"
          : "role-templates";
  const value = {
    id,
    revision,
    kind,
    family,
    edition: source.edition,
    design: project(payload),
    payload,
  };
  return { ...value, digest: digest(value) };
}
export type Item = ReturnType<typeof item>;
const personas = source.families["bot-templates"];
export const publicCatalog: readonly Item[] = Object.freeze([
  ...personas.map((p) => item(p)),
  ...jobs.map((j) => item(j)),
  ...source.families["ai-org-templates"].map((o) =>
    item({
      ...o,
      members: o.seats.map((s) => {
        const position = jobs.find((j) => j.id === s.positionId)!;
        const personality = personas.find((p) => p.id === s.personaId)!;
        return {
          position,
          personality,
          revision: source.revision,
          positionDigest: item(position).digest,
          personaDigest: item(personality).digest,
        };
      }),
    }),
  ),
  ...source.families.norms.map((n) => item(n)),
]);
export function exactRef({ id, kind, family, revision, edition, digest }: Item): Ref {
  return { id, kind, family, revision, edition, digest };
}
export const editionDigest = digest(publicCatalog.map((t) => t.digest));

/** Keep signed payloads and the edition digest unchanged when grouping the picker. */
export function publicPresetCatalog(admin: boolean) {
  const directory = presetCatalog(admin);
  const visible = new Set(
    [
      ...directory.roles,
      ...directory.styles,
      ...directory.organizations,
      ...directory.packs.flatMap((p) => p.roles),
    ]
      .map((item) => item.id)
      .concat(
        directory.norms,
        directory.packs.flatMap((p) => p.organizations),
      ),
  );
  return { ...directory, references: publicCatalog.filter((t) => visible.has(t.id)).map(exactRef) };
}
