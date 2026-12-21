/**
 * Every statement this module sends. They are named and kept here so the tests can read the
 * shipped SQL instead of a duplicate description of it.
 *
 * Authorization is always evaluated in the statement that returns the rows. A caller therefore
 * cannot pair a yes/no answer with a later unconditional read, and a revocation committed
 * between two requests is seen by the next statement.
 */

/**
 * The approved-project Bot projection. `$1` org, `$2` project (its Space id or the source id the
 * project was approved from), `$3` caller.
 *
 * `matched` and `resolved` decide ambiguity from every approved request for this org and source
 * id, before membership, pause state or Bot rows are considered. A source that names more than
 * one project Space therefore resolves to no project for every caller, member or not, instead of
 * letting one caller's membership change the answer. `project` then applies membership and the
 * Space's own state.
 *
 * A Bot is project-visible when it lives in that Space, is active and is returned by the
 * repository's own `bot_access_workspace` projection, which also applies the audience rule.
 */
export const projectBotsSql = `
/* t52:project-bots */
WITH matched AS (
  SELECT DISTINCT w.result_id AS space
  FROM torchling_governance.workspace_requests w
  WHERE w.org = $1
    AND w.kind = 'project'
    AND w.state = 'approved'
    AND w.result_id IS NOT NULL
    AND (w.result_id = $2 OR w.source = $2)
), resolved AS (
  SELECT space FROM matched
  WHERE (SELECT count(*) FROM matched) = 1
), project AS (
  SELECT r.space AS space
  FROM resolved r
  JOIN public.spaces s ON s.id = r.space AND s."organizationId" = $1
  WHERE s."pausedAt" IS NULL
    AND s."deletingAt" IS NULL
    AND EXISTS (
      SELECT 1 FROM public.space_members sm
      WHERE sm."spaceId" = r.space
        AND sm."organizationId" = $1
        AND sm."userId" = $3
        AND sm.role IN ('owner', 'admin', 'member')
    )
)
SELECT b.id,
       b.name,
       b.description,
       b.color,
       b."avatarSet" AS "avatarSet",
       b."spaceId" AS "spaceId",
       p.space AS "projectId",
       d.id AS "conversationId",
       (b."userId" = $3) AS owner,
       (m.role IN ('owner', 'admin')) AS admin,
       EXISTS (
         SELECT 1 FROM torchling_governance.bot_file_grants g
         WHERE g.org = $1
           AND g.bot = b.id
           AND g.member_id = $3
           AND g.project = p.space
           AND g.revoked_at IS NULL
       ) AS "fileAccess"
FROM project p
JOIN public.spaces s ON s.id = p.space AND s."organizationId" = $1
JOIN public.space_members sm ON sm."spaceId" = p.space AND sm."organizationId" = $1
  AND sm."userId" = $3 AND sm.role IN ('owner', 'admin', 'member')
JOIN public.member m ON m."organizationId" = $1 AND m."userId" = $3
  AND m.role IN ('owner', 'admin', 'member')
JOIN public."user" u ON u.id = $3 AND u."deactivatedAt" IS NULL
JOIN public.bots b ON b."spaceId" = p.space
LEFT JOIN torchling_governance.bot_dm d ON d.org = $1 AND d.bot = b.id AND d.member_id = $3
WHERE s."pausedAt" IS NULL
  AND s."deletingAt" IS NULL
  AND b."archivedAt" IS NULL
  AND b."parentBotId" IS NULL
  AND b."spawnKey" IS NULL
  AND torchling_governance.bot_access_workspace($1, $3, b.id, p.space) = p.space
  AND $3 = nullif(current_setting('app.user_id', true), '')
ORDER BY b.name, b.id
`;

/** One row of the same projection, for one Bot. `$4` is the Bot id. */
export const projectBotSql = `
/* t52:project-bot */
WITH matched AS (
  SELECT DISTINCT w.result_id AS space
  FROM torchling_governance.workspace_requests w
  WHERE w.org = $1
    AND w.kind = 'project'
    AND w.state = 'approved'
    AND w.result_id IS NOT NULL
    AND (w.result_id = $2 OR w.source = $2)
), resolved AS (
  SELECT space FROM matched
  WHERE (SELECT count(*) FROM matched) = 1
), project AS (
  SELECT r.space AS space
  FROM resolved r
  JOIN public.spaces s ON s.id = r.space AND s."organizationId" = $1
  WHERE s."pausedAt" IS NULL
    AND s."deletingAt" IS NULL
    AND EXISTS (
      SELECT 1 FROM public.space_members sm
      WHERE sm."spaceId" = r.space
        AND sm."organizationId" = $1
        AND sm."userId" = $3
        AND sm.role IN ('owner', 'admin', 'member')
    )
)
SELECT b.id,
       b.name,
       b.description,
       b.color,
       b."avatarSet" AS "avatarSet",
       b."spaceId" AS "spaceId",
       p.space AS "projectId",
       d.id AS "conversationId",
       (b."userId" = $3) AS owner,
       (m.role IN ('owner', 'admin')) AS admin,
       EXISTS (
         SELECT 1 FROM torchling_governance.bot_file_grants g
         WHERE g.org = $1
           AND g.bot = b.id
           AND g.member_id = $3
           AND g.project = p.space
           AND g.revoked_at IS NULL
       ) AS "fileAccess"
FROM project p
JOIN public.spaces s ON s.id = p.space AND s."organizationId" = $1
JOIN public.space_members sm ON sm."spaceId" = p.space AND sm."organizationId" = $1
  AND sm."userId" = $3 AND sm.role IN ('owner', 'admin', 'member')
JOIN public.member m ON m."organizationId" = $1 AND m."userId" = $3
  AND m.role IN ('owner', 'admin', 'member')
JOIN public."user" u ON u.id = $3 AND u."deactivatedAt" IS NULL
JOIN public.bots b ON b."spaceId" = p.space
LEFT JOIN torchling_governance.bot_dm d ON d.org = $1 AND d.bot = b.id AND d.member_id = $3
WHERE b.id = $4
  AND s."pausedAt" IS NULL
  AND s."deletingAt" IS NULL
  AND b."archivedAt" IS NULL
  AND b."parentBotId" IS NULL
  AND b."spawnKey" IS NULL
  AND torchling_governance.bot_access_workspace($1, $3, b.id, p.space) = p.space
  AND $3 = nullif(current_setting('app.user_id', true), '')
ORDER BY b.id
`;

/**
 * Whether the member may use this Bot at all, independent of any project route. `$1` org,
 * `$2` caller, `$3` Bot. It is the same `bot_access_workspace` projection the projection above
 * uses, so the Bot-push entry point and the member entry point share one notion of access.
 */
export const accessibleBotSql = `
/* t52:bot */
SELECT b.id AS bot, b."spaceId" AS space, b."userId" AS "ownerId"
FROM public.bots b
JOIN public.spaces s ON s.id = b."spaceId" AND s."organizationId" = $1
JOIN public.member m ON m."organizationId" = $1 AND m."userId" = $2
  AND m.role IN ('owner', 'admin', 'member')
JOIN public."user" u ON u.id = $2 AND u."deactivatedAt" IS NULL
WHERE b.id = $3
  AND b."archivedAt" IS NULL
  AND s."pausedAt" IS NULL
  AND s."deletingAt" IS NULL
  AND torchling_governance.bot_access_workspace($1, $2, b.id, s.id) IS NOT NULL
  AND $2 = nullif(current_setting('app.user_id', true), '')
`;

/**
 * First attempt of the atomic first-conversation claim. The existing table already has
 * `UNIQUE(org,bot,member_id)`; `DO NOTHING` makes the second entry point a no-op instead of a
 * second row. The statement is guarded by the same Bot access as the read path, so a revoked
 * member cannot create a conversation either.
 */
export const conversationInsertSql = `
/* t52:conversation-insert */
INSERT INTO torchling_governance.bot_dm(org, bot, member_id)
SELECT $1, b.id, $3
FROM public.bots b
JOIN public.spaces s ON s.id = b."spaceId" AND s."organizationId" = $1
WHERE b.id = $2
  AND b."archivedAt" IS NULL
  AND s."pausedAt" IS NULL
  AND s."deletingAt" IS NULL
  AND torchling_governance.bot_access_workspace($1, $3, b.id, s.id) IS NOT NULL
  AND $3 = nullif(current_setting('app.user_id', true), '')
ON CONFLICT (org, bot, member_id) DO NOTHING
RETURNING id
`;

/**
 * Second half of the claim. `DO NOTHING` waited for a concurrent insert on the same key, so under
 * the deployment's READ COMMITTED isolation this new statement sees the winner; `FOR UPDATE`
 * then holds it until commit and keeps the row out of a concurrent delete. The access predicate
 * is repeated, so a conversation whose access was revoked is not handed back either.
 */
export const conversationSelectSql = `
/* t52:conversation-select */
SELECT d.id
FROM torchling_governance.bot_dm d
JOIN public.bots b ON b.id = d.bot
JOIN public.spaces s ON s.id = b."spaceId" AND s."organizationId" = d.org
WHERE d.org = $1 AND d.bot = $2 AND d.member_id = $3
  AND b."archivedAt" IS NULL
  AND s."pausedAt" IS NULL
  AND s."deletingAt" IS NULL
  AND torchling_governance.bot_access_workspace($1, $3, b.id, s.id) IS NOT NULL
  AND $3 = nullif(current_setting('app.user_id', true), '')
FOR UPDATE OF d
`;

/**
 * The file guard's single statement. `$1` org, `$2` caller, `$3` Bot, `$4` optional file,
 * `$5` optional project, `$6` optional search term, `$7` whether to return bytes.
 *
 * Scope is matched exactly, never merged. When `$5` names a project, the caller must be a member
 * of that approved project Space, a grant must be scoped to that same project, and a referenced
 * file must be referenced for that same project. When `$5` is empty, only Bot-wide grants and
 * Bot-wide references qualify, so a project grant is never relaxed into the Bot-wide view.
 *
 * A content row owned by the Bot (`f.bot = $3`) is intrinsic to the Bot and is visible in either
 * scope; a file owned by another Bot is visible only through a reference that matches the
 * requested scope. The publisher branch is limited to files this Bot owns or references in the
 * requested scope and that the caller published, so it never becomes a cross-project bypass.
 *
 * `granted` is true when an active grant or the publisher right covers this Bot in that scope;
 * membership and Bot access are evaluated separately, so a conversation without a file grant
 * yields `granted = false` for every entry point. Bytes are only selected for a direct read or an
 * old link (`$7`), never for a list, a search, a configuration read or a shared-space listing.
 */
function fileStatement(review: boolean) {
  return `
/* t52:file-access */
WITH caller AS (
  SELECT m.role AS role
  FROM public.member m
  JOIN public."user" u ON u.id = m."userId"
  WHERE m."organizationId" = $1
    AND m."userId" = $2
    AND m.role IN ('owner', 'admin', 'member')
    AND u."deactivatedAt" IS NULL
    AND $2 = nullif(current_setting('app.user_id', true), '')
    AND ($5::text IS NULL OR EXISTS (
      SELECT 1
      FROM public.spaces ps
      JOIN public.space_members sm ON sm."spaceId" = ps.id
        AND sm."organizationId" = ps."organizationId"
      JOIN torchling_governance.workspace_requests w ON w.org = ps."organizationId"
        AND w.kind = 'project'
        AND w.state = 'approved'
        AND w.result_id = ps.id
      WHERE ps.id = $5::text
        AND ps."organizationId" = $1
        AND sm."userId" = $2
        AND sm.role IN ('owner', 'admin', 'member')
        AND ps."pausedAt" IS NULL
        AND ps."deletingAt" IS NULL
    ))
), target AS (
  SELECT b.id AS bot, b."userId" AS owner_id
  FROM public.bots b
  JOIN public.spaces s ON s.id = b."spaceId" AND s."organizationId" = $1
  WHERE b.id = $3
    AND b."archivedAt" IS NULL
    AND s."pausedAt" IS NULL
    AND s."deletingAt" IS NULL
    AND ${
      review
        ? `$5::text IS NULL AND EXISTS (
      SELECT FROM torchling_governance.bot_dm d
      JOIN torchling_governance.public_bot_catalog c ON c.org=d.org AND c.bot=d.bot
      JOIN torchling_governance.visible_workspaces($1,$2) shared ON shared.id=c.catalog AND shared.kind='shared'
      WHERE d.id=$8 AND d.org=$1 AND d.bot=b.id AND c.space=b."spaceId"
        AND torchling_governance.gov_review_scope(d.org,$2,d.id)
        AND EXISTS (SELECT FROM public."user" reviewer WHERE reviewer.id=$2 AND reviewer."emailVerified" AND lower(reviewer.email)=$9)
    )`
        : 'torchling_governance.bot_access_workspace($1, $2, b.id, b."spaceId") IS NOT NULL'
    }
), scope AS (
  SELECT g.file
  FROM torchling_governance.bot_file_grants g
  WHERE g.org = $1
    AND g.bot = $3
    AND g.member_id = $2
    AND g.revoked_at IS NULL
    AND ($4::uuid IS NULL OR g.file = $4::uuid)
    AND g.project IS NOT DISTINCT FROM $5::text
), referenced AS (
  SELECT f.id,
         f.name,
         octet_length(f.contents) AS bytes,
         f.created_at AS created_at,
         CASE WHEN $7::boolean THEN f.contents END AS contents
  FROM scope s
  JOIN torchling_governance.public_bot_files f ON f.id = s.file
  WHERE (f.bot = $3 OR EXISTS (
      SELECT 1 FROM torchling_governance.bot_file_references r
      WHERE r.org = $1 AND r.file = f.id AND r.bot = $3
        AND r.project IS NOT DISTINCT FROM $5::text
    ))
    AND ($6::text IS NULL OR f.name ILIKE '%' || $6 || '%')
), published AS (
  SELECT f.id,
         f.name,
         octet_length(f.contents) AS bytes,
         f.created_at AS created_at,
         CASE WHEN $7::boolean THEN f.contents END AS contents
  FROM torchling_governance.public_bot_files f
  WHERE f.publisher = $2
    AND (f.bot = $3 OR EXISTS (
      SELECT 1 FROM torchling_governance.bot_file_references r
      WHERE r.org = $1 AND r.file = f.id AND r.bot = $3
        AND r.project IS NOT DISTINCT FROM $5::text
    ))
    AND ($4::uuid IS NULL OR f.id = $4::uuid)
    AND ($6::text IS NULL OR f.name ILIKE '%' || $6 || '%')
), visible AS (
  SELECT id, name, bytes, created_at, contents FROM referenced
  UNION
  SELECT id, name, bytes, created_at, contents FROM published
)
SELECT
  EXISTS (SELECT 1 FROM caller) AS member,
  EXISTS (SELECT 1 FROM target) AS bot,
  (EXISTS (SELECT 1 FROM scope) OR EXISTS (SELECT 1 FROM published)) AS granted,
  v.id AS file,
  v.name,
  v.bytes,
  v.created_at,
  v.contents
FROM (SELECT 1) AS seed
LEFT JOIN visible v ON true
-- Newest first with the database's microsecond precision; a JS Date would truncate it.
ORDER BY v.created_at DESC, v.id
`;
}
export const fileAccessSql = fileStatement(false);
export const reviewFileAccessSql = fileStatement(true);
