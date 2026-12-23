import type { Pool } from "@rakazo/db";
import { currentDbContext, projectChatAccessSql, runAsTenant } from "@rakazo/db";

import { historyOnlySql } from "../company-private-chat.js";

type Entry = { bot: string; projectId: string | null; summary: string; createdAt: Date };

// Bind the same project-chat predicate as /private-chat/mine to each owned
// conversation in one statement. Only the correlation name is substituted.
const projectAccess = projectChatAccessSql.replaceAll("$2", "dm.bot");
export async function servicePreviews(
  pool: Pool,
  org: string,
  space: string,
  uid: string,
  sid: string,
) {
  const caller = currentDbContext();
  if (caller?.kind !== "tenant" || caller.spaceId !== space || caller.userId !== uid) return null;
  // Public Bots live in server-managed storage spaces. Resolve only spaces
  // with a conversation owned by this caller. Never take one from a URL.
  const directory = await pool.query<{ space: string }>(
    `
 SELECT DISTINCT c.space FROM torchling_governance.bot_dm d
 JOIN torchling_governance.public_bot_catalog c ON c.org=d.org AND c.bot=d.bot
 JOIN torchling_governance.visible_workspaces($1,$2) v ON v.id=c.catalog AND v.kind='shared'
 LEFT JOIN torchling_governance.representative_posts p ON p.bot=c.bot
 LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=d.org AND w.result_id=c.bot AND w.state='approved'
 WHERE d.org=$1 AND d.member_id=$2 AND (p.recipients IS NULL OR $2=ANY(p.recipients) OR w.applicant=$2 OR ${historyOnlySql})
 AND current_setting('app.user_id',true)=$2 AND current_setting('app.space_id',true)=$3
 AND current_setting('app.rls_bypass',true)='off'`,
    [org, uid, space],
  );
  const items: Entry[] = [];
  for (const resource of new Set([space, ...directory.rows.map((r) => r.space)])) {
    const { rows } = await runAsTenant({ userId: uid, spaceId: resource }, () =>
      pool.query<Entry>(
        `
 SELECT dm.bot,CASE WHEN c.bot IS NULL THEN s.id END AS "projectId",
   left(btrim(regexp_replace(coalesce(CASE WHEN t.state='done' THEN nullif(btrim(t.answer),'') END,t.prompt),'[[:space:]]+',' ','g')),120) AS summary,
   t.created_at AS "createdAt",h.reason AS "readOnlyReason",true AS "hasHistory"
 FROM torchling_governance.bot_dm dm
 JOIN public.session ss ON ss.id=$4 AND ss."userId"=dm.member_id AND ss."expiresAt">now()
 JOIN public."user" u ON u.id=dm.member_id AND u."deactivatedAt" IS NULL
 JOIN public.member m ON m."organizationId"=dm.org AND m."userId"=u.id AND m.role IN ('owner','admin','member')
 JOIN public.bots b ON b.id=dm.bot
 JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=dm.org AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL
 LEFT JOIN torchling_governance.public_bot_catalog c ON c.org=dm.org AND c.bot=b.id AND c.space=s.id
 LEFT JOIN LATERAL torchling_discussion.history(c.org,c.bot) h ON true
 JOIN LATERAL (
   SELECT prompt,answer,state,created_at FROM torchling_governance.bot_dm_turn
   WHERE conversation=dm.id AND (h.reason IS NULL OR (created_at<h.cutoff AND created_at>=h.joined_at)) AND NOT torchling_governance.workbench_hidden('service',conversation::text,seq::text) ORDER BY seq DESC LIMIT 1
 ) t ON true
 WHERE dm.org=$1 AND dm.member_id=$3 AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=$1)
 AND current_setting('app.user_id',true)=$3 AND current_setting('app.space_id',true)=s.id
 AND EXISTS(SELECT FROM torchling_governance.visible_workspaces($1,$3) v WHERE v.id=$2 AND (v.kind<>'shared' OR v.manager))
 AND current_setting('app.rls_bypass',true)='off'
 AND (
   (c.bot IS NOT NULL AND ((b."archivedAt" IS NULL AND torchling_governance.bot_access_workspace(dm.org,dm.member_id,dm.bot,s.id)=c.catalog) OR ${historyOnlySql})
   AND EXISTS (SELECT FROM torchling_governance.visible_workspaces($1,$3) v WHERE v.id=c.catalog AND v.kind='shared'))
   OR (c.bot IS NULL AND b."archivedAt" IS NULL AND s.id=$2 AND EXISTS (${projectAccess}))
 )`,
        [org, space, uid, sid],
      ),
    );
    items.push(...rows);
  }
  return { uid, spaceId: space, items: items.filter((row) => row.summary) };
}
