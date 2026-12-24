import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { tsImport } from "tsx/esm/api";

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
test("PG15 tenant restrictions, retired tickets, immutable bindings and CAD transitions and active references", async () => {
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: local node:test only, never run or cached through Turbo
  const connectionString = process.env.DOC_TEST_ADMIN_URL;
  const url = new URL(connectionString);
  assert.ok(
    url.hostname === "127.0.0.1" &&
      /^\/doc49[\w-]*$/.test(url.pathname) &&
      url.port &&
      Number(url.port) !== 53134 &&
      !url.search,
    "Disposable local doc49 fixture required",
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
 values($1,$2,'torchling-attachments','private_disk',$3,'native_upload','fixture.dwg','dwg','application/octet-stream',1,repeat('a',64),$4,'revision-1',$3,$5)`,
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
    const scope = async (org) => q("select set_config('app.org_id',$1,true)", [org]);
    const job = `insert into a_doc_cad_jobs(org,job_id,doc_id,source_revision_id,source_sha256,profile,kind,
      actor_id,ticket_id,etag,global_epoch,user_epoch,limits_json)
      values ($1,$2,$3,$4,repeat('a',64),repeat('b',64),'dxf',$5,$6,'revision-1',1,1,'{"bytes":67108864,"seconds":90}')`;
    const params = [o, r, d, v, u, t];
    await denied(job, params);
    await scope(o);
    await denied(job, [...params.slice(0, 5), old]);
    await q(job, params);
    await denied(
      "update a_doc_cad_jobs set status='succeeded',started_at=now(),finished_at=now()",
      [],
      "23514",
    );
    await denied("update a_doc_cad_jobs set org='unknown'");
    await q("update a_doc_cad_jobs set status='running',started_at=now()");
    await denied("update a_doc_cad_jobs set status='succeeded',finished_at=now()", [], "23514");
    const stage = `insert into a_doc_cad_derivatives(org,job_id,doc_id,source_revision_id,source_sha256,profile,kind,cache_key,generation,key_version)
      values ($1,$2,$3,$4,repeat('a',64),repeat('b',64),'dxf',repeat('c',64),$5,1)`;
    await denied(stage.replace("repeat('a'", "repeat('d'"), [o, r, d, v, s], "23503");
    await q(stage, [o, r, d, v, s]);
    await denied("update a_doc_cad_derivatives set state='gone',reserved_bytes=0", [], "23514");
    await q(
      "update a_doc_cad_derivatives set state='ready',bytes=10,reserved_bytes=0,manifest_json=$1",
      [
        JSON.stringify({
          manifest: {
            generation: s,
            parts: [{ kind: "dxf", size: 10, mime: "image/vnd.dxf" }],
            warnings: [],
          },
          digests: { dxf: "d".repeat(64) },
        }),
      ],
    );
    await q("update a_doc_cad_jobs set status='succeeded',finished_at=now()");
    const ref = `insert into a_doc_cad_refs(org,doc_id,profile,cache_key,generation,ticket_id,ref_id,purpose,expires_at)
      values ($1,$2,repeat('b',64),repeat('c',64),$3,$4,$5,'read',now()+interval '1 min')`;
    await denied(ref, [o, d, s, old, c], "23514");
    await q(ref, [o, d, s, t, c]);
    await denied("update a_doc_cad_derivatives set state='evicting'", [], "23514");
    for (const [org, bypass] of [
      ["", "off"],
      [randomUUID(), "off"],
      [o, "on"],
    ]) {
      await scope(org);
      await q("select set_config('app.rls_bypass',$1,true)", [bypass]);
      for (const table of ["a_doc_cad_jobs", "a_doc_cad_derivatives", "a_doc_cad_refs"])
        assert.equal((await q(`select * from ${table}`)).rowCount, 0);
      await denied(job, [o, randomUUID(), d, v, u, t]);
    }
    await scope(o);
    await q("set local app.rls_bypass='off'");
    await q("update a_doc_cad_refs set released_at=now()");
    await q("update a_doc_cad_derivatives set state='evicting'");
    await denied(ref, [o, d, s, t, randomUUID()], "23514");
    await q("update a_doc_cad_derivatives set state='gone',bytes=0,manifest_json=null");
    // Use exactly the production SQL bindings with the same restricted role and rollback fixture.
    const store = await tsImport(
      "../../../packages/db/src/doc-engine/cad-derivative-store.ts",
      import.meta.url,
    );
    assert(await store.hasCadSchema(db));
    const object = {
      org: o,
      doc: d,
      revision: v,
      sha: "a".repeat(64),
      profile: "b".repeat(64),
      intent: "dxf",
      jobId: randomUUID(),
      generation: randomUUID(),
      key: "c".repeat(64),
      version: 1,
    };
    const ticket = (await q("select * from a_doc_open_tickets where id=$1", [t])).rows[0];
    await store.queueCad(db, object, ticket, object.jobId);
    await store.stageCad(db, object);
    assert.equal(await store.findCad(db, object), undefined);
    await store.publishCad(db, object, {
      manifest: {
        generation: object.generation,
        parts: [{ kind: "dxf", size: 10, mime: "image/vnd.dxf" }],
        warnings: [],
      },
      digests: { dxf: "a".repeat(64) },
    });
    const found = await store.findCad(db, object, object.jobId);
    assert.deepEqual(found.object, object);
    const view = await store.refCad(db, object, ticket, "view");
    await store.renewCad(db, object, ticket, view);
    const batch = await store.listCad(db, o);
    assert.equal(batch.used, 10);
    assert(batch.rows[0].active);
    assert.equal(await store.evictCad(db, batch.rows[0], "claim"), false);
    await store.releaseCad(db, object, view, true);
    await store.invalidateCad(db, o, d);
    assert.equal(await store.findCad(db, object), undefined);
    const row = (await store.listCad(db, o)).rows[0];
    for (const op of ["claim", "check", "finish"]) assert(await store.evictCad(db, row, op));
    assert.equal((await store.listCad(db, o)).used, 0);
    await store.reconcileCad(db, o);
    const jobId = randomUUID();
    await store.queueCad(db, object, ticket, jobId);
    await store.failCad(db, o, { jobId, status: "failed", reason: "quota_exceeded" });
    assert.equal(
      (await q("select status from a_doc_cad_jobs where job_id=$1", [jobId])).rows[0].status,
      "blocked",
    );
    await q("set local role rakazo_app");
    await denied("select * from a_doc_cad_jobs");
  } finally {
    await q("rollback");
    await db.end();
  }
});
