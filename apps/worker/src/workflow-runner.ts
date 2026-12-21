import { createHash, randomUUID } from "node:crypto";
import type { AgentRunModel, AgentRuntime, SecretStore } from "@rakazo/adapter-kit";
import { builtinAgentTools, resolveOrganizationModelKey, runTorchlingTurn } from "@rakazo/adapters";
import type { DraftNode, WorkflowDraft } from "@rakazo/contracts";
import { WorkflowDraftSchema, workflowMethodNames, workflowTableRules } from "@rakazo/contracts";
import { readOnlyNode } from "@rakazo/contracts/public-ledger";
import { abortableDelay, deadlineSignal } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import {
  bindTaskRole,
  companyChatModel,
  companyWorkspaceOrg,
  effectiveTaskRoles,
  readTorchRoleSkill,
  recordUsage,
  startPrivateWorkflow,
} from "@rakazo/db";
import { queueWorkflowEngineering, workflowEngineeringReceipt } from "./workflow-engineering.js";
import { checkWorkflowTable } from "./workflow-table.js";

type Tx = Pick<Pool, "query">;
type Instance = {
  id: string;
  org: string;
  owner_id: string;
  space_id: string;
  coordinator: string;
  grant_revision: number;
  revision: number;
  definition: WorkflowDraft;
};
type NodeRow = {
  node: string;
  state: string;
  attempt: number;
  body: string | null;
  artifact: string | null;
  label: string | null;
  target: string | null;
};
type Work = { run: Instance; node: DraftNode; attempt: number; lease: string; input: string };
type Deps = { prisma: PrismaClient; secretStore: SecretStore; mcpAllowPrivateEndpoint: boolean };
async function transaction<T>(pool: Pool, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  try {
    await tx.query("BEGIN");
    const result = await fn(tx);
    await tx.query("COMMIT");
    return result;
  } catch (e) {
    await tx.query("ROLLBACK");
    throw e;
  } finally {
    tx.release();
  }
}
async function authorized(tx: Tx, i: Instance) {
  return !!(
    await tx.query(
      "SELECT 1 FROM torchling_governance.current_private_coordinators WHERE org=$1 AND owner_id=$2 AND space_id=$3 AND bot=$4 AND revision=$5 FOR SHARE",
      [i.org, i.owner_id, i.space_id, i.coordinator, i.grant_revision],
    )
  ).rowCount;
}
async function event(tx: Tx, i: Instance, node: string | null, kind: string, note = "") {
  await tx.query(
    "INSERT INTO torchling_governance.workflow_events(instance,node,kind,actor,note) VALUES($1,$2,$3,$4,$5)",
    [i.id, node, kind, i.coordinator, note],
  );
}
async function fail(tx: Tx, i: Instance, node: string | null, reason: string) {
  await tx.query(
    "UPDATE torchling_governance.workflow_instances SET state='failed',updated_at=now() WHERE id=$1",
    [i.id],
  );
  if (node)
    await tx.query(
      "UPDATE torchling_governance.workflow_node_runs SET state='failed',reason=$3,lease=NULL,expires_at=NULL,updated_at=now() WHERE instance=$1 AND node=$2",
      [i.id, node, reason],
    );
  await event(tx, i, node, "failed", reason);
}
async function deliver(
  tx: Tx,
  i: Instance,
  n: DraftNode,
  attempt: number,
  body: string,
  target: string | null = null,
) {
  const id = randomUUID(),
    sha = createHash("sha256").update(body).digest("hex");
  await tx.query(
    "INSERT INTO torchling_governance.workflow_artifacts(id,instance,node,version,label,body,sha256) VALUES($1,$2,$3,$4,$5,$6,$7)",
    [id, i.id, n.id, attempt, n.output || n.name, body, sha],
  );
  await tx.query(
    "UPDATE torchling_governance.workflow_node_runs SET state='completed',attempt=$3,artifact=$4,target=$5,reason=NULL,lease=NULL,expires_at=NULL,updated_at=now() WHERE instance=$1 AND node=$2",
    [i.id, n.id, attempt, id, target],
  );
  await event(tx, i, n.id, "delivered", id);
}
async function next(pool: Pool, org: string): Promise<Work | undefined> {
  return transaction(pool, async (tx) => {
    const i = (
      await tx.query<Instance>(
        `SELECT i.*,r.definition FROM torchling_governance.workflow_instances i JOIN torchling_governance.workflow_releases r USING(org,owner_id,draft_id,revision)
      WHERE i.org=$1 AND i.state='running' ORDER BY i.updated_at,i.id LIMIT 1 FOR UPDATE OF i SKIP LOCKED`,
        [org],
      )
    ).rows[0];
    if (!i) return;
    const d = WorkflowDraftSchema.parse(i.definition);
    if (
      (
        await tx.query(
          "SELECT torchling_governance.public_workflow_node($1,$2::jsonb) AS blocked",
          [i.org, JSON.stringify(d.nodes)],
        )
      ).rows[0]?.blocked
    ) {
      await fail(tx, i, null, readOnlyNode);
      return;
    }
    if (!(await authorized(tx, i))) {
      await fail(tx, i, null, "流程协调授权已撤销或主 Bot 已变更");
      return;
    }
    await tx.query(
      "UPDATE torchling_governance.workflow_instances SET updated_at=now() WHERE id=$1",
      [i.id],
    );
    const receipt = await workflowEngineeringReceipt(tx, i.id);
    if (receipt) {
      const node = d.nodes.find((n) => n.id === receipt.node && n.kind === "ENGINEERING_TASK");
      if (!node || !receipt.body)
        await fail(tx, i, receipt.node, receipt.error ?? "工程回执与节点不符");
      else await deliver(tx, i, node, receipt.attempt, receipt.body);
      return;
    }
    const expired = (
      await tx.query(
        "SELECT node FROM torchling_governance.workflow_node_runs WHERE instance=$1 AND state='running' AND expires_at < now() LIMIT 1",
        [i.id],
      )
    ).rows[0];
    if (expired) {
      await fail(tx, i, expired.node, "执行中断，请核对成果后重试");
      return;
    }
    const rows = (
      await tx.query<NodeRow>(
        "SELECT n.node,n.state,n.attempt,n.artifact,n.target,a.body,a.label FROM torchling_governance.workflow_node_runs n LEFT JOIN torchling_governance.workflow_artifacts a ON a.id=n.artifact WHERE n.instance=$1",
        [i.id],
      )
    ).rows;
    const rowById = new Map(rows.map((r) => [r.node, r]));
    const done = (s: string) => s === "completed" || s === "skipped";
    for (const edge of d.edges.filter((e) => e.maxReturns > 0)) {
      const source = rowById.get(edge.from)!;
      if (
        source.state !== "completed" ||
        !source.body?.includes(edge.condition.trim().slice("结果包含：".length))
      )
        continue;
      const loop = await tx.query(
        "SELECT attempt FROM torchling_governance.workflow_returns WHERE instance=$1 AND source=$2 AND destination=$3",
        [i.id, edge.from, edge.to],
      );
      if (
        loop.rows.length >= edge.maxReturns ||
        loop.rows.some((x) => x.attempt === source.attempt)
      )
        continue;
      const reach = (start: string, reverse: boolean) => {
        const ids = new Set([start]);
        for (const id of ids)
          for (const e of d.edges.filter((e) => !e.maxReturns))
            if ((reverse ? e.to : e.from) === id) ids.add(reverse ? e.from : e.to);
        return ids;
      };
      const upstream = reach(edge.from, true),
        reset = [...reach(edge.to, false)].filter((id) => upstream.has(id));
      await tx.query(
        "INSERT INTO torchling_governance.workflow_returns(instance,source,destination,attempt) VALUES($1,$2,$3,$4)",
        [i.id, edge.from, edge.to, source.attempt],
      );
      await tx.query(
        "UPDATE torchling_governance.workflow_node_runs SET state='pending',artifact=NULL,target=NULL,lease=NULL,reason=NULL WHERE instance=$1 AND node=ANY($2::uuid[])",
        [i.id, reset],
      );
      await event(tx, i, edge.to, "returned", source.artifact ?? "");
      return;
    }
    if (rows.every((r) => done(r.state))) {
      await tx.query(
        "UPDATE torchling_governance.workflow_instances SET state='completed' WHERE id=$1",
        [i.id],
      );
      await event(tx, i, null, "completed");
      return;
    }
    for (const n of d.nodes) {
      const row = rowById.get(n.id)!;
      if (row.state !== "pending") continue;
      const prev = d.edges
        .filter((e) => !e.maxReturns && e.to === n.id)
        .map((e) => rowById.get(e.from)!);
      if (!prev.every((p) => done(p.state))) continue;
      const inputs = prev.filter(
        (p) => p.state === "completed" && (!p.target || p.target === n.id),
      );
      if (prev.length && !inputs.length) {
        await tx.query(
          "UPDATE torchling_governance.workflow_node_runs SET state='skipped' WHERE instance=$1 AND node=$2",
          [i.id, n.id],
        );
        await event(tx, i, n.id, "skipped");
        return;
      }
      const input = inputs
        .map((p) =>
          n.kind === "BOT_TASK" && n.nodeTools?.includes("read_workflow_input")
            ? `${p.artifact} · ${p.label}`
            : (p.body ?? ""),
        )
        .filter(Boolean)
        .join("\n\n");
      const attempt = row.attempt + 1;
      if (input.length > 48000) {
        await fail(tx, i, n.id, "节点输入超过限制，请通过较小的成果重新运行");
        return;
      }
      if (n.kind === "ENGINEERING_TASK" || n.kind === "BOT_TASK") {
        await startPrivateWorkflow.intent.checkEntry({
          kind: "workflow",
          trigger: attempt > 1 ? "11" : "09",
          phase: "execute",
          org: i.org,
          actor: i.owner_id,
          space: i.space_id,
          tx,
          version: String(i.revision),
          data: { root: i.id, node: n, attempt },
        });
      }
      if (n.kind === "ENGINEERING_TASK") {
        const reason = await queueWorkflowEngineering(tx, i, n, attempt);
        if (reason) await fail(tx, i, n.id, reason);
        else {
          await tx.query(
            "UPDATE torchling_governance.workflow_node_runs SET state='running',attempt=$3,expires_at=now()+interval '1 hour',updated_at=now() WHERE instance=$1 AND node=$2",
            [i.id, n.id, attempt],
          );
          await event(tx, i, n.id, "engineering_queued");
        }
        return;
      }
      if (n.kind === "BOT_TASK") {
        const lease = randomUUID();
        await tx.query(
          "UPDATE torchling_governance.workflow_node_runs SET state='running',attempt=$3,lease=$4,expires_at=now()+interval '3 minutes',updated_at=now() WHERE instance=$1 AND node=$2",
          [i.id, n.id, attempt, lease],
        );
        await event(tx, i, n.id, "started");
        return { run: i, node: n, attempt, lease, input };
      }
      if (n.kind === "HUMAN_APPROVAL" || n.kind === "QUALITY_CHECK") {
        // Keep the submitted version visible while waiting and pass it to the next node on approval.
        await deliver(tx, i, n, attempt, input);
        await tx.query(
          "UPDATE torchling_governance.workflow_node_runs SET state='waiting',reason=$3 WHERE instance=$1 AND node=$2",
          [i.id, n.id, n.criteria],
        );
        await event(tx, i, n.id, "review_requested");
        return;
      }
      const out = d.edges.filter((e) => !e.maxReturns && e.from === n.id);
      const target =
        n.kind === "CONDITION"
          ? ((
              out.find(
                (e) =>
                  e.condition.trim() &&
                  input.includes(e.condition.trim().slice("结果包含：".length)),
              ) ?? out.find((e) => !e.condition.trim())
            )?.to ?? null)
          : null;
      await deliver(tx, i, n, attempt, input, target);
      return;
    }
  });
}
async function execute(deps: Deps, runtime: AgentRuntime, w: Work, signal: AbortSignal) {
  const { run: i, node: n } = w,
    scope = { userId: i.owner_id, spaceId: i.space_id, botId: n.botId, taskId: `${i.id}/${n.id}` };
  const roles = await effectiveTaskRoles(deps.prisma, i.org, scope),
    role = roles.find((r) => r.id === n.assignmentRoleId);
  if (!role) throw Error("执行岗位已失效");
  await bindTaskRole(deps.prisma, i.org, scope, role);
  const bot = await deps.prisma.bot.findFirstOrThrow({
    where: { id: n.botId, userId: i.owner_id, spaceId: i.space_id, archivedAt: null },
    select: { instructions: true },
  });
  const connection = await companyChatModel(deps.prisma, i.org, scope);
  let model: AgentRunModel = { provider: "scripted", id: "scripted" };
  if (connection) {
    const material = await resolveOrganizationModelKey(
      deps,
      scope,
      `organization:${connection.id}`,
      connection.provider,
      connection.modelId,
    );
    model = {
      provider: connection.provider,
      id: connection.modelId,
      apiKey: material.apiKey,
      baseUrl: material.baseUrl,
      headers: material.headers,
      apiProtocol: material.apiProtocol,
      acceptsImages: material.acceptsImages,
      allowPrivateEndpoint: material.allowPrivateEndpoint,
      connectionId: material.connectionId,
    };
  } else if (!runtime.describe().capabilities.scripted) throw Error("请先配置已授权的企业模型");
  const runId = w.lease;
  const prompt = [
    n.name,
    `任务输入：${n.input}`,
    `交付物：${n.output}`,
    `完成标准：${n.criteria}`,
    workflowTableRules(n.criteria).columns.length > 0 &&
      "只交付一张 Markdown 表格，分隔行每列用三个短横线。核对列名为：" +
        workflowTableRules(n.criteria).columns.join("、") +
        "。乘积核对的数值列只填十进制数字，不附加单位。按原始资料如实填写，缺资料时写待确认，不可臆造换算或以零填充。",
    w.input && `上游已交付内容：\n${w.input}`,
  ]
    .filter(Boolean)
    .join("\n");
  const nodeTools = n.nodeTools ?? [];
  const methods = workflowMethodNames(n.input);
  if (methods.length && (!nodeTools.includes("skill_read") || methods.includes("")))
    throw Error("WORKFLOW_METHOD_UNAVAILABLE");
  const tools = builtinAgentTools.filter(
    (t) => t.name === "skill_read" && nodeTools.includes("skill_read"),
  );
  if (nodeTools.includes("read_workflow_input"))
    tools.push({
      name: "read_workflow_input",
      description: "按成果编号读取本节点直接上游已交付的内容。",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
    });
  let output = "";
  signal.throwIfAborted();
  const stream = runTorchlingTurn(
    { ...deps, runtime },
    { ...scope, directModel: true, workflowMethods: methods, messageRef: runId },
    {
      botId: n.botId,
      runId,
      threadId: scope.taskId,
      model,
      prompt,
      instructions: bot.instructions ?? "",
      history: [],
      tools,
      executeTool: async (name, args) => {
        return deps.prisma.$transaction(async (tx) => {
          const [allowed] = await tx.$queryRaw<
            unknown[]
          >`SELECT 1 FROM torchling_governance.workflow_instances i
            JOIN torchling_governance.current_private_coordinators g ON g.org=i.org AND g.owner_id=i.owner_id
              AND g.space_id=i.space_id AND g.revision=i.grant_revision AND g.bot=i.coordinator
            JOIN torchling_governance.workflow_node_runs nr ON nr.instance=i.id
            JOIN torchling_governance.task_role_bindings b ON b.org=i.org AND b.uid=i.owner_id AND b.space=i.space_id
              AND b.bot=${n.botId} AND b.task=${scope.taskId} AND b.role_key=${role.key}
            WHERE i.id=${i.id}::uuid AND i.state='running' AND nr.node=${n.id}::uuid AND nr.lease=${w.lease}::uuid
              AND nr.state='running' AND nr.expires_at>now() AND EXISTS(SELECT FROM torchling_governance.skill_center_bot_roles(i.org,i.owner_id,i.space_id,b.bot) r WHERE r.id=b.role_key)
            FOR SHARE OF i,nr,b`;
          let result: Record<string, unknown> = { error: "节点、任职、工具或资料授权无效" };
          if (allowed && tools.some((t) => t.name === name)) {
            if (
              name === "skill_read" &&
              typeof args.name === "string" &&
              methods.includes(args.name) &&
              args.file === undefined
            ) {
              const matches = await tx.$queryRaw<
                { skillId: string; name: string; content: string; digest: string }[]
              >`
                SELECT s.id AS "skillId",s.name,s.content,encode(sha256(convert_to(s.content,'UTF8')),'hex') AS digest
                FROM torchling_governance.personal_skill_training t
                JOIN torchling_governance.private_skill_workspaces h USING(org,uid,space)
                JOIN public.bots a ON a.id=t.author_bot AND a."userId"=t.uid AND a."spaceId"=t.space AND a."archivedAt" IS NULL
                JOIN public.agent_skills s ON s.id=t.skill AND s."userId"=t.uid AND s."spaceId"=t.space AND s.source='user'
                  AND s."organizationId" IS NULL AND NOT s."allSpaces"
                WHERE t.org=${i.org} AND t.uid=${i.owner_id} AND t.space=${i.space_id} AND t.author_bot=${n.botId}
                  AND ${role.key}=ANY(t.roles) AND s.name=${args.name}
                  AND NOT EXISTS(SELECT 1 FROM public.agent_skill_spaces other WHERE other."skillId"=s.id)
                LIMIT 2`;
              const pin = n.methodPins?.find((s) => s.name === args.name);
              if (
                matches.length === 1 &&
                matches[0]?.content.trim() &&
                pin &&
                pin.skillId === matches[0].skillId &&
                pin.digest === matches[0].digest
              )
                result = matches[0];
            } else if (name === "skill_read" && typeof args.name === "string")
              result =
                (await readTorchRoleSkill(
                  tx,
                  { ...scope, id: w.lease },
                  { name: args.name, file: typeof args.file === "string" ? args.file : undefined },
                )) ?? result;
            if (name === "read_workflow_input" && typeof args.id === "string") {
              const upstream = i.definition.edges
                .filter((e) => !e.maxReturns && e.to === n.id)
                .map((e) => e.from);
              const [artifact] = await tx.$queryRaw<
                { id: string; body: string; sha256: string }[]
              >`SELECT a.id::text,a.body,a.sha256
                FROM torchling_governance.workflow_node_runs p JOIN torchling_governance.workflow_artifacts a
                ON a.instance=p.instance AND a.node=p.node AND a.id=p.artifact AND a.version=p.attempt
                WHERE p.instance=${i.id}::uuid AND p.node::text=ANY(${upstream}::text[]) AND a.id::text=${args.id}
                  AND p.state='completed' AND (p.target IS NULL OR p.target=${n.id}::uuid)`;
              if (artifact) result = artifact;
            }
          }
          await tx.$executeRaw`INSERT INTO torchling_governance.workflow_events(instance,node,kind,actor,note)
            VALUES(${i.id}::uuid,${n.id}::uuid,${result.error ? "tool_denied" : "tool_read"},${n.botId},${JSON.stringify({ tool: name, attempt: w.attempt, role: role.key, artifact: result.id ?? null, skill: result.skillId, digest: result.digest })})`;
          return result;
        });
      },
      onUsage: async (e) => {
        await recordUsage(deps.prisma, e, { ...scope, runId });
      },
    },
    prompt,
    { signal },
  );
  let ended = false;
  for await (const e of stream) {
    signal.throwIfAborted();
    if (e.type === "text") output += e.text;
    if (e.type === "done") {
      output = e.text || output;
      ended = true;
    }
    if (
      (e.type === "tool" && !tools.some((t) => t.name === e.name)) ||
      ["takeover", "ask"].includes(e.type) ||
      output.length > 48000
    )
      throw Error("节点输出不符合交付约定");
  }
  signal.throwIfAborted();
  if (!ended || !output.trim()) throw Error("没有收到完整成果");
  return output;
}
export async function runWorkflows(
  pool: Pool,
  runtime: AgentRuntime,
  deps: Deps,
  signal: AbortSignal,
  onError: () => void,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  await Promise.all([workLoop(org), workLoop(org)]);
  async function workLoop(org: string) {
    while (!signal.aborted) {
      try {
        const work = await next(pool, org);
        if (work) {
          const { run: i, node: n } = work;
          let output: string | undefined,
            methodUnavailable = false;
          try {
            output = await execute(deps, runtime, work, deadlineSignal(90000, signal));
          } catch (error) {
            methodUnavailable =
              error instanceof Error && error.message === "WORKFLOW_METHOD_UNAVAILABLE";
            if (signal.aborted) return;
          }
          await transaction(pool, async (tx) => {
            const current = (
              await tx.query(
                "SELECT i.state FROM torchling_governance.workflow_instances i JOIN torchling_governance.workflow_node_runs n ON n.instance=i.id WHERE i.id=$1 AND n.node=$2 AND n.lease=$3 AND n.state='running' FOR UPDATE OF i,n",
                [i.id, n.id, work.lease],
              )
            ).rows[0];
            if (!current || !["running", "paused"].includes(current.state)) return;
            const scope = { spaceId: i.space_id, userId: i.owner_id, botId: n.botId };
            const role = await tx.query(
              "SELECT id FROM torchling_governance.skill_center_bot_roles($1,$2,$3,$4)",
              [org, scope.userId, scope.spaceId, scope.botId],
            );
            const key =
              n.assignmentRoleId === "ROLE-001" ? "personal-main" : `private/${n.assignmentRoleId}`;
            if (!(await authorized(tx, i)) || !role.rows.some((r) => r.id === key)) {
              await fail(tx, i, n.id, "协调授权或节点任职已失效");
              return;
            }
            if (!output) {
              await fail(
                tx,
                i,
                n.id,
                methodUnavailable
                  ? "指定的自训技能不可用，请核对技能版本、创建 Bot、执行岗位和节点读取授权。更换版本需重新保存和发布。"
                  : "模型调用未完成，请检查任职、模型授权与连接后重试",
              );
              return;
            }
            const issue = checkWorkflowTable(n.criteria, output);
            if (issue) {
              await fail(tx, i, n.id, issue);
              return;
            }
            await deliver(tx, i, n, work.attempt, output);
          });
        }
      } catch {
        if (!signal.aborted) onError();
      }
      await abortableDelay(500, signal);
    }
  }
}
