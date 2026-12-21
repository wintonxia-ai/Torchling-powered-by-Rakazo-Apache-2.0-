import { createHash } from "node:crypto";
import type { AgentRuntime, SecretStore } from "@rakazo/adapter-kit";
import { resolveOrganizationModelKey, runTorchlingTurn } from "@rakazo/adapters";
import type { TorchSkillPackage } from "@rakazo/contracts";
import { abortableDelay, deadlineSignal } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  companyChatModel,
  companyWorkspaceOrg,
  recordUsage,
  startPrivateWorkflow,
} from "@rakazo/db";

type Job = {
  id: string;
  org: string;
  uid: string;
  space: string;
  bot: string;
  case_id: string;
  native_skill: string | null;
  practice_input: string | null;
  skill: string;
  version: string;
  digest: string;
};
export async function runSkillCases(
  runtime: AgentRuntime,
  deps: { prisma: PrismaClient; secretStore: SecretStore; mcpAllowPrivateEndpoint: boolean },
  signal: AbortSignal,
  log: () => void,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  const db = deps.prisma;
  while (!signal.aborted) {
    try {
      const [job] = await db.$transaction(async (tx) => {
        await tx.$executeRaw`UPDATE torchling_governance.skill_case_runs SET state='failed',output='运行中断，请重新发起用例',updated_at=now() WHERE org=${org} AND state='running' AND updated_at<now()-interval '4 minutes'`;
        return tx.$queryRaw<
          Job[]
        >`WITH next AS (SELECT id FROM torchling_governance.skill_case_runs WHERE org=${org} AND state='queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE torchling_governance.skill_case_runs r SET state='running',updated_at=now() FROM next WHERE r.id=next.id RETURNING r.*`;
      });
      if (job) {
        let body = "",
          model = "",
          success = false;
        try {
          const scope = { userId: job.uid, spaceId: job.space, botId: job.bot };
          const [pkg] = job.native_skill
            ? []
            : await db.$queryRaw<
                { item: TorchSkillPackage }[]
              >`SELECT v.package AS item FROM torchling_governance.skill_center_versions v JOIN torchling_governance.personal_workspaces h ON h.org=v.org JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid JOIN public."user" u ON u.id=h.uid WHERE v.org=${org} AND v.skill=${job.skill} AND v.version=${job.version} AND v.digest=${job.digest} AND h.uid=${job.uid} AND h.space=${job.space} AND h.main_bot=${job.bot} AND u."deactivatedAt" IS NULL`;
          const [native] = job.native_skill
            ? await db.$queryRaw<
                { content: string }[]
              >`SELECT n.content FROM public.agent_skills n JOIN torchling_governance.private_skill_workspaces h ON h.uid=n."userId" AND h.space=n."spaceId" JOIN public.bots b ON b.id=${job.bot} AND b."userId"=h.uid AND b."spaceId"=h.space AND b."archivedAt" IS NULL JOIN public.member m ON m."userId"=h.uid AND m."organizationId"=h.org JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL JOIN public.spaces s ON s.id=h.space AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL WHERE h.org=${org} AND h.space=${job.space} AND h.uid=${job.uid} AND n.id=${job.native_skill} AND n.source='user' AND n."organizationId" IS NULL AND encode(sha256(convert_to(n.content,'UTF8')),'hex')=${job.digest}`
            : [];
          const input = job.native_skill
            ? job.practice_input
            : pkg?.item.cases.find((c) => c.id === job.case_id)?.input;
          const instructions = job.native_skill ? native?.content : pkg?.item.files["SKILL.md"];
          if (!instructions || !input) throw Error();
          await startPrivateWorkflow.intent.checkEntry({
            kind: "skill",
            trigger: "06",
            phase: "execute",
            org,
            actor: scope.userId,
            space: scope.spaceId,
            data: {
              id: job.id,
              skill: job.skill,
              version: job.version,
              digest: job.digest,
              case: job.case_id,
            },
          });
          const conn = await companyChatModel(db, org, scope);
          if (!conn || runtime.describe().capabilities.scripted) throw Error();
          const config = await resolveOrganizationModelKey(
            deps,
            scope,
            `organization:${conn.id}`,
            conn.provider,
            conn.modelId,
          );
          model = `${conn.provider}/${conn.modelId}`;
          const stop = deadlineSignal(90000, signal);
          stop.throwIfAborted();
          const stream = runTorchlingTurn(
            { ...deps, runtime },
            { ...scope, taskId: job.id, messageRef: job.id, skillCase: true },
            {
              runId: job.id,
              threadId: job.id,
              botId: job.bot,
              tools: [],
              history: [],
              instructions: [
                instructions,
                "本轮为隔离练习，只能根据样例作答。未连接外部工具，不得编造读取、写入、执行或验收记录。",
                "练习开始时间（UTC）：" +
                  new Date().toISOString() +
                  "。仅可用作本次练习时间。样例缺失的业务日期、状态和证据请标为未知，不得自行补齐。",
              ].join("\n\n"),
              prompt: input,
              model: {
                provider: conn.provider,
                id: conn.modelId,
                apiKey: config.apiKey,
                baseUrl: config.baseUrl,
                apiProtocol: config.apiProtocol,
                connectionId: config.connectionId,
                headers: config.headers,
                allowPrivateEndpoint: config.allowPrivateEndpoint,
              },
              onUsage: async (usage) => {
                await recordUsage(db, usage, { ...scope, runId: job.id });
              },
            },
            input,
            { signal: stop },
          );
          let done = false;
          for await (const e of stream) {
            stop.throwIfAborted();
            if (e.type === "text") body += e.text;
            if (e.type === "done") {
              body = e.text || body;
              done = true;
            }
            if (body.length > 48000 || ["takeover", "tool", "ask"].includes(e.type)) throw Error();
          }
          stop.throwIfAborted();
          if (!done || !body.trim()) throw Error();
          success = true;
        } catch {
          body = "未取得完整模型输出，请检查企业模型、主 Bot 和用例版本后重试。";
        }
        await db.$executeRaw`UPDATE torchling_governance.skill_case_runs SET state=${success ? "ready" : "failed"},output=${body},model=${model},sha256=${success ? createHash("sha256").update(body).digest("hex") : null},updated_at=now() WHERE id=${job.id}::uuid AND state='running'`;
      }
    } catch {
      if (!signal.aborted) log();
    }
    await abortableDelay(2500, signal);
  }
}
