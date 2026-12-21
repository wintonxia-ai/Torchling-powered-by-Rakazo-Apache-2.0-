import { randomUUID } from "node:crypto";
import type { AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import type { WorkflowDraft } from "@rakazo/contracts";
import { WorkflowDraftSchema, workflowNodeNames } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { effectiveTaskRoles, startPrivateWorkflow, workflowSkillIssues } from "@rakazo/db";

// An execution request must never create a new draft, even when the
// classifier has conflated the workflow designer with the runner.
// Only retry a completed but malformed model answer. Provider failures and
// cancellation propagate. No draft writes occur until a valid response exists.
export async function validatedDraft(generate: (repair: string) => Promise<string | null>) {
  let repair = "";
  for (let pass = 0; pass < 2; pass++) {
    const raw = await generate(repair);
    if (raw == null) return;
    let value: unknown;
    try {
      value = JSON.parse(
        raw
          .trim()
          .replace(/^\x60\x60\x60(?:json)?\s*/i, "")
          .replace(/\s*\x60\x60\x60$/, ""),
      );
    } catch {
      repair = "上次输出不是有效 JSON。请重新生成完整的 JSON 对象，不加解释。";
      continue;
    }
    const result = WorkflowDraftSchema.safeParse(value);
    if (result.success) return result.data;
    repair =
      "上次草稿未通过格式校验。请按原要求重新生成，检查以下字段：" +
      result.error.issues
        .slice(0, 8)
        .map((i) => i.path.join(".") + " (" + i.code + ")")
        .join("、");
  }
}

export function workflowRunCommand(message: string) {
  const text = message.trim();
  if (
    /(?:不要|不必|暂不|不允许|禁止|无需|请勿|不)(?:实际|立即|直接|真的)?(?:运行|启动|执行)|仅(?:仅)?(?:讨论|解释|分析)|如何(?:运行|启动)|怎么(?:运行|启动)/u.test(
      text,
    )
  )
    return false;
  return (
    /^(?:(?:请|请你|帮我|麻烦你|我想|我要|马上|直接|现在|立即|给我)\s*)*(?:运行|启动|执行)(?:一次|一下)?[^。；！？\n]{0,70}工作流(?!程|图|示意)/u.test(
      text,
    ) ||
    /(?:^|[，。；\n])\s*(?:现授权你|请你|请|帮我)?(?:立即|现在|直接)?(?:启动|运行|执行)[^。；！？\n]{0,30}工作流(?!程|图|示意)/u.test(
      text,
    )
  );
}

export async function workflowRunEntry(
  db: Pick<PrismaClient, "$queryRaw">,
  org: string,
  scope: Scope,
  message: string,
) {
  const [home] = await db.$queryRaw<{ active: boolean }[]>`SELECT EXISTS (
     SELECT 1 FROM torchling_governance.current_private_coordinators c
     WHERE c.org=h.org AND c.owner_id=h.uid AND c.space_id=h.space AND c.bot=h.main_bot
   ) AS active FROM torchling_governance.private_skill_workspaces h
   WHERE h.org=${org} AND h.uid=${scope.userId} AND h.space=${scope.spaceId} AND h.main_bot=${scope.botId}`;
  if (!home) return "当前 Bot 没有工作流协调权。请回到本空间的主 Bot 或组织负责人会话。";
  const link = "[打开工作流管理](/app/" + encodeURIComponent(scope.botId) + "?workflows)";
  const name = message.match(/(?:工作流\s*)?[「“"]([^」”"\n]{1,180})[」”"]/u)?.[1];
  const rev = message.match(/(?:修订|版本)\s*(?:号|为)?\s*(\d{1,9})(?![\d.])/u)?.[1];
  if (name) {
    const versions = await db.$queryRaw<
      { revision: number }[]
    >`SELECT revision FROM torchling_governance.workflow_releases
      WHERE org=${org} AND owner_id=${scope.userId} AND space_id=${scope.spaceId} AND definition->>'name'=${name}
        AND (${rev ?? null}::int IS NULL OR revision=${rev ?? null}::int) LIMIT 2`;
    if (!versions.length)
      return (
        "当前空间未找到指定的已发布版本，未启动。请在" +
        link +
        "的「版本与运行」中核对名称和修订号。"
      );
    if (versions.length > 1)
      return "匹配到多个已发布版本，未启动。请在" + link + "的「版本与运行」中选择具体版本。";
  }
  return (
    (name ? "已找到匹配的已发布版本。" : "") +
    "当前尚未启动。" +
    link +
    "，进入「版本与运行」，" +
    (home.active ? "" : "先核对主 Bot 的协调授权，") +
    "核对版本和输入后点击「启动」并确认。"
  );
}

// Explicit creation starts a fresh draft even when this conversation already designed one.
export function workflowDesignCommand(message: string): "create" | "edit" | null {
  const text = message.trim();
  if (
    /(?:不要|请勿|不用|无需)(?:实际|真的|直接)?(?:生成|修改|更改|创建|保存|新建|调整)|工作流程图|工作流示意图|怎么(?:修改|创建|生成)|如何(?:修改|创建|生成)/u.test(
      text,
    )
  )
    return null;
  const action = text.replace(/^(?:(?:请|帮我|给我|麻烦你|我想|我需要)\s*)+/u, "");
  if (
    /^(?:把|将)(?:刚才|刚刚|上次|上一轮|当前|这个|该|这条|这份|此)(?:(?:生成|创建|新建|设计|保存|修改)的?)?(?:这个|这份|这条|的)?(?:工作流|流程|工作流草稿)[\s\S]{0,160}?(?:改为|改成|调整|更换|替换|增加|添加|删除|移除|改一下|改掉|加上|换成|修改|改到)/u.test(
      action,
    )
  )
    return "edit";
  if (
    /^(?:调整|修改|更新|优化)(?:一下)?(?:刚才|刚刚|上次|上一轮|当前)(?:生成|创建|新建|设计|保存|修改)?的?(?:工作流|流程)/u.test(
      action,
    )
  )
    return "edit";
  const match =
    /^(?:(?:再|请|帮我|给我|麻烦你|我想|我需要)\s*)*(新建|另建|创建|生成|设计|编排|调整|修改|更新|优化)(一下|一份|一个|一条|一套|另一个|这个|这条|该|此|现有的)?\s*(?:多\s*Bot\s*(?:协作)?|跨\s*Bot\s*|Bot\s*之间的)?工作流/iu.exec(
      text,
    );
  if (!match) return null;
  if (/^(这个|这条|该|此|现有的)$/.test(match[2] ?? "")) return "edit";
  return /^(调整|修改|更新|优化)$/.test(match[1]!) ? "edit" : "create";
}

// A short step edit is meaningful only immediately after a confirmed draft
// response in this thread. Never choose an unrelated "latest" workspace draft.
export function workflowStepEdit(message: string) {
  const text = message.trim();
  return (
    !/(?:不要|请勿|不用|无需|怎么|如何|能否|是否|[?？])/u.test(text) &&
    /^(?:(?:再|请|帮我|麻烦你|把|将|修改|调整|更新|给)\s*)*(?:第[一二三四五六七八九十百0-9]+(?:步|个?节点)|最后一(?:步|个节点)|上一步|这个节点)[^。！？]{0,120}(?:改为|改成|换成|替换|调整为|增加|加上|删除|移除|改到)/u.test(
      text,
    )
  );
}

export async function workflowFollowup(
  db: PrismaClient,
  org: string,
  scope: Scope & { messageRef: string },
  thread: string,
) {
  const [previous] = await db.$queryRaw<{ draft_id: string }[]>`
    SELECT e.draft_id FROM public.messages m
    JOIN public.messages prev ON prev."threadId"=m."threadId" AND prev.seq=m.seq-1 AND prev.role='bot'
    JOIN torchling_governance.workflow_design_events e ON e.run=prev."runId" AND e.thread=m."threadId"
    JOIN torchling_governance.workflow_draft_revisions d ON d.org=e.org AND d.owner_id=e.owner_id
      AND d.draft_id=e.draft_id AND d.revision=e.revision AND d.space_id=${scope.spaceId}
    JOIN public.threads t ON t.id=m."threadId" AND t."botId"=${scope.botId} AND t."spaceId"=d.space_id AND t."userId"=e.owner_id
    WHERE m.id=${scope.messageRef} AND m."threadId"=${thread} AND e.org=${org} AND e.owner_id=${scope.userId}`;
  return previous?.draft_id;
}

type Option = {
  id: string;
  name: string;
  roles: { id: string; name: string; output: string; criteria: string }[];
};

export function bindDraftTasks(draft: WorkflowDraft, options: Option[], prior?: WorkflowDraft) {
  for (const n of draft.nodes.filter((n) => n.kind === "BOT_TASK")) {
    const previous = prior?.nodes.find((old) => old.kind === "BOT_TASK" && old.id === n.id);
    const byName = options.filter((b) => b.name === n.botId);
    const bot =
      options.find((b) => b.id === n.botId) ?? (byName.length === 1 ? byName[0] : undefined);
    const roles = bot?.roles ?? [];
    // Names are display data. Resolve them only inside this Bot's active appointments.
    const ref = n.assignmentRoleId?.trim() || n.role.trim();
    const exact = roles.find((r) => r.id === ref);
    const names = roles.filter((r) => r.name === ref || r.name.split(/\s*[/／]\s*/u).includes(ref));
    const priorId = previous?.botId === bot?.id ? previous?.assignmentRoleId : undefined;
    const role = ref
      ? (exact ?? (names.length === 1 ? names[0] : undefined))
      : priorId
        ? roles.find((r) => r.id === priorId)
        : roles.length === 1
          ? roles[0]
          : undefined;
    n.botId = bot?.id ?? "";
    n.role = role?.name ?? "";
    if (!role) {
      delete n.assignmentRoleId;
      continue;
    }
    n.assignmentRoleId = role.id;
    if (!n.output && !n.roleFieldOverrides?.includes("output")) n.output = role.output;
    if (!n.criteria && !n.roleFieldOverrides?.includes("criteria")) n.criteria = role.criteria;
  }
}

type Scope = { spaceId: string; userId: string; botId: string };
export async function designWorkflow(
  db: PrismaClient,
  runtime: AgentRuntime,
  org: string,
  scope: Scope,
  req: AgentRunRequest,
  message: string,
  signal: AbortSignal,
  followupId?: string,
  charterText = "",
) {
  const { userId: uid, spaceId: space, botId } = scope;
  const home = await db.$queryRaw<
    unknown[]
  >`SELECT 1 FROM torchling_governance.current_private_coordinators WHERE org=${org} AND owner_id=${uid} AND space_id=${space} AND bot=${botId}`;
  if (!home.length) return null;
  const saved = await db.$queryRaw<
    { draft_id: string; revision: number }[]
  >`SELECT draft_id,revision FROM torchling_governance.workflow_design_events WHERE org=${org} AND owner_id=${uid} AND thread=${req.threadId} AND run=${req.runId}`;
  // Chat links open in a new tab. A bare /app points at the personal home
  // and cannot restore the originating private AI organization's Space.
  const editor = (id: string) =>
    "/app/" + encodeURIComponent(botId) + "?workflows&workflow-draft=" + id;
  const link = (id: string, revision: number) =>
    "已保存工作流草稿（修订 " + revision + "）。[打开流程设计器](" + editor(id) + ")";
  if (saved[0]) return link(saved[0].draft_id, saved[0].revision);
  const command = followupId ? "edit" : workflowDesignCommand(message);
  if (!command && workflowStepEdit(message))
    return "请在生成工作流的会话中指定要修改的工作流，或打开目标草稿后调整节点。没有保存变更。";
  const [prior] =
    command !== "edit"
      ? []
      : await db.$queryRaw<{ draft_id: string; revision: number; definition: WorkflowDraft }[]>`
    SELECT d.draft_id,d.revision,d.definition FROM torchling_governance.workflow_draft_revisions d WHERE d.org=${org} AND d.owner_id=${uid} AND (d.space_id=${space} OR (d.space_id IS NULL AND EXISTS(SELECT 1 FROM torchling_governance.personal_workspaces WHERE org=${org} AND uid=${uid} AND space=${space}))) AND d.draft_id=coalesce(${followupId ?? null}::uuid,(SELECT draft_id FROM torchling_governance.workflow_design_events WHERE org=${org} AND owner_id=${uid} AND thread=${req.threadId} ORDER BY created_at DESC LIMIT 1)) ORDER BY d.revision DESC LIMIT 1`;
  if (command === "edit" && !prior)
    return "当前对话还没有关联工作流草稿。请在创建草稿的主 Bot 对话中调整，或从能力中心打开该草稿。";
  const bots = await db.bot.findMany({
    where: { userId: uid, spaceId: space, archivedAt: null },
    select: { id: true, name: true },
    orderBy: { id: "asc" },
  });
  const options = await Promise.all(
    bots.map(async (b) => ({
      ...b,
      roles: (await effectiveTaskRoles(db, org, { ...scope, botId: b.id })).map((r) => ({
        id: r.id,
        name: r.name,
        output: r.output,
        criteria: r.criteria,
      })),
    })),
  );
  let draft: WorkflowDraft;
  if (runtime.describe().capabilities.scripted) {
    if (prior)
      return (
        "当前脚本模型支持生成分步草稿。请在[流程设计器](" +
        editor(prior.draft_id) +
        ")调整已有草稿，或切换企业配置的模型后继续对话。"
      );
    const steps = message
      .replace(/^.*?工作流[：:\s]*/u, "")
      .split(/\s*(?:→|->|；|然后|再由)\s*/u)
      .filter(Boolean)
      .slice(0, 12);
    const nodes = ["开始", ...(steps.length ? steps : ["执行任务"]), "结束"].map((title, i, a) => {
      const b = options.find((o) => title.includes(o.name)),
        role =
          b?.roles.find((r) => title.includes(r.name)) ??
          (b?.roles.length === 1 ? b.roles[0] : undefined);
      return {
        id: randomUUID(),
        name: title.slice(0, 120),
        kind:
          i === 0
            ? ("START" as const)
            : i === a.length - 1
              ? ("END" as const)
              : ("BOT_TASK" as const),
        x: 24 + 170 * i,
        y: 60,
        botId: b?.id ?? "",
        role: role?.name ?? "",
        assignmentRoleId: role?.id,
        input: "",
        output: role?.output ?? "",
        criteria: role?.criteria ?? "",
      };
    });
    draft = {
      schemaVersion: 1,
      name: steps[0]?.slice(0, 110) || "新工作流",
      goal: message.trim().slice(0, 1500),
      category: "",
      nodes,
      edges: nodes
        .slice(1)
        .map((n, i) => ({ from: nodes[i]!.id, to: n.id, condition: "", maxReturns: 0 })),
    };
  } else {
    const sample = {
      schemaVersion: 1,
      name: "流程名称",
      goal: "员工希望各 Bot 协作达成的结果与验收要求",
      category: "",
      nodes: [
        {
          id: "UUID",
          kind: "START",
          name: "开始",
          x: 24,
          y: 60,
          botId: "",
          role: "",
          input: "",
          output: "",
          criteria: "",
        },
        {
          id: "另一个UUID",
          kind: "BOT_TASK",
          name: "执行步骤",
          x: 270,
          y: 60,
          botId: "bots[].id",
          role: "对应岗位名称",
          assignmentRoleId: "该 Bot 的 roles[].id",
          input: "本节点应执行的具体任务和已知输入",
          output: "交付成果",
          criteria: "完成标准",
        },
      ],
      edges: [{ from: "节点UUID", to: "节点UUID", condition: "", maxReturns: 0 }],
    };
    const instructions =
      "按用户目标编排工作流，只返回可编辑的 JSON 草稿。结构示例 " +
      JSON.stringify(sample) +
      "。节点类型 " +
      Object.keys(workflowNodeNames).join("、") +
      "。使用合法 UUID。用 goal 简要记录用户的目标、交接顺序和验收要求，不得编造。修改原稿时保留已有节点 ID。只修改用户指定的分工、目标或连线。每个 BOT_TASK 都要把 bots 中执行者的 id 原样填入 botId，该 Bot 的 roles 清单中对应岗位的 id 原样填入 assignmentRoleId，岗位名填入 role。只有一个岗位时直接选用该岗位。使用完整的输入、输出、完成标准。只有用户未给出资料且无从确定时才留空。包含一个 START 和一个 END，用 edges 连接所有节点，普通连线 condition 为空字符串，maxReturns 为 0。直接上游成果由平台传递。你只设计流程，禁止代替执行者预计算答案。所有节点的输入、交付物和验收标准都只写方法与要求，不得把用户未提供的中间数值或最终答案填入草稿。原始样例、单号等仅填在使用它们的首个节点，后续节点必须引用上游实际交付的数据，不能提前复制上游结果。修改时 goal 必须综合原稿目标与本次修改，保留完整业务目标、原始输入、分工和验收，不可仅复述修改指令。只返回 JSON，不附说明。";
    const generated = await validatedDraft(async (repair) => {
      signal.throwIfAborted();
      const runId = req.runId + (repair ? "/workflow-design-repair" : "/workflow-design");
      let raw = "",
        done = false;
      for await (const e of runtime.run(
        {
          botId,
          threadId: runId,
          runId,
          model: req.model,
          tools: [],
          history: [],
          instructions: [
            charterText,
            instructions,
            "节点使用真实格式的 UUID v4，连线引用相同 UUID。每个节点都必须包含 id、kind、name、x、y、botId、role、input、output、criteria，坐标为 0 到 8000 的整数。无值字符串用空串，非任务节点省略 assignmentRoleId。",
            repair,
          ].join("\n"),
          prompt: JSON.stringify({ request: message, bots: options, current: prior?.definition }),
          onUsage: req.onUsage,
          onProviderDispatch: req.onProviderDispatch,
        },
        { signal },
      )) {
        if (e.type === "text") raw += e.text;
        if (e.type === "done") {
          raw = e.text || raw;
          done = true;
          break;
        }
        if (raw.length > 100000) break;
      }
      return done && raw.length <= 100000 ? raw : null;
    });
    signal.throwIfAborted();
    if (!generated) return "设计器未返回符合格式的工作流，本次没有保存草稿。请重试。";
    draft = generated;
    if (!draft.goal && prior?.definition.goal) draft.goal = prior.definition.goal;
    bindDraftTasks(draft, options, prior?.definition);
  }
  const id = prior?.draft_id ?? randomUUID(),
    revision = prior?.revision ?? 0;
  return db.$transaction(async (tx) => {
    const admitted = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM torchling_governance.current_private_coordinators WHERE org=${org} AND owner_id=${uid} AND space_id=${space} AND bot=${botId} FOR SHARE`;
    if (!admitted.length) return "主 Bot 或空间权限已变更，请重新打开工作台。";
    await startPrivateWorkflow.intent.checkEntry({
      kind: "workflow",
      trigger: revision ? "08" : "05",
      phase: "preview",
      org,
      actor: uid,
      space,
      tx,
      version: String(revision + 1),
      data: { id, draft },
    });
    const event =
      await tx.$executeRaw`INSERT INTO torchling_governance.workflow_design_events(org,owner_id,thread,run,draft_id,revision) VALUES(${org},${uid},${req.threadId},${req.runId},${id}::uuid,${revision + 1}::int) ON CONFLICT DO NOTHING`;
    if (!event) {
      const [existing] = await tx.$queryRaw<
        { draft_id: string; revision: number }[]
      >`SELECT draft_id,revision FROM torchling_governance.workflow_design_events WHERE org=${org} AND owner_id=${uid} AND thread=${req.threadId} AND run=${req.runId}`;
      return link(existing!.draft_id, existing!.revision);
    }
    const skillIssues = await workflowSkillIssues(tx, org, scope, draft, "save");
    const ok =
      await tx.$executeRaw`INSERT INTO torchling_governance.workflow_draft_revisions(space_id,org,owner_id,draft_id,revision,definition) SELECT ${space}, ${org},${uid},${id}::uuid,${revision + 1}::int,${JSON.stringify(draft)}::jsonb WHERE ${revision}::int=(SELECT coalesce(max(revision),0) FROM torchling_governance.workflow_draft_revisions WHERE org=${org} AND owner_id=${uid} AND draft_id=${id}::uuid) ON CONFLICT DO NOTHING`;
    if (!ok) throw Error("画布已有较新的修改，请从最新版继续设计");
    const tasks = draft.nodes.filter((n) => n.kind === "BOT_TASK");
    const assigned = tasks.filter((n) => n.botId && n.assignmentRoleId);
    return (
      "「" +
      draft.name +
      "」有 " +
      tasks.length +
      " 个 Bot 任务，其中 " +
      assigned.length +
      " 个已指定 Bot 和岗位。" +
      skillIssues.join("；") +
      link(id, revision + 1)
    );
  });
}
