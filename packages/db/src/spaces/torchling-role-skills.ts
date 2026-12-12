import { personalSkillGuidance } from "./personal-skill-training.js";
import { bindTaskRole, effectiveTaskRoles, pinnedTaskRole } from "./torchling-task-roles.js";
import type { TorchSkillPackage } from "@rakazo/contracts";
import { buildSkillMd, ClientError } from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";
import { companyWorkspaceOrg } from "./company-workspace.js";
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
  item: TorchSkillPackage;
};
export async function boundTorchSkills(db: Reader, scope: Scope): Promise<BoundTorchSkill[]> {
  const org = companyWorkspaceOrg();
  if (!org) return [];
  return db.$queryRaw<
    BoundTorchSkill[]
  >`SELECT b.role_key AS role,c.name AS "roleName",b.skill,b.version,b.mode,
    coalesce(a.version=b.version,false) AS active,v.package AS item
    FROM torchling_governance.skill_center_bot_roles(${org},${scope.userId},${scope.spaceId},${scope.botId}) r
    JOIN torchling_governance.skill_center_role_bindings b ON b.role_key=r.id AND b.org=${org}
    JOIN torchling_governance.skill_center_role_catalog(${org}) c ON c.id=b.role_key
    JOIN torchling_governance.skill_center_versions v USING(org,skill,version)
    LEFT JOIN torchling_governance.skill_center_active a USING(org,skill)
    ORDER BY b.skill,b.role_key`;
}
export function torchRoleSkillIssue(row: BoundTorchSkill): string | null {
  if (!row.active) return "岗位锁定的版本已停用或切换";
  if (row.item.findings.some((f) => f.level === "block")) return "版本存在阻止加载的检查项";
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
export function matchesSkillTask(row:BoundTorchSkill,task:string) {
  if (row.mode!=="discoverable") return true;
  const normalize=(v:string)=>v.normalize("NFKC").trim().toLowerCase();
  const subject=normalize(task);
  return [row.skill,row.item.name,...row.item.manifest.activation.triggers].some(value=>{
    const term=normalize(value);
    return term.length>=2 && subject.includes(term);
  });
}
function key(p: TorchSkillPackage) {
  return "torchling-role-" + p.slug;
}
function native(p: TorchSkillPackage) {
  const name = key(p);
  return {
    id: "torchrole-" + p.id + "-" + p.version,
    name,
    description: p.description,
    source: "plugin" as const,
    readOnly: true,
    content: buildSkillMd({
      name,
      description: p.description,
      body: p.files["SKILL.md"]!,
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
  await db.$executeRaw`INSERT INTO torchling_governance.skill_center_role_events(org,role_key,skill,version,uid,bot,run,task,event,reason)
    VALUES(${org},${r.role},${r.skill},${r.version},${run.userId},${run.botId},${run.id},${run.taskId},${event},${reason})`;
}
async function verifyTaskSkills(db:Reader,org:string,run:Trace,rows:BoundTorchSkill[]){
  const manifest=JSON.stringify(rows.map(row=>({id:row.skill,version:row.version,digest:row.item.digest,mode:row.mode})));
  await db.$executeRaw`UPDATE torchling_governance.task_role_bindings SET skill_manifest=${manifest}::jsonb WHERE org=${org} AND uid=${run.userId} AND space=${run.spaceId} AND bot=${run.botId} AND task=${run.taskId} AND skill_manifest IS NULL`;
  const [same]=await db.$queryRaw<unknown[]>`SELECT 1 FROM torchling_governance.task_role_bindings WHERE org=${org} AND uid=${run.userId} AND space=${run.spaceId} AND bot=${run.botId} AND task=${run.taskId} AND skill_manifest=${manifest}::jsonb`;
  if(!same)throw new TorchRequiredSkillUnavailable("此任务锁定的技能配置已变更，请重新发起任务。");
}
export async function loadTorchRoleSkills(db: Reader, run: Trace, fixedRoutine: boolean, taskText="") {
  const org = companyWorkspaceOrg();
  const required: string[] = [], available: ReturnType<typeof native>[] = [];
  if (!org) return { required, available, privateRoles: "", roleInstructions: "" };
  const roles = await effectiveTaskRoles(db, org, run);
  const pinned = await pinnedTaskRole(db, org, run);
  const role = pinned ? roles.find(r => r.key === pinned.key) : roles.length === 1 ? roles[0] : undefined;
  if ((pinned?.key && !role) || (!pinned && roles.length > 1))
    throw new TorchRequiredSkillUnavailable("请先选择一项有效任职再执行任务");
  await bindTaskRole(db, org, run, role);
  const rows = (await boundTorchSkills(db, run)).filter(r => r.role === role?.key);
  await verifyTaskSkills(db,org,run,rows);
  const roleInstructions = !fixedRoutine && role
    ? [
        "本轮唯一执行岗位：" + role.name,
        "历史对话仅提供事实背景，不作为当前任职依据。即便用户重复同一问题，也应按以下本轮职责与决策边界重新作答。不要沿用旧岗位的署名、固定用语、输出格式或权限。",
        role.duties,
        role.output && "岗位常规交付物：" + role.output,
        role.criteria && "岗位质量标准：" + role.criteria,
        "按本次任务指定的输出和验收条件交付。未指定形式时，选最符合本岗位的一项成果，给出下一位能直接使用的具体内容。",
        "保留原始单位和口径。未知值不可按零处理，推断须标明依据。区分建议与已执行操作，缺少证据时说明未核实。",
        "答复前逐字核对本轮岗位要求的固定文字和编号，尤其是与历史回复不同的部分。",
      ].filter(Boolean).join("\n")
    : "";
  const privateRoles = fixedRoutine ? "" : [roleInstructions, await personalSkillGuidance(db, org, run, role?.key ?? null)].filter(Boolean).join("\n");
  for (const r of rows) {
    const problem =
      torchRoleSkillIssue(r) ?? (fixedRoutine ? "电脑例行任务使用已批准的固定指令" : null);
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
    if (!matchesSkillTask(r,taskText)) continue;
    if (r.mode==="discoverable") await receipt(db,org,run,r,"discovered","本次任务匹配岗位技能名称或触发条件");
    const record = native(r.item);
    if (!available.some((s) => s.id === record.id)) available.push(record);
    if (r.mode === "required" && !required.includes(record.content)) {
      required.push(record.content);
      await receipt(db, org, run, r, "loaded", "岗位必需技能已加入本轮上下文");
    }
  }
  return { required, available, privateRoles, roleInstructions };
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
  const rows = (await boundTorchSkills(db, run)).filter(r => r.role === binding?.key);
  if(!binding)return {error:"未选择执行任职"};
  try {await verifyTaskSkills(db,companyWorkspaceOrg()!,run,rows);}catch(e){if(e instanceof TorchRequiredSkillUnavailable)return {error:e.message};throw e;}
  const r = rows.find((row) =>
    input.skillId ? native(row.item).id === input.skillId : key(row.item) === input.name,
  );
  if (!r)
    return { error: "本次任务的任职未配置此技能或任职已经结束" };
  const issue = torchRoleSkillIssue(r),
    org = companyWorkspaceOrg()!;
  if (issue) {
    await receipt(db, org, run, r, "blocked", issue);
    return { error: issue };
  }
  if (r.mode==="discoverable") {
    const [candidate]=await db.$queryRaw<unknown[]>`SELECT 1 FROM torchling_governance.skill_center_role_events WHERE org=${org} AND uid=${run.userId}
      AND bot=${run.botId} AND task=${run.taskId} AND run=${run.id} AND role_key=${r.role} AND skill=${r.skill}
      AND version=${r.version} AND event='discovered' LIMIT 1`;
    if (!candidate) return {error:"此技能不在本次任务的发现范围内"};
  }
  const wanted = input.file?.replace(/^\.\//, "").trim();
  const files = Object.keys(r.item.files).filter((k) => k.startsWith("references/"));
  if (wanted && !files.includes(wanted)) {
    await receipt(db, org, run, r, "missing_file", "所请求的参考文件不存在");
    return { error: "参考文件不存在", files };
  }
  await receipt(db, org, run, r, "read", "已读取经岗位配置的技能");
  return wanted
    ? { name: key(r.item), file: wanted, content: r.item.files[wanted] }
    : { ...native(r.item), files };
}
