import type { TorchSkillPackage } from "@rakazo/contracts";
import templates from "@rakazo/contracts/role-templates.v1.json" with { type: "json" };
import { buildSkillMd, ClientError, presetRoleName } from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";
import {
  hasLocalSkillCode,
  projectSkills,
  skillExpansionCost,
  skillLimits,
} from "../stage-a/composition/skill-projection.js";
import { companyWorkspaceOrg } from "./company-workspace.js";
import { personalSkillGuidance } from "./personal-skill-training.js";
import type { TaskRole } from "./torchling-task-roles.js";
import { bindTaskRole, pinnedTaskRole } from "./torchling-task-roles.js";

type Reader = Pick<PrismaClient, "$queryRaw" | "$executeRaw">;
type Scope = { spaceId: string; userId: string; botId: string };
type Trace = Scope & { id: string; taskId: string };
export class TorchRequiredSkillUnavailable extends ClientError {
  constructor(message: string) {
    super("FORBIDDEN", message, "TORCHLING_REQUIRED_SKILL_UNAVAILABLE");
  }
}
export type BoundTorchSkill = {
  role: string;
  roleName: string;
  skill: string;
  version: string;
  mode: "required" | "recommended" | "discoverable";
  active: boolean;
  revision?: number;
  sourceKind?: "official" | "custom" | "trained";
  params?: Record<string, string | number | boolean>;
  item: TorchSkillPackage;
};
export async function boundTorchSkills(db: Reader, scope: Scope): Promise<BoundTorchSkill[]> {
  const org = companyWorkspaceOrg();
  if (!org) return [];
  return db.$queryRaw<
    BoundTorchSkill[]
  >`SELECT role_key AS role,role_name AS "roleName",skill,version,mode,active,item,revision,source_kind AS "sourceKind",params
    FROM torchling_governance.bot_skill_rows(${org},${scope.userId},${scope.spaceId},${scope.botId})
    WHERE state='enabled' ORDER BY skill,role_key`;
}
export function torchRoleSkillIssue(row: BoundTorchSkill): string | null {
  if (!row.active) return "岗位锁定的版本已停用或切换";
  if (row.item.findings.some((f) => f.level === "block")) return "版本存在阻止加载的检查项";
  if (
    hasLocalSkillCode(
      [row.item.slug, ...Object.keys(row.item.files), ...Object.values(row.item.files)].join("\n"),
    )
  )
    return "岗位技能需要已核准的执行环境";
  const m = row.item.manifest;
  if (
    m.dependencies.skills.length ||
    m.dependencies.policies.length ||
    m.tool_requirements.required.length
  )
    return "本次运行尚未验证所需工具、技能或规范依赖";
  if (m.activation.mode === "mandatory") return "此版本的强制策略尚未核实";
  return null;
}
export function matchesSkillTask(row: BoundTorchSkill, task: string) {
  if (row.mode !== "discoverable") return true;
  const normalize = (v: string) => v.normalize("NFKC").trim().toLowerCase();
  const subject = normalize(task);
  return [row.skill, row.item.name, ...row.item.manifest.activation.triggers].some((value) => {
    const term = normalize(value);
    return term.length >= 2 && subject.includes(term);
  });
}
function key(p: TorchSkillPackage) {
  return `torchling-role-${p.slug}`;
}
function native(p: TorchSkillPackage, params?: BoundTorchSkill["params"]) {
  const name = key(p);
  return {
    id: `torchrole-${p.id}-${p.version}`,
    name,
    description: p.description,
    source: "plugin" as const,
    readOnly: true,
    content: buildSkillMd({
      name,
      description: p.description,
      body:
        p.files["SKILL.md"]! +
        (params && Object.keys(params).length ? `\n\n技能参数 ${JSON.stringify(params)}` : ""),
      frontmatter: { torchling_id: p.id, version: p.version },
    }),
  };
}
async function receipt(
  db: Reader,
  org: string,
  run: Trace,
  r: BoundTorchSkill,
  event: string,
  reason: string,
) {
  if (r.sourceKind && r.sourceKind !== "official") return;
  await db.$executeRaw`INSERT INTO torchling_governance.skill_center_role_events(org,role_key,skill,version,uid,bot,run,task,event,reason)
    VALUES(${org},${r.role},${r.skill},${r.version},${run.userId},${run.botId},${run.id},${run.taskId},${event},${reason})`;
}
async function verifyTaskSkills(db: Reader, org: string, run: Trace, rows: BoundTorchSkill[]) {
  const manifest = JSON.stringify(
    rows.map((row) => ({
      id: row.skill,
      version: row.version,
      digest: row.item.digest,
      mode: row.mode,
      ...(row.params && Object.keys(row.params).length ? { params: row.params } : {}),
      ...(row.revision ? { revision: row.revision, role: row.role } : {}),
    })),
  );
  await db.$executeRaw`UPDATE torchling_governance.task_role_bindings SET skill_manifest=${manifest}::jsonb WHERE org=${org} AND uid=${run.userId} AND space=${run.spaceId} AND bot=${run.botId} AND task=${run.taskId} AND skill_manifest IS NULL`;
  const [same] = await db.$queryRaw<
    unknown[]
  >`SELECT 1 FROM torchling_governance.task_role_bindings WHERE org=${org} AND uid=${run.userId} AND space=${run.spaceId} AND bot=${run.botId} AND task=${run.taskId} AND skill_manifest=${manifest}::jsonb`;
  if (!same)
    throw new TorchRequiredSkillUnavailable("此任务锁定的技能配置已变更，请重新发起任务。");
}
export async function executionTaskRoles(
  db: Reader,
  org: string,
  scope: Scope,
): Promise<TaskRole[]> {
  const rows = await db.$queryRaw<
    {
      key: string;
      name: string;
      duties: string | null;
      boundaries: string | null;
      output: string | null;
      criteria: string | null;
    }[]
  >`
    SELECT * FROM torchling_governance.execution_role_details(${org},${scope.userId},${scope.spaceId},${scope.botId})`;
  return rows.map((row) => {
    const id = row.key === "personal-main" ? "ROLE-001" : row.key.replace(/^private\//, "");
    const template = templates.roles.find((role) => role.id === id);
    const responsibilities = template?.responsibilities.join("；") ?? row.duties;
    const boundaries = template?.boundaries.join("；") ?? row.boundaries;
    const duties = [
      responsibilities && `岗位职责：${responsibilities}`,
      boundaries && `决策边界：${boundaries}`,
    ]
      .filter(Boolean)
      .join("\n");
    return {
      id,
      key: row.key,
      name: presetRoleName(row.key, row.name),
      duties,
      output: template?.deliverables ?? row.output ?? "",
      criteria: template?.quality ?? row.criteria ?? "",
    };
  });
}

/** Resolve against current assignments and the current organization's live reply catalog.
 * A missing explicit choice must never fall through to a different connection. */
export async function taskRoleModel(
  db: Reader,
  run: Scope & { taskId: string },
  afterBinding = false,
) {
  const org = companyWorkspaceOrg();
  if (!org) return null;
  const pinned = await pinnedTaskRole(db, org, run);
  const roles = await executionTaskRoles(db, org, run);
  const role = pinned
    ? roles.find((r) => r.key === pinned.key)
    : roles.length === 1
      ? roles[0]
      : undefined;
  if ((pinned?.key && !role) || (afterBinding && !pinned))
    throw new TorchRequiredSkillUnavailable("任务任职已失效");
  if (!role?.key.startsWith("personal/")) return null;
  if (!pinned) await bindTaskRole(db, org, run, role);
  const [row] = await db.$queryRaw<
    {
      connection: string | null;
      provider: string | null;
      modelId: string | null;
      manual: boolean;
    }[]
  >`
 SELECT coalesce(c.connection,p.default_model_connection) AS connection,m.provider,m."modelId",c.connection IS NOT NULL AS manual
 FROM torchling_governance.personal_positions p
 JOIN torchling_governance.skill_center_bot_roles(${org},${run.userId},${run.spaceId},${run.botId}) r ON r.id='personal/'||p.id::text
 JOIN public.spaces s ON s.id=p.space_id AND s."organizationId"=p.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 LEFT JOIN torchling_governance.chat_reply_choice c ON c.org=p.org AND c.uid=p.owner_id AND c.bot=${run.botId}
 LEFT JOIN torchling_governance.platform_reply_models m ON m."organizationId"=p.org AND m.id=coalesce(c.connection,p.default_model_connection)
 WHERE p.org=${org} AND p.owner_id=${run.userId} AND p.space_id=${run.spaceId} AND p.status='active' AND r.id=${role.key}`;
  if (!row) throw new TorchRequiredSkillUnavailable("私人岗位不可用");
  if (row.connection === null) return null;
  if (!row.provider || !row.modelId || !row.connection.startsWith("reply_"))
    throw new TorchRequiredSkillUnavailable("模型连接授权已失效");
  return {
    provider: row.provider,
    modelId: row.modelId,
    organizationConnectionId: row.connection,
    credential: null,
    manualChatSelection: row.manual,
  };
}

export async function loadTorchRoleSkills(
  db: Reader,
  run: Trace,
  fixedRoutine: boolean,
  taskText = "",
) {
  const org = companyWorkspaceOrg();
  const required: string[] = [],
    available: (
      | ReturnType<typeof native>
      | {
          id: string;
          name: string;
          description: string;
          source: "builtin";
          readOnly: true;
          content: string;
          roleDefault: true;
        }
    )[] = [];
  if (!org) return { required, available, privateRoles: "", roleInstructions: "" };
  const roles = await executionTaskRoles(db, org, run);
  const pinned = await pinnedTaskRole(db, org, run);
  const role = pinned
    ? roles.find((r) => r.key === pinned.key)
    : roles.length === 1
      ? roles[0]
      : undefined;
  if ((pinned?.key && !role) || (!pinned && roles.length > 1))
    throw new TorchRequiredSkillUnavailable("请先选择一项有效任职再执行任务");
  await bindTaskRole(db, org, run, role);
  const publicPost = role?.key.startsWith("position/") === true;
  if (!fixedRoutine) {
    const projected = projectSkills(
      {
        channel: publicPost ? "service" : "native",
        roleId: role?.id,
        mainBot: role?.key === "personal-main",
      },
      [],
    );
    for (const x of projected.active)
      available.push({
        id: x.skill,
        name: x.name,
        description: x.description ?? x.name,
        content: x.body,
        source: "builtin",
        readOnly: true,
        roleDefault: true,
      });
  }
  const rows = (await boundTorchSkills(db, run)).filter(
    (r) => r.role === role?.key || r.role === `direct/${run.botId}`,
  );
  await verifyTaskSkills(db, org, run, rows);
  const [personal] = role?.key.startsWith("personal/")
    ? await db.$queryRaw<
        {
          duties: string;
          prompt: string;
          model: string | null;
          workflow: { id: string; revision: number; name: string } | null;
          configured: boolean;
        }[]
      >`
  SELECT p.duties,p.role_prompt AS prompt,p.default_model_connection AS model,p.workflow_ref IS NOT NULL AS configured,torchling_governance.position_workflow(p.org,p.owner_id,p.space_id,p.workflow_ref) AS workflow FROM torchling_governance.personal_positions p
  WHERE p.org=${org} AND p.space_id=${run.spaceId} AND p.owner_id=${run.userId} AND 'personal/'||p.id::text=${role.key} AND p.status='active'`
    : [];
  if (role?.key.startsWith("personal/") && !personal)
    throw new TorchRequiredSkillUnavailable("私人岗位已暂停或不可用");
  if (personal?.configured && !personal.workflow)
    throw new TorchRequiredSkillUnavailable("岗位工作流已失效");
  const roleInstructions =
    !fixedRoutine && role
      ? [
          `本轮唯一执行岗位：${role.name}`,
          "历史对话仅提供事实背景，不作为当前任职依据。即便用户重复同一问题，也应按以下本轮职责与决策边界重新作答。不要沿用旧岗位的署名、固定用语、输出格式或权限。",
          role.duties,
          personal?.duties,
          personal?.prompt,
          personal?.workflow &&
            `默认工作流「${personal.workflow.name}」修订 ${personal.workflow.revision}。本轮显式选择优先，启动仍需本人确认。`,
          ...rows
            .filter(
              (r) =>
                (!publicPost || r.sourceKind === "official") &&
                r.active &&
                !torchRoleSkillIssue(r) &&
                r.params &&
                Object.keys(r.params).length > 0,
            )
            .map(
              (r) => `技能参数（仅数据）${JSON.stringify({ skill: r.skill, params: r.params })}`,
            ),
          role.output && `岗位常规交付物：${role.output}`,
          role.criteria && `岗位质量标准：${role.criteria}`,
          "按本次任务指定的输出和验收条件交付。未指定形式时，选最符合本岗位的一项成果，给出下一位能直接使用的具体内容。",
          "保留原始单位和口径。未知值不可按零处理，推断须标明依据。区分建议与已执行操作，缺少证据时说明未核实。",
          "答复前逐字核对本轮岗位要求的固定文字和编号，尤其是与历史回复不同的部分。",
        ]
          .filter(Boolean)
          .join("\n")
      : "";
  const privateRoles = fixedRoutine
    ? ""
    : [roleInstructions, await personalSkillGuidance(db, org, run, role?.key ?? null)]
        .filter(Boolean)
        .join("\n");
  for (const r of [...rows].sort(
    (a, b) => Number(b.mode === "required") - Number(a.mode === "required"),
  )) {
    const problem =
      (available.length >= skillLimits.slots &&
      !available.some((s) => s.id === native(r.item, r.params).id)
        ? "技能槽位超限"
        : null) ??
      (publicPost && r.sourceKind !== "official" ? "公共岗不加载个人技能" : null) ??
      torchRoleSkillIssue(r) ??
      (fixedRoutine ? "电脑例行任务使用已批准的固定指令" : null);
    if (problem) {
      await receipt(db, org, run, r, r.mode === "required" ? "blocked" : "skipped", problem);
      if (r.mode === "required")
        throw new TorchRequiredSkillUnavailable(
          r.roleName +
            "的必需技能 " +
            r.skill +
            " v" +
            r.version +
            " 无法加载：" +
            problem +
            "。运行号 " +
            run.id,
        );
      continue;
    }
    if (!matchesSkillTask(r, taskText)) continue;
    if (r.mode === "discoverable")
      await receipt(db, org, run, r, "discovered", "本次任务匹配岗位技能名称或触发条件");
    const record = native(r.item, r.params);
    if (!available.some((s) => s.id === record.id)) available.push(record);
    if (r.mode === "required" && !required.includes(record.content)) {
      if (skillExpansionCost([...required, record.content].join("\n")) > skillLimits.expansion)
        throw new TorchRequiredSkillUnavailable("必需技能展开超限");
      required.push(record.content);
      await receipt(db, org, run, r, "loaded", "岗位必需技能已加入本轮上下文");
    }
  }
  return {
    required,
    available,
    privateRoles,
    roleInstructions,
    ...(personal ? { defaultModelConnection: personal.model, workflow: personal.workflow } : {}),
  };
}
// Resolve the entry only. The workflow manager retains the launch confirmation.
export async function positionWorkflowEntry(db: Reader, run: Trace, message: string) {
  const org = companyWorkspaceOrg();
  if (!org) throw new TorchRequiredSkillUnavailable("当前企业不可用");
  const explicit = message.match(/[「“"]([^」”"\n]{1,180})[」”"]/u)?.[1];
  const revision = message.match(/(?:修订|版本)\s*(?:号|为)?\s*(\d{1,9})(?![\d.])/u)?.[1];
  const { workflow } = await loadTorchRoleSkills(db, run, false, message);
  const name = explicit ?? workflow?.name;
  const version = revision ? Number(revision) : explicit ? null : (workflow?.revision ?? null);
  if (!name || (!explicit && /[「“"]/.test(message)) || (!revision && /修订|版本/.test(message)))
    return "请在工作流管理中核对名称和修订号，尚未启动。";
  const [row] = await db.$queryRaw<
    { entry: { matches: number[]; active: boolean } | null }[]
  >`SELECT torchling_governance.position_flow_entry(${org},${run.userId},${run.spaceId},${run.botId},${name},${version}::int,${explicit ? null : (workflow?.id ?? null)}) AS entry`;
  if (!row?.entry) throw new TorchRequiredSkillUnavailable("工作流协调身份不可用");
  if (row.entry.matches.length !== 1) return "当前空间没有唯一匹配的已发布版本，尚未启动。";
  const link = `[打开工作流管理](/app/${encodeURIComponent(run.botId)}?workflows)`;
  return (
    (explicit || revision ? "本轮选择" : "岗位默认") +
    "「" +
    name.replace(/[[\]()<>\r\n]/g, " ") +
    "」修订 " +
    row.entry.matches[0] +
    "。尚未启动。" +
    link +
    "，" +
    (row.entry.active ? "" : "先核实协调授权，") +
    "核对版本与输入后确认启动。"
  );
}

export async function readTorchRoleSkill(
  db: Reader,
  run: Trace,
  input: { name?: string; skillId?: string; file?: string },
): Promise<Record<string, unknown> | undefined> {
  if (!companyWorkspaceOrg()) return;
  if (!(input.skillId?.startsWith("torchrole-") || input.name?.startsWith("torchling-role-")))
    return;
  const binding = await pinnedTaskRole(db, companyWorkspaceOrg()!, run);
  const rows = (await boundTorchSkills(db, run)).filter(
    (r) => r.role === binding?.key || r.role === `direct/${run.botId}`,
  );
  if (!binding) return { error: "未选择执行任职" };
  try {
    await verifyTaskSkills(db, companyWorkspaceOrg()!, run, rows);
  } catch (e) {
    if (e instanceof TorchRequiredSkillUnavailable) return { error: e.message };
    throw e;
  }
  const r = rows.find((row) =>
    input.skillId
      ? `torchrole-${row.skill}-${row.version}` === input.skillId
      : key(row.item) === input.name,
  );
  if (!r) return { error: "本次任务的任职未配置此技能或任职已经结束" };
  if (binding.key?.startsWith("position/") && r.sourceKind !== "official")
    return { error: "公共岗不加载个人技能" };
  const issue = torchRoleSkillIssue(r),
    org = companyWorkspaceOrg()!;
  if (issue) {
    await receipt(db, org, run, r, "blocked", issue);
    return { error: issue };
  }
  if (r.mode === "discoverable") {
    const [candidate] = await db.$queryRaw<
      unknown[]
    >`SELECT 1 FROM torchling_governance.skill_center_role_events WHERE org=${org} AND uid=${run.userId}
      AND bot=${run.botId} AND task=${run.taskId} AND run=${run.id} AND role_key=${r.role} AND skill=${r.skill}
      AND version=${r.version} AND event='discovered' LIMIT 1`;
    if (!candidate) return { error: "此技能不在本次任务的发现范围内" };
  }
  const wanted = input.file?.replace(/^\.\//, "").trim();
  const files = Object.keys(r.item.files).filter((k) => k.startsWith("references/"));
  if (wanted && !files.includes(wanted)) {
    await receipt(db, org, run, r, "missing_file", "所请求的参考文件不存在");
    return { error: "参考文件不存在", files };
  }
  if (r.sourceKind === "trained" && r.item.slug.startsWith("teach-")) {
    const [audit] = await db.$queryRaw<
      { logged: boolean }[]
    >`SELECT torchling_governance.log_taught_read(${org},${run.userId},${run.spaceId},${run.botId},${r.skill},${r.version},${run.id}) AS logged`;
    if (!audit?.logged) return { error: "技能绑定已经变更" };
  }
  await receipt(db, org, run, r, "read", "已读取经岗位配置的技能");
  return wanted
    ? { name: key(r.item), file: wanted, content: r.item.files[wanted] }
    : { ...native(r.item, r.params), files };
}

export async function taskSkillContext(
  db: Reader,
  org: string,
  scope: Scope,
  tools: readonly { name: string }[],
  taskText: string,
) {
  const roles = await executionTaskRoles(db, org, scope);
  const bindings = await boundTorchSkills(db, scope);
  const skills = bindings
    .filter((s) => !torchRoleSkillIssue(s) && matchesSkillTask(s, taskText))
    .map((s) => ({
      id: s.skill,
      version: s.version,
      role: s.role,
      required: s.mode === "required",
      readName: key(s.item),
      name: s.item.name,
      description: s.item.description,
      capabilities: s.item.manifest.tool_requirements.required,
    }));
  return {
    roles: roles.map(({ id, name, duties, key }) => ({ id, name, duties, key })),
    skills,
    unavailableRequiredRoles: bindings
      .filter((s) => s.mode === "required" && !!torchRoleSkillIssue(s))
      .map((s) => s.role),
    tools: tools.map((t) => t.name),
  };
}

export async function recordTaskRoleModel(
  db: Pick<PrismaClient, "run">,
  scope: Scope & { taskId: string },
  runId: string,
  lease: { runId: string; owner: string; fence: number } | undefined,
  provider: string,
  modelId: string,
) {
  if (!lease || lease.runId !== runId) throw Error("缺少当前任务租约");
  const saved = await db.run.updateMany({
    where: {
      id: lease.runId,
      userId: scope.userId,
      spaceId: scope.spaceId,
      botId: scope.botId,
      taskId: scope.taskId,
      status: "running",
      leaseOwner: lease.owner,
      leaseFence: lease.fence,
      modelPinned: false,
    },
    data: { modelProvider: provider, modelId },
  });
  if (saved.count !== 1) throw Error("执行租约或固定模型已变化");
}

export async function taskRoleStandards(db: Reader, org: string, scope: Scope) {
  const [standard] = await db.$queryRaw<{ version: string; content: string }[]>`
    WITH tenant AS MATERIALIZED (
       SELECT set_config('app.org_id',${org},true) AS id
       WHERE current_setting('app.user_id',true)=${scope.userId} AND current_setting('app.space_id',true)=${scope.spaceId}
       AND current_setting('app.rls_bypass',true)='off'
       AND torchling_governance.bot_access_workspace(${org},${scope.userId},${scope.botId},${scope.spaceId}) IS NOT NULL
    ) SELECT h.version,coalesce(h.compiled_digest,h.content) AS content FROM tenant
      CROSS JOIN LATERAL (SELECT * FROM torchling_governance.policy_current_v1 WHERE org=tenant.id LIMIT 1) h
      WHERE h.enabled`;
  const [charter] = await db.$queryRaw<{ revision: number; charter: string }[]>`
    SELECT a.revision,a.charter FROM torchling_governance.ai_organizations a
    JOIN torchling_governance.ai_org_members am ON am.ai_org=a.id AND am.bot=${scope.botId}
    JOIN public.bots b ON b.id=am.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id AND b."archivedAt" IS NULL
    WHERE a.org=${org} AND a.space_id=${scope.spaceId} AND a.owner_id=${scope.userId}
    AND torchling_governance.bot_access_workspace(a.org,a.owner_id,b.id,a.space_id) IS NOT NULL`;
  return { standard, charter };
}
