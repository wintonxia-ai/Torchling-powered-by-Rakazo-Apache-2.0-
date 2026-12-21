import { projectChatAccessSql } from "../../spaces/company-workspace.js";
import type { DmRelay } from "../live/private.js";

const admission = `SELECT concat_ws(E'\\n\\n', b.instructions,
          CASE WHEN p.brief<>'' THEN '负责人指定传递的信息：'||p.brief END,
          CASE WHEN p.skills<>'' THEN '岗位技能与执行步骤：'||p.skills END) AS instructions,s.id AS space FROM torchling_governance.public_chat_state c JOIN public.spaces s ON s.id=c.space
       JOIN public.bots b ON b.id=c.bot AND b."spaceId"=s.id JOIN public.computers pc ON pc.id=b."computerId"
       JOIN public.member m ON m."organizationId"=c.org JOIN public."user" u ON u.id=m."userId"
       LEFT JOIN torchling_governance.representative_posts p ON p.bot=b.id
       LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=c.org AND w.result_id=b.id AND w.state='approved'
       WHERE c.reason IS NULL AND (p.recipients IS NULL OR u.id=ANY(p.recipients) OR w.applicant=u.id) AND c.org=$1 AND b.id=$2 AND u.id=$3 AND m.role IN ('owner','admin','member') AND b."archivedAt" IS NULL
       AND u."deactivatedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
       AND pc.scope='dedicated' AND pc."scopeKey"='bot:'||b.id AND pc."spaceId"=s.id`;

export const readable: DmRelay["readable"] = async (tx, scope, message) => {
  if (scope.channel !== "service") return false;
  const { orgId, userId, spaceId, botId, threadId } = scope;
  const row = await tx.query(
    "SELECT 1 FROM torchling_governance.bot_dm d JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id WHERE d.org=$1 AND d.id::text=$2 AND d.bot=$3 AND d.member_id=$4 AND t.seq::text=$5 AND NOT torchling_governance.workbench_hidden('service',d.id::text,t.seq::text)",
    [orgId, threadId, botId, userId, message],
  );
  if (row.rowCount !== 1) return false;
  const args = [orgId, botId, userId];
  const result =
    (await tx.query(admission, args)).rows[0] ??
    (await tx.query(projectChatAccessSql, args)).rows[0];
  return !!result && result.space === spaceId;
};
