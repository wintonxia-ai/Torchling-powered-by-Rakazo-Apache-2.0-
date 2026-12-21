import type { Existing } from "./inventory.mts";
import {
  arg,
  BOT_TEMPLATES,
  catalog,
  exportSchema,
  flag,
  hash,
  inventory,
  main,
  measurePosition,
  print,
  read,
  sha,
} from "./inventory.mts";

const presets = new Map<string, number[]>([
  ["综合协调型", [50, 50, 75, 50, 50, 100]],
  ["逻辑分析型", [50, 75, 25, 100, 75, 50]],
  ["工程执行型", [25, 75, 100, 50, 75, 25]],
  ["创新探索型", [100, 25, 75, 50, 25, 50]],
  ["审查验证型", [25, 75, 25, 100, 100, 50]],
  ["研究进化型", [75, 75, 25, 100, 75, 75]],
]);
export function resolveOld(row: Existing) {
  const t = BOT_TEMPLATES.find((t) => t.id === row.template);
  const role = catalog.roles.find((r) => r.id === t?.profile?.role.id);
  if (
    !t?.profile ||
    !role ||
    t.version !== row.templateRevision ||
    sha(t.instructions) !== row.templateHash
  )
    throw Error("模板来源或版本未知");
  if (
    !row.active.includes(role.id) ||
    row.revoked.includes(role.id) ||
    row.active.some((a) => row.revoked.includes(a))
  )
    throw Error("任职缺失或撤销");
  const bytes = Buffer.from(row.original, "base64");
  const prefix = bytes.subarray(0, row.splitAt),
    tail = bytes.subarray(row.splitAt);
  if (
    !prefix.equals(Buffer.from(t.instructions)) ||
    sha(tail) !== row.selfHash ||
    row.splitAt !== prefix.length
  )
    throw Error("段落边界或原始字节不符");
  const unmatched = t.profile.capabilities.filter((c) => !role.responsibilities.includes(c));
  const measured = measurePosition(
    [
      `${role.description}\n${role.objective}`,
      role.responsibilities,
      role.boundaries,
      [role.deliverables, role.quality],
      [],
      "",
    ],
    65536,
  );
  const personality = { ...row.personality };
  const preset = presets.get(row.legacyPreset ?? "");
  const dimensions = ["exploration", "focus", "action", "verification", "caution", "collaboration"];
  if (preset)
    dimensions.forEach((k, i) => {
      personality[k] ??= preset[i] ?? 50;
    });
  const missing = dimensions.filter((k) => personality[k] === undefined);
  for (const key of missing) personality[key] = 50;
  return {
    id: row.botId,
    org: row.org,
    space: row.space,
    identity: t.description,
    positionRef: role.id,
    six: measured.six,
    digest: measured.contentDigest,
    active: row.active,
    revoked: row.revoked,
    skills: row.skills,
    grants: row.grants,
    models: row.models,
    deviceRefs: row.deviceRefs,
    work: row.work,
    billing: row.billing,
    memory: row.memory,
    evidence: row.evidence,
    personality,
    missing,
    originalHash: sha(bytes),
    userBytes: tail.toString("base64"),
    unmatched,
  };
}
export function plan(input: unknown) {
  const s = exportSchema.parse(input);
  const inv = inventory(s);
  const ids = s.rows.map((r) => hash([r.org, r.space, r.botId]));
  const rows = s.rows.map((r, i) => {
    const before = {
      botId: r.botId,
      sourceRevision: r.sourceRevision,
      beforeHash: sha(Buffer.from(r.original, "base64")),
      sourceHash: hash(r),
    };
    try {
      if (ids.indexOf(ids[i]) !== ids.lastIndexOf(ids[i])) throw Error("重复实例");
      const v = resolveOld(r);
      return {
        ...before,
        positionRef: v.positionRef,
        fieldMap: {
          identity: "description",
          position: "role",
          self: [r.splitAt, Buffer.from(r.original, "base64").length],
          unmatched: v.unmatched.map(sha),
        },
        afterHash: hash(v),
        unresolved: v.unmatched.length !== 0,
        reason: v.unmatched.length ? "职责差异待人工确认" : "",
      };
    } catch (error) {
      return {
        ...before,
        positionRef: null,
        fieldMap: null,
        afterHash: null,
        unresolved: true,
        reason: error instanceof Error ? error.message : "无法证明来源",
      };
    }
  });
  const data = { scope: s.scope, revision: s.revision, snapshotHash: inv.snapshotHash, rows };
  return { ...data, planHash: hash(data) };
}
if (main(import.meta.url)) {
  if (!flag("dry-run")) throw Error("仅支持预演");
  print(plan(read(arg("snapshot"))));
}
