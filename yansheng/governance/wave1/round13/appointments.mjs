import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { check, org, root } from "../rehearsal/clone.mjs";
import { baseline, control } from "./audience.mjs";

const path = "/api/v1/torchling/governance/appointments";

// Use the rehearsal's synthetic sign-in accounts for the explicit confirmation
// endpoint. The harness records only the response status and boolean assertions.
async function confirm(ctx, hit, index) {
  const account = createRequire(import.meta.url)(resolve(root, "../.fixture.json"))[index];
  check(
    account.email.endsWith("@example.invalid") &&
      account.id === (await ctx.http("/api/auth/get-session")).user.id,
    "synthetic identity",
  );
  const { row } = await hit(`confirm-${index}`, "/api/auth/confirm-identity", {
    password: account.password,
  });
  check(row.status === 200, "identity confirmation");
  return account.id;
}
export async function appointments(ctx, hit, phase) {
  const { shared, uid, db, one } = ctx;
  const fixed = phase === "revised";
  ctx.useSpace(shared);
  const initial = await hit("public-appointments", path);
  const existing = initial.value?.subjects.find((s) => !s.positionId && s.id !== ctx.priorTarget),
    position = initial.value?.positions[0];
  check(existing && position, "appointment candidates");
  initial.row.baseline = await baseline(ctx, existing.id);
  check(initial.row.baseline.restricted, "known restricted subject");
  console.log(phase, "reviewer-baseline", JSON.stringify(initial.row.baseline));
  await confirm(ctx, hit, 0);
  const restrictedId = randomUUID();
  const restricted = await hit("restricted-application", path, {
    action: "request",
    id: restrictedId,
    target: existing.id,
    position: position.id,
    baseVersion: existing.version,
    operation: "appoint",
    validUntil: Math.floor(Date.now() / 1000) + 3500,
    reason: "R13-restricted",
  });
  check(restricted.value?.digest, "restricted request");
  restricted.row.persisted = (
    await one(
      `SELECT EXISTS(SELECT FROM torchling_governance.appointments r JOIN torchling_governance.principals p ON p.principal_id=r.requested_by WHERE r.id=$1 AND r.space_id=$2 AND r.target=$3 AND r.state='requested' AND p.platform_account_id=$4) AS ok`,
      [restrictedId, shared, existing.id, uid],
    )
  ).ok;
  const privileges = {};
  for (const [table, column] of [
    ["appointments", "id"],
    ["appointment_audit", "request_id"],
  ]) {
    const access = await one(
      `SELECT has_table_privilege('rakazo_app',oid,'SELECT') AS full_read,
     has_any_column_privilege('rakazo_app',oid,'SELECT') AS any_read,
     has_column_privilege('rakazo_app',oid,$2,'SELECT') AS id_read,
     relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class WHERE oid=$1::regclass`,
      [`torchling_governance.${table}`, column],
    );
    for (const [name, actor, space] of [
      ["author", uid, shared],
      ["other", ctx.memberId, ctx.memberHome],
    ]) {
      const c = ctx.appDb;
      await c.query("BEGIN READ ONLY");
      try {
        await c.query(
          "SELECT set_config('app.rls_bypass','off',true),set_config('app.user_id',$1,true),set_config('app.space_id',$2,true)",
          [actor, space],
        );
        const { rows } = await c.query(
          `SELECT EXISTS(SELECT FROM torchling_governance.${table} WHERE ${column}=$1) AS visible`,
          [restrictedId],
        );
        access[name] = rows[0].visible;
      } catch (e) {
        if (e.code !== "42501") throw e;
        access[name] = e.code;
      } finally {
        await c.query("ROLLBACK");
      }
    }
    privileges[table] = access;
  }
  restricted.row.privileges = privileges;
  if (fixed)
    restricted.row.directReadDenied = Object.values(privileges).every(
      (a) =>
        !a.full_read && !a.any_read && !a.id_read && a.author === "42501" && a.other === "42501",
    );
  console.log(phase, "reviewer-privileges", JSON.stringify(privileges));
  const controlId = await control(ctx, ctx.memberId);
  ctx.priorTarget = controlId;
  const { value: menu } = await hit("control-appointments", path);
  const target = menu.subjects.find((s) => s.id === controlId);
  check(target, "control visible to publisher");
  const read = async (id) =>
    one(
      `SELECT r.state,r.space_id=$2 AND r.target=$3 AND r.position_id=$4 AND a.platform_account_id=$5 AS correct FROM torchling_governance.appointments r JOIN torchling_governance.principals a ON a.principal_id=r.requested_by WHERE r.id=$1`,
      [id, shared, target.id, position.id, uid],
    );
  const state = async (row, id, expected) => {
    const result = await read(id);
    row.persisted = result?.state === expected && result.correct;
  };
  const requests = [];
  for (const action of ["reject", "approve", "withdraw"]) {
    const id = randomUUID();
    const { row, value } = await hit(`request-${action}`, path, {
      action: "request",
      id,
      target: target.id,
      position: position.id,
      baseVersion: target.version,
      operation: "appoint",
      validUntil: Math.floor(Date.now() / 1000) + 3500,
      reason: `R13-${action}`,
    });
    if (!value?.digest) {
      ctx.useSpace(ctx.home);
      return;
    }
    await state(row, id, "requested");
    const item = { id, digest: value.digest, action };
    requests.push(item);
    if (action !== "withdraw") {
      const self = await hit(`self-${action}`, path, item, 403);
      await state(self.row, id, "requested");
      self.row.conflictAudit = (
        await one(
          `SELECT EXISTS(SELECT FROM torchling_governance.appointment_audit WHERE request_id=$1 AND platform_user_id=$2 AND reason='PERSON_CONFLICT' AND action=$3) AS ok`,
          [id, uid, action],
        )
      ).ok;
    }
  }
  const [reject, approve, withdraw] = requests;
  const own = await hit("own-withdraw", path, withdraw);
  await state(own.row, withdraw.id, "withdrawn");
  ctx.useSpace(ctx.home);
  const queue = async (label, expected = 200) => {
    const res = await hit(label, `${path}?queue=pending`, undefined, expected);
    if (!res.value?.requests) return res;
    const all = [...res.value.requests];
    let next = res.value.next;
    const seen = new Set();
    while (next) {
      check(!seen.has(next) && seen.size < 40, "finite appointment pages");
      seen.add(next);
      const page = await hit(
        `${label}-next`,
        `${path}?queue=pending&after=${encodeURIComponent(next)}`,
      );
      all.push(...page.value.requests);
      next = page.value.next;
    }
    res.row.submittedVisible = all.filter((r) => [reject.id, approve.id].includes(r.id)).length;
    res.row.withdrawnHidden = !all.some((r) => r.id === withdraw.id);
    res.row.restrictedHidden = !all.some((r) => r.id === restrictedId);
    res.row.totalsMatch =
      all.length === Number(res.value.pendingCount) + Number(res.value.expiredCount) &&
      new Set(all.map((r) => r.id)).size === all.length;
    return res;
  };
  let reviewer;
  await ctx.asMember(async () => {
    reviewer = await confirm(ctx, hit, 1);
    check(reviewer !== uid, "separate identities");
    await queue("nonadmin-pending", 403);
    await hit("nonadmin-detail", `${path}/${approve.id}`, undefined, 404);
    const denied = await hit("nonadmin-action", path, approve, 404);
    await state(denied.row, approve.id, "requested");
    ctx.useSpace(shared);
    // A public directory is not a selectable work context for ordinary members
    // (database/scope.ts), so the session middleware rejects it before the route.
    await hit("nonadmin-shared-list", path, undefined, 401);
    const visible = await hit("nonadmin-shared-action", path, approve, 401);
    await state(visible.row, approve.id, "requested");
  });
  const setRole = async (from, to) => {
    const changed = await db.query(
      `UPDATE public.member SET role=$1 WHERE "organizationId"=$2 AND "userId"=$3 AND role=$4`,
      [to, org, reviewer, from],
    );
    check(changed.rowCount === 1, "local membership fixture");
  };
  await setRole("member", "admin");
  try {
    await ctx.asMember(async ({ space }) => {
      await confirm(ctx, hit, 1);
      ctx.useSpace(space);
      const q = await queue("reviewer-pending");
      q.row.expectedCount = q.row.submittedVisible === (fixed ? 2 : 0);
      await hit("restricted-detail", `${path}/${restrictedId}`, undefined, 404);
      const hidden = await hit(
        "restricted-action",
        path,
        { action: "approve", id: restrictedId, digest: restricted.value.digest },
        404,
      );
      hidden.row.unchanged = (await read(restrictedId))?.state === "requested";
      q.row.eligibility = await one(
        `SELECT
    EXISTS(SELECT FROM public.space_members WHERE "organizationId"=$1 AND "spaceId"=$2 AND "userId"=$3 AND role IN ('owner','member')) AS member,
    EXISTS(SELECT FROM torchling_governance.visible_workspaces($1,$3) WHERE id=$2 AND kind='shared') AS visible,
    EXISTS(SELECT FROM torchling_governance.visible_workspaces($1,$4) WHERE id=$2 AND kind='shared') AS applicant,
    EXISTS(SELECT FROM torchling_governance.personal_workspaces WHERE uid=$3 AND org=$1 AND space=$5) AS home,
    EXISTS(SELECT FROM torchling_governance.principals WHERE platform_account_id=$3 AND platform='rakazo' AND kind='human' AND status='active') AS registered,
    EXISTS(SELECT FROM torchling_governance.principals p JOIN torchling_governance.public_bot_catalog c ON c.bot=p.bot_id AND c.org=$1 AND c.catalog=$2
      LEFT JOIN torchling_governance.representative_posts post ON post.bot=p.bot_id
      LEFT JOIN torchling_governance.workspace_requests w ON w.id=post.request AND w.org=$1 AND w.state='approved' AND w.result_id=p.bot_id
      WHERE p.principal_id=$6 AND (post.recipients IS NULL OR $3=ANY(post.recipients) OR w.applicant=$3)) AS audience,
    EXISTS(SELECT FROM torchling_governance.principals p JOIN torchling_governance.principals o ON o.principal_id=p.owner_id WHERE p.principal_id=$6 AND o.platform_account_id=$3) AS beneficiary`,
        [org, shared, reviewer, uid, space, target.id],
      );
      console.log(phase, "reviewer-eligibility", JSON.stringify(q.row.eligibility));
      ctx.useSpace(shared);
      const catalog = await queue("reviewer-shared");
      catalog.row.expectedCount = catalog.row.submittedVisible === 2;
      await hit("restricted-shared-detail", `${path}/${restrictedId}`, undefined, 404);
      await hit("reviewer-shared-detail", `${path}/${approve.id}`);
      console.log(phase, "reviewer-visible", q.row.submittedVisible, catalog.row.submittedVisible);
      ctx.useSpace(space);
      q.row.homeAndMembership = (
        await one(
          `SELECT EXISTS(SELECT FROM torchling_governance.personal_workspaces h JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid WHERE h.uid=$1 AND h.org=$2 AND h.space<>$3 AND m.role='admin') AS ok`,
          [reviewer, org, shared],
        )
      ).ok;
      const detail = await hit(
        "reviewer-detail",
        `${path}/${approve.id}`,
        undefined,
        fixed ? 200 : 404,
      );
      if (detail.value)
        detail.row.matches =
          detail.value.target === target.id &&
          detail.value.positionId === position.id &&
          detail.value.digest === approve.digest;
      if (fixed) {
        const second = await hit("reviewer-reject-detail", `${path}/${reject.id}`);
        second.row.matches =
          second.value?.target === target.id &&
          second.value?.positionId === position.id &&
          second.value?.digest === reject.digest;
      }
      const opp = await hit(
        "reviewer-cannot-withdraw",
        path,
        { ...approve, action: "withdraw" },
        404,
      );
      await state(opp.row, approve.id, "requested");
      await setRole("admin", "member");
      try {
        await queue("revoked-pending", 403);
        const cant = await hit("revoked-action", path, approve, 404);
        await state(cant.row, approve.id, "requested");
      } finally {
        await setRole("member", "admin");
      }
      for (const item of [reject, approve]) {
        const { id, action } = item;
        const initial = await hit(`reviewer-${action}`, path, item, fixed ? 200 : 404);
        const outcome = action === "approve" ? "applied" : "rejected";
        await state(initial.row, id, initial.row.status === 200 ? outcome : "requested");
        if (initial.row.status !== 200) continue;
        const duplicate = await hit(`repeat-${action}`, path, item);
        duplicate.row.replayed = duplicate.value?.replay === true;
        const opposite = await hit(
          `opposite-${action}`,
          path,
          { ...item, action: action === "approve" ? "reject" : "approve" },
          409,
        );
        await state(opposite.row, id, outcome);
        const audit = await one(
          `SELECT count(*) FILTER(WHERE reason='ACCEPTED' AND platform_user_id=$2 AND action=$3 AND mandate='admin')=1 AND count(*) FILTER(WHERE reason='ACCEPTED' AND action IN ('approve','reject'))=1 AND count(*) FILTER(WHERE reason='ACCEPTED' AND action='request' AND platform_user_id=$4)=1 AND count(*) FILTER(WHERE reason='REPLAY' AND platform_user_id=$2 AND action=$3)=1 AS verified FROM torchling_governance.appointment_audit WHERE request_id=$1`,
          [id, reviewer, action, uid],
        );
        initial.row.audit = audit.verified;
        const changed = await one(
          `SELECT EXISTS(SELECT FROM torchling_governance.public_roster r JOIN torchling_governance.principals p ON p.principal_id=r.principal_id AND p.status='active' WHERE r.principal_id=$1 AND r.position_id=$2 AND r.request_id=$3 AND r.version=$4) AS applied`,
          [target.id, position.id, id, target.version + 1],
        );
        initial.row.roster = changed.applied === (action === "approve");
        if (action === "approve") {
          const allowed = await one(
            `SELECT torchling_governance.position_guard($1,$2,$3,$4::jsonb) AND NOT torchling_governance.position_guard($1,$2,$3,'{"resource":"organization","tool":"roster","action":"admin"}'::jsonb) AS ok`,
            [
              target.id,
              target.version + 1,
              position.tasks[0],
              JSON.stringify(position.operations[0]),
            ],
          );
          initial.row.permissions = allowed.ok;
        }
      }
      if (fixed) {
        const done = await hit("reviewer-processed", `${path}?queue=processed`);
        done.row.both =
          done.value?.requests?.some((r) => r.id === reject.id && r.state === "rejected") &&
          done.value?.requests?.some((r) => r.id === approve.id && r.state === "applied");
        const finalQueue = await queue("reviewer-final");
        finalQueue.row.cleared = finalQueue.row.submittedVisible === 0;
        if (ctx.foreign) {
          ctx.useSpace(ctx.foreign);
          await hit("foreign-pending", `${path}?queue=pending`, undefined, 401);
          await hit("foreign-detail", `${path}/${approve.id}`, undefined, 401);
          const stateBefore = (await read(approve.id)).state;
          const cross = await hit("foreign-decision", path, { ...approve, action: "reject" }, 401);
          await state(cross.row, approve.id, stateBefore);
        }
      }
    });
  } finally {
    await setRole("admin", "member");
    ctx.useSpace(ctx.home);
  }
}
