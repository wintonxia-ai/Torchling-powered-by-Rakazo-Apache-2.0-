// Supply the reviewed roster in order (owner, then four members). No customer
// identifiers in source or output. Use the operator's existing PG service configuration.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
const rosterHash = "8997a6ff539635aa970ace0087839c7e6d898dedd5f6308853cf43d3ee0875e9";
function requireMatch(ok) {
  if (!ok) throw Error("Target, membership or revocation check failed");
}
async function main() {
  const { values: v } = parseArgs({
    options: {
      "dry-run": { type: "boolean" },
      apply: { type: "boolean" },
      database: { type: "string" },
      org: { type: "string" },
      shared: { type: "string" },
      accounts: { type: "string" },
    },
  });
  const ids = v.accounts?.split(",") ?? [];
  const org = v.org,
    shared = v.shared;
  requireMatch(
    Boolean(v.apply) !== Boolean(v["dry-run"]) &&
      v.database &&
      ids.length === 5 &&
      createHash("sha256")
        .update([org, "yansheng", shared, ...ids].join("|"))
        .digest("hex") === rosterHash,
  );
  const db = new Client({ user: "tlowner", database: v.database });
  await db.connect();
  const changes = { binding: 0, principals: 0, people: 0, grants: 0 };
  try {
    await db.query("BEGIN");
    await db.query(
      "SET LOCAL lock_timeout='4s'; SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp",
    );
    const check = await db.query(
      `SELECT 1 WHERE session_user=current_user AND current_user='tlowner'
    AND current_database()=$1 AND current_setting('server_version_num')::int/10000=15
    AND NOT pg_is_in_recovery() AND (SELECT relowner=current_user::regrole FROM pg_class WHERE oid='appointment_approvers'::regclass)`,
      [v.database],
    );
    requireMatch(check.rowCount === 1);
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,323))", [org]);
    const members = await db.query(
      `SELECT m."userId" AS uid,m.role,sm.role AS shared_role FROM public.member m
   JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
   JOIN company_workspaces c ON c.org=m."organizationId"
   JOIN public.space_members sm ON sm."organizationId"=c.org AND sm."userId"=u.id AND sm."spaceId"=c.shared
   JOIN personal_workspaces h ON h.org=c.org AND h.uid=u.id
   JOIN public.space_members home ON home."organizationId"=c.org AND home."spaceId"=h.space AND home."userId"=u.id AND home.role='owner'
   WHERE c.org=$1 AND c.shared=$2 AND u.id=ANY($3::text[]) ORDER BY array_position($3::text[],u.id)
   FOR SHARE OF m,u,c,sm,h,home`,
      [org, shared, ids],
    );
    requireMatch(
      members.rowCount === 5 &&
        members.rows.every(
          (r, i) =>
            r.uid === ids[i] && r.role === (i ? "member" : "owner") && r.shared_role === r.role,
        ),
    );
    changes.binding = Number(
      (await db.query("SELECT bind_company_domain($1) AS added", [org])).rows[0].added,
    );
    for (const id of ids) {
      const {
        rows: [{ added }],
      } = await db.query("SELECT register_company_human($1,$2,true) AS added", [org, id]);
      changes.principals += Number(added.principal);
      changes.people += Number(added.person);
    }
    const seat = await db.query(
      `SELECT EXISTS(SELECT FROM appointment_approvers a WHERE a.org=$1 AND a.space_id=$2 AND a.principal_id=p.principal_id FOR SHARE) AS present,
   EXISTS(SELECT FROM approver_history h WHERE h.org=$1 AND h.space_id=$2 AND h.principal_id=p.principal_id AND NOT h.granted) AS removed,
   EXISTS(SELECT FROM approver_history h WHERE h.org=$1 AND h.space_id=$2 AND h.principal_id=p.principal_id) AS history
   FROM principals p WHERE p.platform='rakazo' AND p.kind='human' AND p.platform_account_id=$3 AND p.organization_id='yansheng' AND p.status='active' FOR SHARE OF p`,
      [org, shared, ids[0]],
    );
    const owner = seat.rows[0];
    requireMatch(seat.rowCount === 1 && !owner.removed && (owner.present || !owner.history));
    if (!owner.present) {
      // Avoid consuming a nontransactional history sequence during preview.
      if (v.apply)
        await db.query("SELECT maintain_appointment_approver($1,$2,$3,true,$4)", [
          org,
          shared,
          ids[0],
          `Reviewed company owner roster ${rosterHash}`,
        ]);
      changes.grants++;
    }
    await db.query(v.apply ? "COMMIT" : "ROLLBACK");
    console.log(JSON.stringify({ dryRun: !v.apply, ...changes }));
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    await db.end();
  }
}
main().catch(() => {
  console.error(
    "Backfill refused. Verify --database --org --shared --accounts and exactly one of --dry-run or --apply. Check binding, evidence and revocation history.",
  );
  process.exitCode = 1;
});
