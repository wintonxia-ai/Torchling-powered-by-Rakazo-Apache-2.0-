import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { check, org, root } from "../rehearsal/clone.mjs";

const api = "/api/v1/torchling/";
export async function native(ctx, hit) {
  const name = `rthirteen-${randomUUID().slice(0, 8)}`;
  const { value } = await hit("skill-create", "/rpc/agentSkills/create", {
    name,
    description: "R13",
    body: "synthetic",
  });
  if (!value?.id) return;
  const skillId = value.id;
  const saved = await hit("skill-save", "/rpc/agentSkills/update", {
    skillId,
    description: name,
    body: "updated",
  });
  const loaded = await hit("skill-read", "/rpc/agentSkills/get", { skillId });
  saved.row.persisted =
    loaded.value?.description === name &&
    (
      await ctx.one(
        `SELECT description=$4 AND position('updated' in content)>0 AS ok FROM public.agent_skills WHERE id=$1 AND "userId"=$2 AND "spaceId"=$3`,
        [skillId, ctx.uid, ctx.home, name],
      )
    )?.ok === true;
  return skillId;
}
export async function bind(ctx, hit, skill) {
  const path = `${api}personal-skills`;
  const get = () => hit("skill-load-roles", `${path}?skill=${encodeURIComponent(skill)}`);
  const first = await get();
  if (!first.value?.roles?.length) return;
  const roles = [first.value.roles[0].id];
  const cmd = { action: "bind", skill, roles, revision: first.value.revision };
  const bound = await hit("skill-bind", path, cmd);
  if (bound.row.status !== 200) return;
  const now = await get();
  bound.row.persisted =
    now.value?.selected?.[0] === roles[0] &&
    (
      await ctx.one(
        `SELECT revision=1 AND roles=$2::text[] AS ok FROM torchling_governance.personal_skill_training WHERE skill=$1 AND uid=$3 AND space=$4 AND org=$5`,
        [skill, roles, ctx.uid, ctx.home, org],
      )
    )?.ok === true;
  await hit("skill-stale", path, cmd, 409);
  await hit("skill-unbind", path, { ...cmd, revision: now.value.revision, roles: [] });
}
export async function catalog(ctx, hit) {
  const catalog = JSON.parse(await readFile(join(root, "yansheng/skills/catalog.v1.json"), "utf8"));
  const p = catalog.packages.find(
    (p) =>
      !p.findings.some((f) => f.level === "block") &&
      !p.manifest.tool_requirements.required.length &&
      !p.manifest.dependencies.skills.length &&
      !p.manifest.dependencies.policies.length &&
      p.manifest.activation.mode !== "mandatory",
  );
  check(p, "catalog fixture");
  const { id, version, digest } = p;
  // Precondition for the installation tests only. Never execute a model or fabricate a case run.
  await ctx.db.query(
    `INSERT INTO torchling_governance.skill_center_versions(org,skill,version,digest,package) VALUES($1,$2,$3,$4,$5)`,
    [org, id, version, digest, p],
  );
  await ctx.db.query(
    `INSERT INTO torchling_governance.skill_center_events(org,skill,version,actor_id,actor_name,action,note) VALUES($1,$2,$3,$4,'fixture','approved','R13 fixture')`,
    [org, id, version, ctx.uid],
  );
  await ctx.db.query(
    `INSERT INTO torchling_governance.skill_center_active(org,skill,version) VALUES($1,$2,$3)`,
    [org, id, version],
  );
  const path = `${api}skill-center`;
  const rolePath = `${api}skill-roles`;
  for (const mode of ["recommended", "unbound"]) {
    const { value } = await hit("catalog-roles", `${rolePath}?skill=${id}`);
    if (!value?.roles?.length) break;
    const role = value.roles[0].id;
    const { row } = await hit(`catalog-${mode}`, rolePath, {
      skill: id,
      version,
      digest,
      role,
      mode,
      base: value.revision,
      reason: "fixture",
    });
    if (row.status !== 200) break;
    row.persisted =
      (
        await ctx.one(
          `SELECT EXISTS(SELECT FROM torchling_governance.skill_center_role_bindings WHERE org=$1 AND skill=$2 AND role_key=$3 AND mode='recommended') AS bound`,
          [org, id, role],
        )
      ).bound ===
      (mode === "recommended");
  }
  const read = () => hit("catalog-read", `${path}?id=${id}&version=${version}`);
  for (const action of ["installed", "removed"]) {
    const { value } = await read();
    if (!value) break;
    const { row } = await hit(`catalog-${action}`, path, {
      id,
      version,
      digest,
      revision: value.revision,
      action,
    });
    if (row.status !== 200) break;
    const expected = action === "installed";
    const { installed } = await ctx.one(
      `SELECT EXISTS(SELECT FROM torchling_governance.skill_center_installs i JOIN public.agent_skills a ON a.id=i.native_id WHERE i.org=$1 AND i.uid=$2 AND i.space=$3 AND i.skill=$4 AND a."spaceId"=i.space AND a."userId"=i.uid) AS installed`,
      [org, ctx.uid, ctx.home, id],
    );
    row.persisted = installed === expected && (await read()).value?.installed === expected;
  }
}
