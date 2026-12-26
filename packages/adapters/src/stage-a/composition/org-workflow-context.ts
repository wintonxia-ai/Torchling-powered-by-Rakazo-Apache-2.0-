import type { Scope } from "@rakazo/contracts/stage-a";
import type { PoolClient } from "@rakazo/db";
import { readJsonColumn } from "@rakazo/db";
import { proposalInputs } from "@rakazo/db/stage-a";
import type { z } from "zod";
import { cleanModelText, clipField, isPublicModelText } from "./persona-prompt.js";

const nodesSchema = proposalInputs.workflow.options[0].shape.nodes.nullable();
type Nodes = NonNullable<z.infer<typeof nodesSchema>>;
type Member = { bot: string; name: string; leader: boolean };
type Workflow = { organization: string; version: number; nodes: Nodes; members: Member[] };
const discipline =
  "讨论分工与交接时必须严格按以上实际步骤与席位流转，严禁自交本席或虚构未在流中的席位名称。";
const collabDiscipline =
  "跨席协作或按步交接时请调用 message_bot 并传入目标席位的 bot_id，严禁在正文中伪造转交结果。";
const size = (value: string) => Array.from(value).length;
const safe = (value: string) =>
  cleanModelText(
    value
      .replace(/[０-９Ａ-Ｚａ-ｚ－：]/gu, (c) => c.normalize("NFKC"))
      .replaceAll("【你所在席位】", "")
      .replace(/[【】|｜]/gu, " "),
  );
const safeBotId = (value: string) => value.replace(/[\r\n【】|｜（）()]/gu, "").trim();

export function renderOrgWorkflowContext(
  flow: Workflow,
  botId: string,
  options?: { includeBotIds?: boolean },
) {
  const { nodes, version, members } = flow;
  const org = safe(flow.organization);
  if (!org || !nodes.length || !members.some((m) => m.bot === botId)) return null;
  const includeBotIds = options?.includeBotIds === true;
  const maxLength = includeBotIds ? 1600 : 900;
  const header =
    "【" + clipField(org, 48) + "内部工作流 v" + version + " · 共" + nodes.length + "步】";
  const footer = includeBotIds ? [discipline, collabDiscipline] : [discipline];
  const footerSize = footer.reduce((acc, line) => acc + size(line) + 1, 0);
  const budget = Math.floor((maxLength - size(header) - footerSize) / nodes.length) - 1;
  const lines = [header];
  // The four public seats are A→B→C→D→A. Custom flows need not follow this order.
  const publicFlow =
    nodes.length === 5 &&
    nodes.every((n, i) => /^o0[1-5]-/.test(n.nodeId) && n.nodeId.endsWith("-" + (i + 1))) &&
    new Set(nodes.map((n) => n.assigneeBotId)).size === 4 &&
    nodes[0]?.assigneeBotId === nodes[4]?.assigneeBotId;
  for (const [i, node] of nodes.entries()) {
    const member = members.find((m) => m.bot === node.assigneeBotId);
    if (!member) return null;
    const fields = [node.name, member.name, node.entry, node.duty, node.handoff].map(safe);
    if (!fields[1]) return null;
    const prefix = i + 1 + ". " + (publicFlow ? "ABCDA"[i] + "席 " : "");
    const botTag =
      includeBotIds && safeBotId(member.bot) ? "（bot_id: " + safeBotId(member.bot) + "）" : "";
    const mark =
      (member.leader ? "（负责人）" : "") + (member.bot === botId ? "【你所在席位】" : "");
    const remaining = budget - size(prefix + botTag + mark + "｜｜输入：；职责：；交接：");
    // Share unused space with long handoffs, keeping every step and its assignee.
    const limits = [0, 0, 0, 0, 0];
    let left = remaining;
    const order = fields
      .map((value, index) => ({ index, length: size(value) }))
      .sort((a, b) => a.length - b.length);
    for (const [rank, { index, length }] of order.entries()) {
      limits[index] = Math.min(length, Math.floor(left / (fields.length - rank)));
      left -= limits[index]!;
    }
    const [step, seat, entry, duty, handoff] = fields.map(
      (value, index) => clipField(value, limits[index]!) || "—",
    );
    lines.push(
      prefix +
        step +
        "｜" +
        seat +
        botTag +
        mark +
        "｜输入：" +
        entry +
        "；职责：" +
        duty +
        "；交接：" +
        handoff,
    );
  }
  const text = [...lines, ...footer].join("\n");
  return size(text) <= maxLength && isPublicModelText(text) ? text : null;
}

export async function loadOrgWorkflowContext(db: Pick<PoolClient, "query">, s: Scope) {
  const { rows } = await db.query<
    Member & { organization: string; version: number; nodes: unknown }
  >(
    `SELECT o.name AS organization, flow.version, flow.nodes, m.bot, b.name, (m.bot=o.leader) AS leader
 FROM torchling_governance.ai_organizations o
 JOIN LATERAL (
   SELECT version,nodes FROM (
     SELECT DISTINCT ON (w.workflow_id) w.version,w.nodes,w.enabled
     FROM torchling_governance.ai_org_internal_workflows w
     WHERE w.team=o.id ORDER BY w.workflow_id,w.edition DESC
   ) heads WHERE enabled=true ORDER BY version DESC LIMIT 1
 ) flow ON true
 JOIN torchling_governance.ai_org_members m ON m.ai_org=o.id
 JOIN public.bots b ON b.id=m.bot AND b."userId"=o.owner_id
   AND b."spaceId"=coalesce(m.link_space_id,o.space_id) AND b."archivedAt" IS NULL
 WHERE o.org=$1 AND o.space_id=$2 AND o.owner_id=$3 AND o.archived_at IS NULL`,
    [s.orgId, s.spaceId, s.userId],
  );
  const first = rows[0];
  if (!first) return null;
  const nodes = readJsonColumn(
    nodesSchema,
    first.nodes,
    {
      table: "ai_org_internal_workflows",
      column: "nodes",
      id: s.spaceId + "/" + first.version,
    },
    { fallback: null },
  );
  return (
    nodes &&
    renderOrgWorkflowContext(
      { organization: first.organization, version: first.version, nodes, members: rows },
      s.botId,
      { includeBotIds: s.channel === "native" },
    )
  );
}
