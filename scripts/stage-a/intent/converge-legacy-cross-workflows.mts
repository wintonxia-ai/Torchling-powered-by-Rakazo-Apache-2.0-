import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { validateGraph } from "../../../packages/db/src/stage-a/cross-workflow/graph.js";

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
type Connection = {
  query: (sql: string, args?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};
const role = "tl_stage_a_migrator";
const fn = "torchling_governance.wf_cross(text,text,jsonb,jsonb)";
const grants = [
  ["torchling_governance.cross_org_workflows", "SELECT", "*"],
  ["torchling_governance.cross_org_grants", "SELECT", "*"],
  ["torchling_governance.cross_org_runs", "SELECT", "*"],
  ["torchling_governance.cross_org_workflows", "UPDATE", "paused"],
  ["public.member", "SELECT", "organizationId,userId,role"],
  ['public."user"', "SELECT", "id,name,deactivatedAt"],
  ["public.spaces", "SELECT", "id,organizationId,pausedAt,deletingAt"],
  ["public.space_members", "SELECT", "organizationId,spaceId,userId,role"],
  ["public.bots", "SELECT", "id,spaceId,archivedAt"],
  ["torchling_governance.ai_organizations", "SELECT", "owner_id,leader,name"],
  ["torchling_governance.org_departments", "SELECT", "id,org,name,deleted_at"],
] as const;
async function snapshot(db: Connection) {
  const permissions = (
    await db.query(`SELECT * FROM (
 SELECT grantor,grantee,table_schema,table_name,privilege_type,is_grantable,'' AS column_name FROM information_schema.role_table_grants
 UNION ALL SELECT grantor,grantee,table_schema,table_name,privilege_type,is_grantable,column_name FROM information_schema.role_column_grants
 ) x WHERE grantee IN ('tl_stage_a_migrator','rakazo_app') AND table_schema IN ('public','torchling_governance')
 ORDER BY 1,2,3,4,5,6,7`)
  ).rows;
  const acl = (
    await db.query(
      `SELECT a.grantor,a.grantee,a.privilege_type,a.is_grantable,a.grantee='rakazo_app'::regrole AS app
 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE p.oid=$1::regprocedure ORDER BY 1,2,3,4`,
      [fn],
    )
  ).rows;
  return { permissions, acl };
}
async function authorize(db: Connection) {
  const delta: string[] = [];
  for (const column of ["id", "org", "space_id"]) {
    if (
      !(
        await db.query(
          "SELECT has_column_privilege($1,'torchling_governance.ai_organizations',$2,'SELECT') ok",
          [role, column],
        )
      ).rows[0]?.ok
    )
      throw Error("Missing 46/01 column ACL");
  }
  for (const [table, access, columns] of grants) {
    if (
      (await db.query("SELECT has_table_privilege($1,$2,$3) ok", [role, table, access])).rows[0]?.ok
    )
      continue;
    const cols =
      columns === "*"
        ? (
            await db.query(
              "SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped",
              [table],
            )
          ).rows.map((x) => String(x.attname))
        : columns.split(",");
    const missing: string[] = [];
    for (const column of cols)
      if (
        !(
          await db.query("SELECT has_column_privilege($1,$2,$3,$4) ok", [
            role,
            table,
            column,
            access,
          ])
        ).rows[0]?.ok
      )
        missing.push(`"${column.replaceAll('"', '""')}"`);
    if (!missing.length) continue;
    // Revoking a newly granted table privilege would also remove pre-existing column grants.
    const privilege =
      access + (columns === "*" && missing.length === cols.length ? "" : `(${missing.join(",")})`);
    const statement = `${privilege} ON ${table}`;
    await db.query(`GRANT ${statement} TO ${role}`);
    delta.push(`REVOKE ${statement} FROM ${role}`);
  }
  return delta;
}

type Legacy = {
  id: string;
  org: string;
  name: string;
  creator: string;
  stages: { name: string; party: string }[];
  edges: { contract: string; review: boolean; fields: string[] }[];
  initiators: string[];
};
type Party = { space: string; owner: string; leader: string; party: string; kind: string };
async function importOne(db: Connection, f: Legacy, operator: string) {
  const rows = async <T,>(sql: string, ...args: unknown[]) =>
    (await db.query(sql, args)).rows as T[];
  if (
    (
      await rows(
        "SELECT id FROM torchling_governance.a_cross_org_workflows WHERE org=$1 AND legacy_source_id=$2::uuid",
        f.org,
        f.id,
      )
    ).length
  )
    return false;
  const signed = await rows<{
    edge: number;
    source_owner: string;
    target_owner: string;
    revoked: boolean;
  }>(
    "SELECT edge,source_owner,target_owner,revoked FROM torchling_governance.cross_org_grants WHERE workflow=$1::uuid ORDER BY edge",
    f.id,
  );
  if (
    signed.length !== f.edges.length ||
    signed.some((g, i) => g.edge !== i || g.revoked || !g.source_owner || !g.target_owner)
  )
    return false;
  const people = await rows<{ id: string; role: string }>(
    `SELECT u.id,m.role FROM public.member m JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL WHERE m."organizationId"=$1 AND m.role IN ('member','owner','admin')`,
    f.org,
  );
  const admins = new Set(people.filter((p) => p.role !== "member").map((p) => p.id));
  const directory = new Map<string, Party>();
  for (const team of await rows<Party>(
    `SELECT 'ai/'||a.id AS party,a.owner_id AS owner,a.space_id AS space,a.leader,'ai_org' AS kind
 FROM torchling_governance.ai_organizations a JOIN public.spaces sp ON sp.id=a.space_id AND sp."organizationId"=a.org
 WHERE a.org=$1 AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL`,
    f.org,
  )) {
    await db.query("SELECT set_config('app.space_id',$1,true)", [team.space]);
    if (
      people.some((p) => p.id === team.owner) &&
      (
        await rows(
          'SELECT id FROM public.bots WHERE id=$1 AND "spaceId"=$2 AND "archivedAt" IS NULL',
          team.leader,
          team.space,
        )
      ).length
    )
      directory.set(team.party, team);
  }
  // A user with several owned spaces or a department without a physical space has no unambiguous endpoint.
  for (const u of await rows<Party>(
    `SELECT 'user/'||sm."userId" AS party,sm."userId" AS owner,min(sp.id) AS space,NULL AS leader,'space' AS kind
 FROM public.space_members sm JOIN public.spaces sp ON sp.id=sm."spaceId" AND sp."organizationId"=sm."organizationId"
 WHERE sm."organizationId"=$1 AND sm.role='owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
 AND NOT EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.org=$1 AND a.space_id=sp.id)
 GROUP BY sm."userId" HAVING count(*)=1`,
    f.org,
  ))
    if (people.some((p) => p.id === u.owner)) directory.set(u.party, u);
  if (f.stages.some((x) => !directory.has(x.party))) return false;
  const parties = f.stages.map((x) => directory.get(x.party)!);
  const signers = new Map<string, string>();
  for (const [i, g] of signed.entries()) {
    for (const [pos, uid] of [
      [i, g.source_owner],
      [i + 1, g.target_owner],
    ] as const) {
      const party = parties[pos];
      if (!party || (!admins.has(uid) && !(party.kind === "ai_org" && party.owner === uid)))
        return false;
      signers.set(party.space, uid);
    }
  }
  const principalIds = f.initiators
    .map((k) =>
      k.startsWith("user/") && people.some((p) => `user/${p.id}` === k)
        ? k.slice(5)
        : directory.get(k)?.leader,
    )
    .filter(Boolean);
  if (!principalIds.length || principalIds.length !== f.initiators.length) return false;
  let value: ReturnType<typeof validateGraph>;
  try {
    value = validateGraph({
      nodes: parties.map((p, i) => ({
        nodeId: `n_${i}`,
        spaceId: p.space,
        spaceKind: p.kind,
        partyKey: p.party,
        assigneeBotId: p.leader,
        assigneeUserId: p.leader ? null : p.owner,
        title: f.stages[i]?.name,
        duty: f.stages[i]?.name,
        joinMode: "all",
        initiatorPolicy: i ? null : { mode: "designated_principals", principalIds },
        x: 64 + 304 * i,
        y: 120,
      })),
      edges: f.edges.map((e, i) => ({
        edgeId: `e_${i}`,
        fromNodeId: `n_${i}`,
        toNodeId: `n_${i + 1}`,
        contract: e.contract,
        conditionLabel: "",
        allowedFields: e.fields.map((k) => (k === "artifactId" ? "artifact_ref" : k)),
        requireReview: e.review,
      })),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "ClientError") return false;
    throw error;
  }
  const { graph, layout, digest, spaces } = value;
  const id = randomUUID();
  await db.query(
    `INSERT INTO torchling_governance.a_cross_org_workflows
 (org,id,legacy_source_id,imported_by,created_by,updated_by,enabled_by,enabled_at,name,status,canonical_graph_json,graph_digest,involved_space_ids)
 VALUES($1,$2,$3,$4,$5,$4,$4,now(),$6,'active',$7,$8,$9)`,
    [f.org, id, f.id, operator, f.creator, f.name, graph, digest, spaces],
  );
  await db.query(
    "INSERT INTO torchling_governance.a_cross_org_workflow_layouts VALUES($1,$2,1,$3,$4)",
    [id, f.org, layout, operator],
  );
  for (const sid of spaces)
    await db.query(
      `INSERT INTO torchling_governance.a_cross_org_space_consents
 VALUES(gen_random_uuid(),$1,$2,1,$3,$4,$5,$6,'approved',$7,'legacy_import',$8,'',clock_timestamp(),$5)`,
      [f.org, id, digest, graph, spaces, sid, signers.get(sid), operator],
    );
  for (const edge of graph.edges) {
    const i = Number(edge.edgeId.slice(2));
    await db.query(
      `INSERT INTO torchling_governance.a_cross_space_edge_grants VALUES(gen_random_uuid(),$1,$2,1,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        f.org,
        id,
        digest,
        edge.edgeId,
        parties[i]?.space,
        parties[i + 1]?.space,
        edge.allowedFields,
        edge.requireReview,
        edge.contract,
        operator,
      ],
    );
  }
  await db.query(
    `INSERT INTO torchling_governance.a_cross_org_audit_events(event_id,org,workflow_id,actor_user_id,action,summary_zh) VALUES(gen_random_uuid(),$1,$2,$3,'legacy_imported','已导入有效历史流程')`,
    [f.org, id, operator],
  );
  return true;
}

export async function converge(db: Connection, operator: string, path: string) {
  if (!operator.trim() || !path) throw Error("Require an operator and a private snapshot path");
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL lock_timeout='4s'");
    await db.query(
      "LOCK TABLE torchling_governance.cross_org_workflows,torchling_governance.cross_org_grants,torchling_governance.cross_org_runs IN SHARE ROW EXCLUSIVE MODE",
    );
    const before = await snapshot(db);
    await writeFile(path, JSON.stringify(before), { flag: "wx", mode: 0o600 });
    const delta = await authorize(db);
    await db.query("SET LOCAL ROLE tl_stage_a_migrator");
    await db.query("SET LOCAL app.cwf_legacy_import='on'");
    let imported = 0;
    const flows = (
      await db.query(
        "SELECT * FROM torchling_governance.cross_org_workflows WHERE NOT paused ORDER BY org,id",
      )
    ).rows;
    for (const row of flows) if (await importOne(db, row as Legacy, operator)) imported++;
    await db.query(
      "UPDATE torchling_governance.cross_org_workflows SET paused=true WHERE NOT paused",
    );
    await db.query("SET LOCAL app.cwf_legacy_import='off'");
    await db.query("RESET ROLE");
    for (const revoke of delta.reverse()) await db.query(revoke);
    await db.query(`REVOKE EXECUTE ON FUNCTION ${fn} FROM rakazo_app`);
    const after = await snapshot(db);
    if (
      JSON.stringify({ ...before, acl: before.acl.filter((a) => !a.app) }) !==
        JSON.stringify(after) ||
      (await db.query("SELECT has_function_privilege('rakazo_app',$1,'EXECUTE') ok", [fn])).rows[0]
        ?.ok
    )
      throw Error("ACL mismatch");
    await db.query("COMMIT");
    return { imported, frozen: flows.length };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL;
  if (!url || process.argv[4] !== "--offline")
    throw Error("Offline maintenance connection required");
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    console.log(await converge(db, process.argv[2] ?? "", process.argv[3] ?? ""));
  } finally {
    await db.end();
  }
}
