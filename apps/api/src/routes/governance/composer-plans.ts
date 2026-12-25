import { createHash, randomUUID } from "node:crypto";
import { formatTaughtSkillMd, redactSensitiveText } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  ciphertextKeyId,
  contentEncryptionOf,
  decryptText,
  encryptText,
  registerBotSkill,
} from "@rakazo/db";
import { z } from "zod";
import {
  approvedPlanPrompt,
  planInstructions,
  previewInstructions,
  teachInstructions,
} from "./composer.prompt.js";
import { composerTopic } from "./composer-context.js";

const value = z.string().trim().min(1).max(1400);
const lines = z.array(value).min(1).max(30);
const oral = z.literal("chat_teach").optional();
export function spokenTeaching(input: unknown) {
  return (
    typeof input === "object" &&
    input !== null &&
    "captureSource" in input &&
    input.captureSource === "chat_teach"
  );
}
const common = { threadId: z.string().trim().min(1).max(200) };
const message = z.string().trim().min(1).max(24000);
export const playbook = z.strictObject({
  whenToUse: value,
  inputs: lines,
  steps: lines,
  howToCheck: value,
  whatToReturn: value,
  approvalBoundaries: value,
  failureHandling: value,
});
export const skillDraft = z.strictObject({ name: value.max(80), playbook });
// Pure draft generation never runs the example, uses tools or grants approval.
export function spokenDraft(raw: string) {
  const text = message
    .parse(raw)
    .split(/\r?\n/u)
    .map((line) => (line.trim() ? redactSensitiveText(line) : line))
    .join("\n");
  const title =
    text.match(/(?:^|\n)标题[：:]\s*([^\n]+)/u)?.[1]?.trim() ||
    text.split(/[。！？\n]/u, 1)[0]?.trim() ||
    text;
  const trigger = text.match(/(?:^|\n)触发条件[：:]\s*([^\n]+)/u)?.[1]?.trim() || title;
  const chunks = text.match(/[\s\S]{1,700}/gu) ?? [];
  const steps = chunks.map((s) => s.trim()).filter(Boolean);
  if (steps.length > 30) throw new ComposerFailure(422, "描述过长，请精简示例后再提交");
  return skillDraft.parse({
    name: Array.from(title).slice(0, 40).join(""),
    playbook: {
      whenToUse: Array.from(trigger).slice(0, 700).join(""),
      inputs: ["本次任务提供的资料与示例"],
      steps,
      howToCheck: "按原始资料逐项核对结果，注明未核实的内容",
      whatToReturn: "按任务要求整理结果，列出依据和待确认事项",
      approvalBoundaries: "仅使用已授权的资料。写入、外发或变更权限前须预览并另行审批",
      failureHandling: "资料不足、权限不明或执行异常时停止并说明原因",
    },
  });
}
export const planCard = z.strictObject({
  goal: value,
  steps: lines,
  tools: lines,
  resources: lines,
  risks: lines,
  acceptance: lines,
  duration: value,
  editable: lines,
});
const confirm = { revision: z.int32().positive(), digest: z.string().regex(/^[0-9a-f]{64}$/) };
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
type Tx = Prisma.TransactionClient;
export class ComposerFailure extends Error {
  constructor(
    readonly status: 403 | 409 | 422 | 503,
    message: string,
  ) {
    super(message);
  }
}
function stale(): never {
  throw new ComposerFailure(409, "草案、权限或话题已变化，请重新生成");
}
function denied(): never {
  throw new ComposerFailure(403, "此操作仅限本人的私人 Bot");
}
function parse<T>(schema: z.ZodType<T>, raw: string) {
  try {
    return schema.parse(
      JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/g, "")),
    );
  } catch {
    throw new ComposerFailure(422, "模型未生成完整的结构化内容，请补充示例后重试");
  }
}
export function publicPlan(input: unknown) {
  const { text } = z
    .strictObject({ ...common, text: message.max(1200), requestId: z.uuid() })
    .parse(input);
  return {
    readOnly: true,
    card: {
      goal: text,
      steps: ["核对目标、范围和可用资料", "逐项整理方案，标注缺失依据", "提交负责人复核"],
      tools: ["仅使用已授权的只读资料"],
      resources: ["当前岗位可见资料"],
      risks: ["缺失或失效的数据需人工复核"],
      acceptance: ["每项建议有依据且覆盖目标"],
      duration: "由负责人确认资料范围后估算",
      editable: ["目标、资料范围、验收条件"],
    },
  };
}
type Params = {
  action: "plan" | "approve" | "teach" | "confirm";
  org: string;
  spaceId: string;
  userId: string;
  botId: string;
  threadId: string;
  id?: string;
  input: unknown;
  authorize: () => Promise<void>;
  infer: (text: string, instructions: string) => Promise<string>;
};
export async function composerAction(db: PrismaClient, p: Params) {
  const { org, spaceId, userId, botId, threadId, action, input, authorize, infer } = p;
  const ring = contentEncryptionOf(db)?.ring;
  async function protect(id: string, body: unknown) {
    const text = JSON.stringify(body);
    if (!ring?.encryptWrites) throw new ComposerFailure(503, "请先配置企业内容加密");
    return encryptText(await ring.current(spaceId), location(id), text);
  }
  function location(id: string) {
    return {
      table: action === "plan" || action === "approve" ? "composer_plans" : "personal_skill_drafts",
      rowId: id,
      column: "body",
      owner: JSON.stringify([org, spaceId, userId, botId, threadId]),
    };
  }
  async function open(id: string, body: string) {
    const keyId = ciphertextKeyId(body);
    const key = keyId && (await ring?.byId(keyId));
    if (!key || key.spaceId !== spaceId) stale();
    return JSON.parse(decryptText(key, location(id), body));
  }
  async function transaction<T>(fn: (tx: Tx, generation: string) => Promise<T>, expected?: string) {
    await authorize();
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.org_id',${org},true),set_config('app.composer_personal','on',true)`;
      const [owner] = await tx.$queryRaw<
        { ok: boolean }[]
      >`SELECT torchling_governance.composer_private(${org},${spaceId},${userId},${botId}) AS ok FROM public.threads WHERE id=${threadId} AND "botId"=${botId} AND "userId"=${userId} AND "spaceId"=${spaceId} FOR UPDATE`;
      if (!owner?.ok) denied();
      const { generation } = await composerTopic(tx, org, spaceId, userId, threadId);
      if (expected !== undefined && generation !== expected) stale();
      return fn(tx, generation);
    });
  }
  if (action === "plan") {
    const { text, requestId } = z
      .strictObject({ ...common, text: message, requestId: z.uuid() })
      .parse(input);
    const hash = digest(text);
    async function find(tx: Tx, generation: string) {
      const [row] = await tx.$queryRaw<
        {
          id: string;
          body: string;
          digest: string;
          revision: number;
          input_digest: string;
          state: string;
        }[]
      >`SELECT id,body,digest,revision,input_digest,state FROM torchling_governance.composer_plans WHERE request_id=${requestId}::uuid AND bot=${botId} AND thread_id=${threadId} AND topic_generation=${generation}::bigint AND expires_at>now()`;
      if (!row) return;
      if (row.input_digest !== hash || row.state !== "pending") stale();
      return {
        planId: row.id,
        revision: row.revision,
        digest: row.digest,
        card: planCard.parse(await open(row.id, row.body)),
      };
    }
    const before = await transaction(async (tx, generation) => ({
      generation,
      prior: await find(tx, generation),
    }));
    if (before.prior) return before.prior;
    const card = parse(planCard, await infer(text, planInstructions));
    const id = randomUUID(),
      body = await protect(id, card),
      checksum = digest(card);
    return transaction(async (tx, generation) => {
      const prior = await find(tx, generation);
      if (prior) return prior;
      await tx.$executeRaw`UPDATE torchling_governance.composer_plans SET state='superseded' WHERE thread_id=${threadId} AND state='pending'`;
      if (
        (await tx.$executeRaw`INSERT INTO torchling_governance.composer_plans(id,org,space_id,actor,bot,thread_id,topic_generation,request_id,input_digest,digest,body)
 VALUES(${id}::uuid,${org},${spaceId},${userId},${botId},${threadId},${generation}::bigint,${requestId}::uuid,${hash},${checksum},${body}) ON CONFLICT DO NOTHING`) !==
        1
      )
        stale();
      return { planId: id, revision: 1, digest: checksum, card };
    }, before.generation);
  }
  if (action === "approve") {
    const { revision, digest: expected } = z.strictObject({ ...common, ...confirm }).parse(input),
      id = z.uuid().parse(p.id);
    return transaction(async (tx, generation) => {
      const [row] = await tx.$queryRaw<
        { body: string; state: string; execution_id: string | null }[]
      >`SELECT body,state,execution_id FROM torchling_governance.composer_plans WHERE id=${id}::uuid AND bot=${botId} AND thread_id=${threadId} AND topic_generation=${generation}::bigint AND digest=${expected} AND revision=${revision} AND expires_at>clock_timestamp() FOR UPDATE`;
      if (!row || row.state === "superseded") stale();
      const card = planCard.parse(await open(id, row.body));
      if (digest(card) !== expected) stale();
      const executionId = row.execution_id ?? randomUUID();
      if (
        !row.execution_id &&
        (await tx.$executeRaw`UPDATE torchling_governance.composer_plans SET state='approved',execution_id=${executionId}::uuid WHERE id=${id}::uuid AND state='pending' AND revision=${revision} AND digest=${expected} AND expires_at>clock_timestamp()`) !==
          1
      )
        stale();
      return { executionId, prompt: approvedPlanPrompt(card) };
    });
  }
  if (
    action === "teach" &&
    !(typeof input === "object" && input && "action" in input && input.action === "preview")
  ) {
    const { text } = z.strictObject({ ...common, text: message, captureSource: oral }).parse(input);
    const generation = await transaction(async (_, generation) => generation);
    const draft = spokenTeaching(input)
      ? spokenDraft(text)
      : parse(skillDraft, await infer(text, teachInstructions));
    const id = randomUUID(),
      body = await protect(id, draft);
    await transaction(
      async (
        tx,
        g,
      ) => tx.$executeRaw`INSERT INTO torchling_governance.personal_skill_drafts(id,org,space_id,actor,bot,thread_id,topic_generation,body)
 VALUES(${id}::uuid,${org},${spaceId},${userId},${botId},${threadId},${g}::bigint,${body})`,
      generation,
    );
    return { draftId: id, revision: 1, draft };
  }
  const preview =
    action === "teach"
      ? z
          .strictObject({
            ...common,
            action: z.literal("preview"),
            captureSource: oral,
            draftId: z.uuid(),
            revision: z.int32().positive(),
            draft: skillDraft,
            sample: message.max(4000),
          })
          .parse(input)
      : undefined;
  const command = preview ?? z.strictObject({ ...common, ...confirm }).parse(input);
  const id = z.uuid().parse(preview?.draftId ?? p.id);
  async function load(tx: Tx, g: string) {
    const [row] = await tx.$queryRaw<
      { body: string; preview_digest: string | null; confirmed_at: Date | null }[]
    >`SELECT body,preview_digest,confirmed_at FROM torchling_governance.personal_skill_drafts WHERE id=${id}::uuid AND revision=${command.revision} AND bot=${botId} AND thread_id=${threadId} AND topic_generation=${g}::bigint AND expires_at>clock_timestamp() FOR UPDATE`;
    if (!row) stale();
    return row;
  }
  if (preview) {
    const generation = await transaction(async (tx, g) => {
      if ((await load(tx, g)).confirmed_at) stale();
      return g;
    });
    if (preview.captureSource) {
      preview.sample = redactSensitiveText(preview.sample);
      const { name, playbook } = preview.draft;
      preview.draft = skillDraft.parse({
        name: redactSensitiveText(name),
        playbook: Object.fromEntries(
          Object.entries(playbook).map(([key, value]) => [
            key,
            Array.isArray(value) ? value.map(redactSensitiveText) : redactSensitiveText(value),
          ]),
        ),
      });
    }
    const result = preview.captureSource
      ? {
          output: [
            "只读样例 " + preview.sample,
            "步骤 " + preview.draft.playbook.steps.join(" → "),
            "交付 " + preview.draft.playbook.whatToReturn,
          ].join("\n"),
          boundaries: preview.draft.playbook.approvalBoundaries,
          failure: preview.draft.playbook.failureHandling,
        }
      : parse(
          z.strictObject({ output: value, boundaries: value, failure: value }),
          await infer(
            JSON.stringify({ draft: preview.draft, sample: preview.sample }),
            previewInstructions,
          ),
        );
    const data = { draft: preview.draft, sample: preview.sample, result },
      body = await protect(id, data),
      checksum = digest(data);
    await transaction(async (tx, g) => {
      if ((await load(tx, g)).confirmed_at) stale();
      await tx.$executeRaw`UPDATE torchling_governance.personal_skill_drafts SET body=${body},revision=revision+1,preview_digest=${checksum},previewed_at=now() WHERE id=${id}::uuid`;
    }, generation);
    return { revision: command.revision + 1, digest: checksum, result };
  }
  return transaction(async (tx, g) => {
    const row = await load(tx, g);
    if (!("digest" in command) || row.preview_digest !== command.digest) stale();
    const data = await open(id, row.body);
    if (digest(data) !== command.digest) stale();
    const draft = skillDraft.parse(data.draft);
    if (!row.confirmed_at) {
      const skill = await tx.taughtSkill.create({
        data: {
          id,
          spaceId,
          userId,
          botId,
          status: "saved",
          name: draft.name,
          goal: draft.playbook.whenToUse,
          playbook: draft.playbook,
          recording: { events: [], snapshots: [] },
        },
      });
      await tx.$executeRaw`INSERT INTO torchling_governance.personal_skill_owners(org,space_id,actor,bot,source,skill_id,draft_id) VALUES(${org},${spaceId},${userId},${botId},'chat_teach',${skill.id},${id}::uuid)`;
      const formatted = formatTaughtSkillMd(draft.name, draft.playbook);
      let nativeName = formatted.name;
      const clash = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM public.agent_skills
        WHERE "spaceId"=${spaceId} AND "userId"=${userId} AND "organizationId" IS NULL AND lower(name)=lower(${nativeName})
        LIMIT 1`;
      if (clash.length) {
        const suffix = ` (${id.slice(0, 6)})`;
        nativeName =
          Array.from(nativeName)
            .slice(0, Math.max(1, 80 - suffix.length))
            .join("")
            .trim() + suffix;
      }
      const nativeSkill =
        nativeName === formatted.name ? formatted : formatTaughtSkillMd(nativeName, draft.playbook);
      await tx.agentSkill.create({
        data: {
          id: skill.id,
          spaceId,
          userId,
          organizationId: null,
          name: nativeSkill.name,
          description: nativeSkill.description,
          content: nativeSkill.content,
          source: "user",
          allSpaces: false,
        },
      });
      const chatTeachRun = `chat_teach:${id}`;
      await registerBotSkill(
        tx,
        org,
        { spaceId, userId, botId, taskId: chatTeachRun, id: chatTeachRun },
        skill.id,
      );
      await tx.$executeRaw`UPDATE torchling_governance.personal_skill_drafts SET confirmed_at=now() WHERE id=${id}::uuid`;
    }
    return { skillId: id, scope: "personal" };
  });
}
