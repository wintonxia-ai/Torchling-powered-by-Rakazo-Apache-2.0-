import { createHash } from "node:crypto";
import type { PositionSixFields, Ref, Scope } from "@rakazo/contracts/stage-a";
import { PositionSixFieldsSchema, RefSchema } from "@rakazo/contracts/stage-a";
import type { Prisma } from "../../database/client.js";

export const positionLabels = [
  "岗位定位",
  "核心职责",
  "边界与禁区",
  "交付与验收标准",
  "必备技能索引",
  "负责人补充口径",
] as const;

export function measurePosition(input: PositionSixFields, limit: number) {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw Error("岗位长度上限无效");
  const six = PositionSixFieldsSchema.parse(input);
  let length = 0;
  const fields = [
    six[0],
    six[1].join("\n"),
    six[2].join("\n"),
    six[3].join("\n"),
    six[4].map((s) => `${s.name} · ${s.purpose}`).join("\n"),
    six[5],
  ];
  const text = fields
    .map((field, i) => {
      if (
        positionLabels.some((label) => field.includes(`【${label}】`)) ||
        field.includes("本轮岗位核对")
      )
        throw Error(`重复岗位栏位 ${positionLabels[i]}`);
      const part = `【${positionLabels[i]}】\n${field}`;
      length += Array.from(part).length + Number(i > 0);
      if (length > limit) throw Error(`${positionLabels[i]} 超出岗位上限 ${length}/${limit}`);
      return part;
    })
    .join("\n");
  return {
    six,
    text,
    length,
    limit,
    contentDigest: createHash("sha256").update(text).digest("hex"),
  };
}
export type VersionEntry = {
  position: Ref;
  appointment: Ref;
  isDefault: boolean;
  duties: readonly string[];
};
export type PositionBody = {
  definition: string;
  responsibilities: Readonly<Record<string, string>>;
  exclusions: readonly string[];
  deliverables: readonly string[];
  quality: string;
  skills: PositionSixFields[4];
  effectiveSupplement?: string;
};
export function sixFields(body: PositionBody): PositionSixFields {
  return PositionSixFieldsSchema.parse([
    body.definition,
    Object.values(body.responsibilities),
    body.exclusions,
    [...body.deliverables, body.quality],
    body.skills,
    body.effectiveSupplement ?? "",
  ]);
}
export type AccessTx = Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw">;
export async function lockScope(tx: AccessTx, s: Scope, key: string) {
  // Keep dispatch/step pins serialized across the bot. Only position revisions are per subject.
  const scope = [s.orgId, s.spaceId, s.botId];
  if (key === "positions") scope.push(s.userId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([...scope, key])},0))`;
}
export async function publishVersion(
  tx: AccessTx,
  s: Scope,
  entry: VersionEntry,
  body: PositionBody,
  limit: number,
  source: Ref,
  sourceMap: Ref,
  readActive: () => Promise<readonly VersionEntry[]>,
) {
  await lockScope(tx, s, "positions");
  const current = await readActive();
  const { position: p, appointment: a, isDefault } = entry;
  const active = current.find((v) => v.position.id === p.id);
  if (
    !active ||
    JSON.stringify(RefSchema.parse(active.appointment)) !== JSON.stringify(RefSchema.parse(a)) ||
    current.filter((v) => (v.position.id === p.id ? isDefault : v.isDefault)).length !== 1
  )
    throw Error("任职或主岗冲突");
  const measured = measurePosition(sixFields(body), limit);
  if (measured.contentDigest !== p.digest) throw Error("岗位摘要不一致");
  const [prev] = await tx.$queryRaw<
    {
      revision: bigint;
      digest: string;
      source_map_ref: string;
      appointment_ref: string;
      is_default: boolean;
      source_rev: bigint;
    }[]
  >`
 SELECT revision,digest,source_map_ref,appointment_ref,is_default,source_rev FROM torchling_governance.a_position_version
 WHERE org=${s.orgId} AND space_id=${s.spaceId} AND bot_id=${s.botId} AND subject_id=${s.userId} AND role_key=${p.id}
 ORDER BY revision DESC LIMIT 1`;
  const map = JSON.stringify(RefSchema.parse(sourceMap)),
    appointment = JSON.stringify(RefSchema.parse(a));
  if (
    prev &&
    prev.revision === BigInt(p.rev) &&
    prev.digest === p.digest &&
    prev.source_map_ref === map &&
    prev.appointment_ref === appointment &&
    prev.is_default === isDefault &&
    prev.source_rev === BigInt(source.rev)
  )
    return p;
  if (
    (prev?.revision ?? 0n) + 1n !== BigInt(p.rev) ||
    (prev && prev.source_rev >= BigInt(source.rev))
  )
    throw Error("岗位版本冲突");
  await tx.$executeRaw`INSERT INTO torchling_governance.a_position_version
 (org,space_id,bot_id,subject_id,role_key,revision,appointment_ref,source_rev,six_ref,digest,is_default,source_map_ref)
 VALUES(${s.orgId},${s.spaceId},${s.botId},${s.userId},${p.id},${BigInt(p.rev)},${appointment},${BigInt(source.rev)},${JSON.stringify(RefSchema.parse(p))},${p.digest},${isDefault},${map})`;
  return p;
}
