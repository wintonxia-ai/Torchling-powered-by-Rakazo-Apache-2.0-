import { verifyOwner } from "../acl/local.mjs";
import { check, org } from "./clone.mjs";

// This supplementary fixture is created after business traffic and all consumers stop.
// All member changes concern synthetic actors created here. No stored model is changed.
export async function accessFixture({ db, name, one }) {
  await verifyOwner(db, name);
  check(
    org === "tl3-local" && /^torchling_wave1_c_[0-9a-f]{20}$/.test(name),
    "actor fixture database",
  );
  check(
    (
      await one(
        "select not exists(select from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()) ok",
      )
    ).ok,
    "authorization fixture exclusivity",
  );
  await db.query("begin");
  try {
    await db.query(`insert into public.organization(id,name,slug,"createdAt") values('w1-second','Second','w1-second',now());
 insert into public.spaces(id,name,"organizationId") values('w1-shared','Shared','w1-second');
 insert into torchling_governance.company_workspaces(org,shared) values('w1-second','w1-shared')`);
    for (const scenario of [
      "valid",
      "guest",
      "inactive",
      "paused",
      "deleting",
      "hidden",
      "foreign",
    ]) {
      const user = scenario === "foreign" ? "w1-valid" : "w1-" + scenario;
      const id = "w1-" + scenario,
        company = scenario === "foreign" ? "w1-second" : org;
      if (scenario !== "foreign")
        await db.query(
          `insert into public."user"(id,name,email,"updatedAt","deactivatedAt") values($1,'fixture',$2,now(),case when $3 then now() end)`,
          [user, user + "@example.invalid", scenario === "inactive"],
        );
      await db.query(
        `insert into public.spaces(id,name,"organizationId","pausedAt","deletingAt") values($1,'fixture',$2,case when $3 then now() end,case when $4 then now() end)`,
        [id, company, scenario === "paused", scenario === "deleting"],
      );
      await db.query(
        `insert into public.member(id,"userId","organizationId",role,"createdAt") values($1,$2,$3,$4,now())`,
        [id, user, company, scenario === "guest" ? "guest" : "member"],
      );
      await db.query(
        `insert into public.space_members(id,"userId","spaceId","organizationId","createdAt") values($1,$2,$1,$3,now()) on conflict do nothing`,
        [id, user, company],
      );
      await db.query(
        `insert into public.bots(id,name,color,"spaceId","userId","updatedAt") values($1,'fixture','blue',$1,$2,now())`,
        [id, user],
      );
      if (scenario !== "hidden")
        await db.query(
          `insert into torchling_governance.personal_workspaces(org,uid,space,main_bot) values($1,$2,$3,$3)`,
          [company, user, id],
        );
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}
