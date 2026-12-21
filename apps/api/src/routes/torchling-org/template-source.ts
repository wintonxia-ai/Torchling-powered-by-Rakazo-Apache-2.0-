import { ClientError } from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import { z } from "zod";
import { platformCatalog } from "./catalog.js";
import source from "./public-library/data.json" with { type: "json" };

const rev = z.int().positive().max(2147483646);
export const templateRef = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("platform"), id: z.string().min(1).max(80), revision: rev }),
  z.strictObject({ kind: z.literal("enterprise"), id: z.uuid(), revision: rev }),
]);
type Ref = z.infer<typeof templateRef>;
type Family = "norms" | "bot-templates" | "role-templates" | "ai-org-templates";
export function validPlatform(ref: Ref, family: Family, base?: string) {
  return (
    ref.kind === "platform" &&
    [
      ...platformCatalog,
      ...source.families.norms.map((n) => ({
        family: "norms",
        id: n.id,
        revision: source.revision,
        design: { base: n.id },
      })),
      ...source.families["role-templates"].map((j) => ({
        family: "role-templates",
        id: j.id,
        revision: source.revision,
        design: { base: j.base },
      })),
    ].some(
      (t) =>
        t.family === family &&
        t.id === ref.id &&
        t.revision === ref.revision &&
        (!base || base === t.design.base),
    )
  );
}
export async function templateAvailable(
  tx: Prisma.TransactionClient,
  ref: Ref | undefined,
  family: Family,
  base?: string,
) {
  if (!ref) return true;
  if (ref.kind === "platform") return validPlatform(ref, family, base);
  const [status] = await tx.$queryRaw<
    { enabled: boolean }[]
  >`SELECT torchling_governance.org_template_enabled(${ref.id}::uuid,${family},${ref.revision}::int,${base ?? null}::text) AS enabled`;
  return status?.enabled === true;
}
export async function checkTemplate(
  tx: Prisma.TransactionClient,
  ref: Ref | undefined,
  family: Family,
  legacy?: { org: string; sid: string },
) {
  if (legacy && ref?.kind === "enterprise") {
    const [found] = await tx.$queryRaw<{ compatible: boolean }[]>`SELECT EXISTS(
 SELECT FROM jsonb_array_elements(torchling_governance.org_studio(${legacy.org},${legacy.sid},'{"action":"catalog"}'::jsonb)->'items') t
 WHERE t->>'id'=${ref.id} AND t->>'family'=${family} AND (t->>'revision')::int=${ref.revision}::int
 AND t#>>'{design,schemaVersion}' IS DISTINCT FROM '2') AS compatible`;
    if (!found?.compatible) throw new ClientError("CONFLICT", "请用新版详情核对模板内容。");
  }
  if (!(await templateAvailable(tx, ref, family)))
    throw new ClientError("CONFLICT", "模板已变更或停用，请重新选择。");
}
