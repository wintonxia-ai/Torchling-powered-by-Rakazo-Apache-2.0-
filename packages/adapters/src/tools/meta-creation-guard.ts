import { hash } from "node:crypto";
import { buildSkillMd, ClientError, parseSkillMd } from "@rakazo/core";
import { companyWorkspaceOrg, executionTaskRoles } from "@rakazo/db";
import { hasLocalSkillCode, skillLimits } from "@rakazo/db/stage-a";
import type { RunContext } from "../runs/assembly/run-context.js";
import { isRunTainted } from "../runs/assembly/run-context.js";
import type { ToolCall } from "../runs/tools/run-tool-gate.js";
import type { MetaIntent } from "./meta-creation.prompt.js";
import { metaCreationSkills, organizationCreator } from "./meta-creation.prompt.js";

const privateTermDomain = "torchling:l0:private:v1:";
export const privateTermDigests = Object.freeze([
  "11822718a11bec171b640cbc14e7822d6f0f9e5d220b7d1639b345986813b2b8",
  "57b06b27415c2daea69d0db9120659af03674321bdb75722f278e2ab1b793d02",
  "93a3eba4ec4f39f0a8b4f0d07e164ed2482475450f1a41e2f9b8de4c31f9872e",
  "9483ae4fc70933b3d6845e6c64bdb8c672dde81f55ce17d5daec664c617712bf",
  "a307facfa4f66accf7b33b45d506219925d537c6ba9fa0d1c927bd84136bf2f6",
  "a3398b74e2153855303f2ac9fc175c7c1c0c8c8b274d5957f3ba5aa7cd3f1c3a",
  "c36351b75808be2334ca15cb9626b057063aca13875bd8f228e7b508d6c085e8",
  "f1a31212acb62cfe51f7c1dd3d5e8f1b046cb14e2960ca520a7701e8263ff20b",
  "fcc3c728642055e8db5fab92ec59d9bdacee52923e241900f2c416a996f28c93",
  "fe7650367cacb2ee3a21fee2c0cb2e01029a82722f1a63ee995d26783f207cc3",
]);
const privateTerms = new Set(privateTermDigests);
function normalizedTerm(value: string) {
  return value
    .normalize("NFKC")
    .replace(/[\p{Cf}\s_\-‐‑–—]+/gu, "")
    .toLowerCase();
}
function containsPrivateTerm(normal: string, extraTerms: readonly string[]) {
  for (const value of extraTerms) {
    const term = normalizedTerm(value);
    if (term && normal.includes(term)) return true;
  }
  for (const length of [2, 5, 8]) {
    for (let start = 0; start + length <= normal.length; start++) {
      const digest = hash("sha256", privateTermDomain + normal.slice(start, start + length));
      if (privateTerms.has(digest)) return true;
    }
  }
  return false;
}
export function l0Violation(text: string, extraTerms: readonly string[] = []) {
  if (hasLocalSkillCode(text)) return "含有未授权本机脚本或执行依赖";
  if (/[A-Za-z0-9+/=_-]{160,}/.test(text) || /(?:^|\n)[^\n]{1025}/.test(text))
    return "含有超长行或不可核验编码";
  if (containsPrivateTerm(normalizedTerm(text), extraTerms)) return "含有私域标识";
}

type Args = Record<string, unknown>;
const text = (v: unknown) => typeof v === "string" && !!v.trim();
const positive = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
export function validateRecipe(content: string, args: Args) {
  if (Buffer.byteLength(content, "utf8") > 8192 || content.split(/\r\n?|\n/).length > 120)
    return "技能上限为 120 行、8 KiB";
  const doc = parseSkillMd(content);
  if ("error" in doc) return doc.error;
  if (
    !doc.body.trim() ||
    /(?:先.{0,24}再|步骤|第一步|step\s*\d|(?:^|\s)1[.、])/i.test(doc.description)
  )
    return "简介只写触发症状，正文须含步骤";
  const cap = doc.frontmatter.runtime_capability;
  if (
    (cap !== undefined && cap !== "prompt-only") ||
    doc.frontmatter["allowed-tools"] !== undefined
  )
    return "只允许无执行权限的文本技能";
  const red = args.redSamples;
  if (
    !Array.isArray(red) ||
    red.length < 1 ||
    red.length > 2 ||
    !red.every(text) ||
    new Set(red.map((x) => String(x).trim())).size !== red.length
  )
    return "须提供一至两个不同的 RED 失败样本";
  if (!text(args.practiceInput) || !text(args.expectedOutput) || red.includes(args.expectedOutput))
    return "须提供可区分失败的 A/B 练习输入和预期输出";
  return l0Violation([content, ...red, args.practiceInput, args.expectedOutput].join("\n"));
}

export const creationLimits = Object.freeze({
  bot: 3,
  skill: 5,
  organization: 1,
  maxRoles: 5,
  max_spawn_depth: 1,
});
export type CreationKind = "bot" | "skill" | "organization" | "routine";
type Receipt = {
  orgId: string;
  ownerUserId: string;
  day: string;
  effectKey: string;
  kind: CreationKind;
  used: number;
  humanConfirmed: boolean;
  permissions: string[];
  deduplicated: boolean;
  atomicReservation: boolean;
  expiryEnforced: boolean;
};
type Facts = {
  orgId: string;
  ownerUserId: string;
  day: string;
  depth: number;
  tainted: boolean;
  effectKey: string;
  eligible: boolean;
  creatorPermissions: readonly string[];
  receipt?: Receipt;
};
export function creationRefusal(kind: CreationKind, f: Facts, args: Args) {
  if (
    !f.orgId ||
    !f.ownerUserId ||
    !f.effectKey ||
    !f.eligible ||
    f.depth !== 0 ||
    f.tainted !== false
  )
    return "身份、层级或输入来源不允许创建";
  if (
    (args.scope ?? "personal") !== "personal" ||
    args.public === true ||
    args.organizationId !== undefined
  )
    return "共享、项目和公共岗须转管理员审批";
  if (
    (args.owner_user_id !== undefined && args.owner_user_id !== f.ownerUserId) ||
    (args.orgId !== undefined && args.orgId !== f.orgId)
  )
    return "所有者或租户不匹配";
  if (
    kind === "organization" &&
    (!Array.isArray(args.roles) ||
      args.roles.length < 1 ||
      args.roles.length > creationLimits.maxRoles)
  )
    return "单次组织仅允许一至五岗";
  if (
    kind === "routine" &&
    (!text(args.idempotencyKey) ||
      !text(args.deliveryTarget) ||
      !positive(args.failureLimit) ||
      Number(args.failureLimit) > 3 ||
      !positive(args.budget))
  )
    return "须指定幂等键、投递对象、连续失败上限和预算熔断";
  if (args.runtime_capability !== undefined && args.runtime_capability !== "prompt-only")
    return "运行能力不匹配";
  const violation = l0Violation(JSON.stringify(args));
  if (violation) return violation;
  const requested = args.permissions ?? [];
  if (
    !Array.isArray(requested) ||
    !requested.every((p) => typeof p === "string" && f.creatorPermissions.includes(p)) ||
    args.computer_mode ||
    (args.prompt && kind === "bot")
  )
    return "不能超出创建者权限或让子助手自行配置";
  if (
    args.skills !== undefined &&
    (!Array.isArray(args.skills) ||
      args.skills.length > skillLimits.slots ||
      JSON.stringify(args.skills).length > skillLimits.index ||
      args.skills.some(
        (s) => typeof s !== "string" || /creator|orchestrator|harness|platform:gov/.test(s),
      ))
  )
    return "技能槽、上下文或子助手权限超限";
  const r = f.receipt;
  if (
    !r ||
    r.orgId !== f.orgId ||
    r.ownerUserId !== f.ownerUserId ||
    r.kind !== kind ||
    r.day !== f.day ||
    r.effectKey !== f.effectKey ||
    r.humanConfirmed !== true ||
    r.deduplicated !== true ||
    r.atomicReservation !== true ||
    r.expiryEnforced !== true
  )
    return "缺少本人带外确认或持久化配额、幂等与生命周期凭据，已拒绝写入";
  if (
    !r.permissions.every((p) => f.creatorPermissions.includes(p)) ||
    !requested.every((p) => r.permissions.includes(p))
  )
    return "授权范围不符";
  if (
    kind !== "routine" &&
    (!Number.isSafeInteger(r.used) || r.used < 0 || r.used >= creationLimits[kind])
  )
    return "今日创建配额不足";
  return undefined;
}

export function isMetaIntent(name: string): name is MetaIntent {
  return Object.hasOwn(metaCreationSkills, name);
}
async function eligibleActor(ctx: RunContext, org: string) {
  const { run, bot } = ctx;
  if (
    !org ||
    !run.userId ||
    !run.spaceId ||
    run.botId !== bot.id ||
    bot.userId !== run.userId ||
    bot.spaceId !== run.spaceId ||
    bot.parentBotId !== null ||
    bot.spawnKey !== null ||
    ctx.source?.ownerStartedRun !== true ||
    run.trigger !== "user" ||
    ctx.thread?.groupId !== null ||
    ctx.thread.externalConversationId !== null ||
    ctx.source.replaysOutsideContent ||
    ctx.state?.tainted !== false ||
    (await isRunTainted(ctx))
  )
    return false;
  const roles = await executionTaskRoles(ctx.deps.prisma, org, run);
  // No independently verified admin mandate is available on this tool call.
  return roles.some((r) => r.key === "personal-main") && !roles.some((r) => r.id === "ROLE-012");
}

export async function metaPreview(
  ctx: RunContext,
  name: MetaIntent | typeof organizationCreator.name,
) {
  if (!(await eligibleActor(ctx, companyWorkspaceOrg() ?? "")))
    return { error: "当前会话不能使用元创造技能。" };
  return {
    name,
    content:
      name === organizationCreator.name ? organizationCreator.body : metaCreationSkills[name].body,
    readOnly: true,
    previewOnly: true,
  };
}

/** Every execution and approved replay enters here. Neither args nor Auto Review
 * can supply a reservation. Only the separate evolution transaction may consume a one-use confirmation. */
export async function guardCreation(
  kind: CreationKind,
  ctx: RunContext,
  call: ToolCall,
): Promise<{ error: string; code: string; previewOnly: boolean } | undefined> {
  if (kind === "skill" && ["skill_create", "skill_update"].includes(call.name)) {
    const { name, description, body, content } = call.args;
    try {
      const draft =
        typeof content === "string"
          ? content
          : buildSkillMd({
              name: String(name ?? ""),
              description: String(description ?? ""),
              body: String(body ?? ""),
            });
      const error = validateRecipe(draft, call.args);
      if (error) return { error, code: "INVALID_SKILL_DRAFT", previewOnly: true };
    } catch (e) {
      if (!(e instanceof ClientError)) throw e;
      return { error: e.message, code: "INVALID_SKILL_DRAFT", previewOnly: true };
    }
  }
  const org = companyWorkspaceOrg() ?? "";
  const permitted = await eligibleActor(ctx, org);
  const reason = creationRefusal(
    kind,
    {
      orgId: org,
      ownerUserId: ctx.run.userId,
      day: new Date().toISOString().slice(0, 10),
      effectKey: call.effectKey,
      depth: ctx.bot.parentBotId || ctx.bot.spawnKey ? 1 : 0,
      tainted: ctx.state?.tainted !== false,
      eligible: permitted,
      creatorPermissions: [],
    },
    call.args,
  );
  return { error: reason ?? "缺少原子写入授权", code: "META_WRITE_BLOCKED", previewOnly: true };
}

/** Reject direct mail references and all transitive wrappers, including summaries. */
export function hasUntrustedMailRef(value: unknown): boolean {
  const pending: unknown[] = [value],
    seen = new WeakSet<object>();
  while (pending.length) {
    const current = pending.pop();
    if (
      typeof current === "string" &&
      /UntrustedMailRef|untrusted[_-]?mail|mail_reference_grant|external_mail|外部邮件 · /i.test(
        current,
      )
    )
      return true;
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    for (const [key, v] of Object.entries(current)) {
      if (
        (/^(?:untrustedMailRef|mailRef|mailReferences|externalMail|taint|tainted|untrusted|derivedFromMail)$/i.test(
          key,
        ) &&
          v !== false &&
          v != null) ||
        v === "external_mail" ||
        v === "untrusted" ||
        v === "untrusted_mail_ref"
      )
        return true;
      pending.push(v);
    }
  }
  return false;
}
