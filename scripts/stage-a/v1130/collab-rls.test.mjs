import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
test("PG15 tenant restrictions, retired tickets, immutable bindings and ordered recovery cleanup", async () => {
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: local node:test only, never run or cached through Turbo
  const connectionString = process.env.DOC_TEST_ADMIN_URL;
  const url = new URL(connectionString);
  assert.ok(
    url.hostname === "127.0.0.1" &&
      /^\/doc48[\w-]*$/.test(url.pathname) &&
      url.port &&
      url.port !== "53134" &&
      !url.search,
    "Disposable local doc48 fixture required",
  );
  const db = new Client({ connectionString });
  await db.connect();
  const q = (sql, p) => db.query(sql, p);
  const denied = async (sql, p, code = "42501") => {
    await q("savepoint expect_denial");
    await assert.rejects(q(sql, p), { code });
    await q("rollback to expect_denial");
  };
  const [o, u, m, d, v, t, r, s, c, old] = Array.from({ length: 10 }, () => randomUUID());
  try {
    await q(
      "begin;set local search_path=pg_catalog,torchling_governance,public;set local statement_timeout='8s'",
    );
    await q('insert into public.organization(id,name,slug,"createdAt") values($1,$1,$1,now())', [
      o,
    ]);
    await q('insert into public."user"(id,name,email,"updatedAt") values($1,$1,$2,now())', [
      u,
      `${u}@example.invalid`,
    ]);
    await q("insert into public.member values($1,$2,$3,'member',now())", [m, o, u]);
    await q(
      `insert into a_doc_assets(org,id,namespace,owner_kind,owner_object_id,source_kind,file_name,ext,detected_mime,size_bytes,sha256,current_revision_id,current_etag,created_by,created_member_snapshot_id)
 values($1,$2,'torchling-attachments','private_disk',$3,'native_upload','fixture.docx','docx','application/octet-stream',1,repeat('a',64),$4,'revision-1',$3,$5)`,
      [o, d, u, v, m],
    );
    await q(
      `insert into a_doc_revisions(org,doc_id,id,revision_no,etag,storage_backend,storage_key,content_sha256,size_bytes,actor_type,actor_id,actor_member_snapshot_id)
 values($1,$2,$3,1,'revision-1','local_managed','test',repeat('a',64),1,'human',$4,$5)`,
      [o, d, v, u, m],
    );
    await q(
      `insert into a_doc_acl_epochs(org,doc_id,subject_user_id,last_event_kind,updated_by) values($1,$2,'*','init',$3)`,
      [o, d, u],
    );
    for (const ticket of [t, old])
      await q(
        `insert into a_doc_open_tickets(id,org,doc_id,user_id,member_id,session_id,token_hash,derived_perm,bound_revision_id,bound_etag,bound_global_epoch,bound_user_epoch,expires_at,revoked_at,revoke_reason)
 values($1,$2,$3,$4,$5,$4,encode(sha256(convert_to($6,'utf8')),'hex'),'read',$7,'revision-1',1,1,now()+interval '5 min',case when $8 then now() end,'fixture')`,
        [ticket, o, d, u, m, randomUUID(), v, ticket === old],
      );
    await q("set local role rakazo_doc_engine;set local app.rls_bypass='off'");
    const room =
      "insert into a_doc_collab_rooms(org,doc_id,room_id,engine,phase,base_revision_id,base_etag,global_epoch,office_key,expires_at) values($1,$2,$3,'office','active',$4,'revision-1',1,repeat('k',43),now()+interval '4 min')";
    await denied(room, [o, d, r, v]);
    const scope = async (org) => q("select set_config('app.org_id',$1,true)", [org]);
    await scope(o);
    await q(room, [o, d, r, v]);
    const member = `insert into a_doc_collab_members(org,doc_id,room_id,ticket_id,participant_id,user_epoch,permission,expires_at) values($1,$2,$3,$4,'participant',$5,$6,now()+interval '1 min')`;
    await denied(member, [o, d, r, old, 1, "read"]);
    await denied(member, [o, d, r, t, 2, "read"]);
    await denied(member, [o, d, r, t, 1, "edit"]);
    await q(member, [o, d, r, t, 1, "read"]);
    await denied("update a_doc_collab_members set permission='edit'");
    const receipt = `insert into a_doc_office_receipts(org,doc_id,room_id,receipt_id,event_hash,kind,parent_id,base_revision_id,base_etag,content_sha256,storage_backend,storage_key,size_bytes,actor_ref,decision,expires_at)
 values($1,$2,$3,$4,sha256(convert_to($5,'utf8')),$6,$7,$8,'revision-1',repeat('b',64),'local_managed','fixture',1,'participant',$9,now()+interval '5 min')`;
    await q(receipt, [o, d, r, s, s, "snapshot", null, v, "stored"]);
    await q(receipt, [o, d, r, c, c, "candidate", s, v, "pending"]);
    await denied(
      receipt,
      [o, d, r, randomUUID(), "grandchild", "candidate", c, v, "pending"],
      "23514",
    );
    const tables = ["a_doc_collab_rooms", "a_doc_collab_members", "a_doc_office_receipts"];
    for (const [tenant, bypass] of [
      ["", "off"],
      [randomUUID(), "off"],
      [o, "on"],
    ]) {
      await scope(tenant);
      await q("select set_config('app.rls_bypass',$1,true)", [bypass]);
      for (const table of tables) assert.equal((await q(`select 1 from ${table}`)).rowCount, 0);
      await denied(member, [o, d, r, t, 1, "read"]);
    }
    await scope(o);
    await q("set local app.rls_bypass='off'");
    for (const table of tables) assert.equal((await q(`delete from ${table}`)).rowCount, 0);
    await q("reset role");
    await q("update a_doc_open_tickets set revoked_at=now(),revoke_reason='test' where id=$1", [t]);
    await q("update a_doc_assets set customer_expires_at=now()-interval '1 second' where id=$1", [
      d,
    ]);
    await q("set local role rakazo_doc_engine");
    await q("update a_doc_collab_rooms set phase='revoked'");
    assert.equal((await q("update a_doc_collab_members set revoked_at=now()")).rowCount, 1);
    await denied("delete from a_doc_collab_rooms", [], "23503");
    await denied("delete from a_doc_office_receipts where kind='snapshot'", [], "23503");
    for (const target of [
      "a_doc_office_receipts where kind='candidate'",
      "a_doc_office_receipts",
      "a_doc_collab_members",
      "a_doc_collab_rooms",
    ])
      assert.equal((await q(`delete from ${target}`)).rowCount, 1);
  } finally {
    await q("rollback");
    await db.end();
  }
});
