import { randomUUID } from "node:crypto";
import type { CadJob, CadJobRequest } from "@rakazo/contracts/cad-preview";
import { cadManifest, cadPartKind } from "@rakazo/contracts/cad-preview";
import { z } from "zod";
import { readJsonColumn } from "../database/json-column.js";
import type { DocTx, TicketRow } from "./asset-store.js";
import { requireDoc } from "./asset-store.js";

export type CadSource = {
  org: string;
  doc: string;
  revision: string;
  sha: string;
  profile: string;
  intent: CadJobRequest["intent"];
};
export type CadObject = CadSource & {
  key: string;
  generation: string;
  version: number;
  jobId: string;
};
const stored = z
  .strictObject({
    manifest: cadManifest,
    digests: z.partialRecord(cadPartKind, z.string().regex(/^[0-9a-f]{64}$/)),
  })
  .refine(
    ({ manifest, digests }) =>
      manifest.parts.length === Object.keys(digests).length &&
      manifest.parts.every((p) => !!digests[p.kind]),
  );
export type CadStored = z.infer<typeof stored>;
export function parseCadRecord(
  id: string,
  json: unknown,
  generation: string,
  bytes: number,
  intent: string,
) {
  const record = readJsonColumn(
    stored,
    json,
    { table: "a_doc_cad_derivatives", column: "manifest_json", id },
    "reject",
  );
  requireDoc(
    record.manifest.generation === generation &&
      record.manifest.parts.reduce((a, p) => a + p.size, 0) === bytes &&
      record.manifest.parts.every((p) => (p.kind === "dxf") === (intent === "dxf")),
    "BAD_CAD_RECORD",
    503,
  );
  return record;
}
export async function hasCadSchema(tx: DocTx) {
  const result =
    await tx.query(`select count(*)::int as n from pg_class c where relnamespace='torchling_governance'::regnamespace
 and relname in ('a_doc_cad_jobs','a_doc_cad_derivatives','a_doc_cad_refs')
 and relowner='tlowner'::regrole and relkind='r' and relrowsecurity and relforcerowsecurity
 and not has_table_privilege('rakazo_app',oid,'SELECT,INSERT,UPDATE,DELETE')
 and not has_table_privilege(current_user,oid,'UPDATE,DELETE,TRUNCATE')
 and exists (select from pg_policy where polrelid=c.oid and polname='cad_tenant' and not polpermissive)`);
  return result.rows[0]?.n === 3;
}
const binding = (o: CadObject) => [o.org, o.key, o.profile, o.generation];
const objectMatch = "(org,cache_key,profile,generation)=($1,$2,$3,$4)";
const cols = `d.org,d.cache_key as key,d.profile,d.generation,d.key_version as version,d.job_id as "jobId",
 d.doc_id as doc,d.source_revision_id as revision,d.source_sha256 as sha,d.kind as intent`;
export async function findCad(tx: DocTx, s: CadSource, jobId?: string) {
  const row = (
    await tx.query<CadObject & { manifest_json: unknown; bytes: string }>(
      `select ${cols},d.manifest_json,d.bytes
 from a_doc_cad_derivatives d join a_doc_cad_jobs j using(org,job_id)
 where (d.org,d.doc_id,d.source_revision_id,d.source_sha256,d.profile,d.kind)=($1,$2,$3,$4,$5,$6)
 and ($7::uuid is null or d.job_id=$7) and d.state='ready' and d.invalidated_at is null and j.status='succeeded'
 order by d.key_version desc limit 1 for update of d`,
      [s.org, s.doc, s.revision, s.sha, s.profile, s.intent, jobId ?? null],
    )
  ).rows[0];
  if (!row) return;
  const { manifest_json, bytes, ...object } = row;
  return {
    object,
    product: parseCadRecord(row.jobId, manifest_json, row.generation, Number(bytes), s.intent),
  };
}
export async function queueCad(tx: DocTx, s: CadSource, t: TicketRow, jobId: string) {
  await tx.query(
    `insert into a_doc_cad_jobs(org,job_id,doc_id,source_revision_id,source_sha256,profile,kind,actor_id,ticket_id,etag,global_epoch,user_epoch,limits_json)
 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      s.org,
      jobId,
      s.doc,
      s.revision,
      s.sha,
      s.profile,
      s.intent,
      t.user_id,
      t.id,
      t.bound_etag,
      t.bound_global_epoch,
      t.bound_user_epoch,
      JSON.stringify({ bytes: 67108864, seconds: s.intent === "dxf" ? 90 : 120 }),
    ],
  );
}
export async function stageCad(tx: DocTx, o: CadObject) {
  const started = await tx.query(
    `update a_doc_cad_jobs set status='running',started_at=clock_timestamp()
 where org=$1 and job_id=$2 and status='queued' and source_revision_id=$3 and source_sha256=$4`,
    [o.org, o.jobId, o.revision, o.sha],
  );
  requireDoc(started.rowCount === 1);
  await tx.query(
    `insert into a_doc_cad_derivatives(org,cache_key,profile,generation,key_version,job_id,doc_id,source_revision_id,source_sha256,kind)
 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [...binding(o), o.version, o.jobId, o.doc, o.revision, o.sha, o.intent],
  );
}
export async function publishCad(tx: DocTx, o: CadObject, p: CadStored) {
  const bytes = p.manifest.parts.reduce((a, v) => a + v.size, 0);
  parseCadRecord(o.jobId, p, o.generation, bytes, o.intent);
  const ready = await tx.query(
    `update a_doc_cad_derivatives set state='ready',reserved_bytes=0,bytes=$5,manifest_json=$6,last_used_at=clock_timestamp()
 where ${objectMatch} and state='staging' and invalidated_at is null and job_id=$7 and source_revision_id=$8 and source_sha256=$9`,
    [...binding(o), bytes, JSON.stringify(p), o.jobId, o.revision, o.sha],
  );
  requireDoc(ready.rowCount === 1);
  const done = await tx.query(
    "update a_doc_cad_jobs set status='succeeded',finished_at=clock_timestamp() where org=$1 and job_id=$2 and status='running'",
    [o.org, o.jobId],
  );
  requireDoc(done.rowCount === 1);
}
export async function failCad(
  tx: DocTx,
  org: string,
  job: Exclude<CadJob, { status: "queued" | "running" | "succeeded" }>,
) {
  await tx.query(
    `update a_doc_cad_jobs set status=case when status='queued' and $3::text='timed_out' then 'cancelled'
 when status='queued' and $3::text='failed' then 'blocked' else $3 end,reason=$4,finished_at=clock_timestamp()
 where org=$1 and job_id=$2 and status in ('queued','running')`,
    [org, job.jobId, job.status, "reason" in job ? job.reason : null],
  );
  await tx.query(
    "update a_doc_cad_derivatives set state='quarantined' where org=$1 and job_id=$2 and state='staging'",
    [org, job.jobId],
  );
}
export async function refCad(tx: DocTx, o: CadObject, t: TicketRow, purpose: "view" | "read") {
  const ref = randomUUID();
  await tx.query(
    `insert into a_doc_cad_refs(org,cache_key,profile,generation,ref_id,ticket_id,doc_id,purpose,expires_at)
 values($1,$2,$3,$4,$5,$6,$7,$8,least($9::timestamptz,clock_timestamp()+interval '45 seconds'))`,
    [...binding(o), ref, t.id, o.doc, purpose, t.expires_at],
  );
  return ref;
}
export async function releaseCad(tx: DocTx, o: CadObject, ref: string, touch: boolean) {
  await tx.query(
    `update a_doc_cad_refs set released_at=clock_timestamp() where ${objectMatch} and ref_id=$5 and released_at is null`,
    [...binding(o), ref],
  );
  if (touch)
    await tx.query(
      `update a_doc_cad_derivatives set last_used_at=clock_timestamp() where ${objectMatch} and state='ready' and invalidated_at is null`,
      binding(o),
    );
}
export async function invalidateCad(tx: DocTx, org: string, doc: string) {
  await tx.query(
    `update a_doc_cad_jobs set status='cancelled',finished_at=clock_timestamp() where org=$1 and doc_id=$2 and status in ('queued','running')`,
    [org, doc],
  );
  await tx.query(
    `update a_doc_cad_derivatives set invalidated_at=clock_timestamp(),state=case when state='staging' then 'quarantined' else state end
 where org=$1 and doc_id=$2 and invalidated_at is null and state<>'gone'`,
    [org, doc],
  );
}
export type CadRow = CadObject & {
  state: string;
  bytes: number;
  active: boolean;
  pinned: boolean;
  reproducible: boolean;
  invalid: boolean;
  lastUsed: number;
  stamp: string;
};
const active = `exists(select from a_doc_cad_refs r where (r.org,r.cache_key,r.profile,r.generation)=(d.org,d.cache_key,d.profile,d.generation) and r.released_at is null)`;
export async function listCad(tx: DocTx, org: string) {
  const rows = await tx.query<CadRow>(
    `select ${cols},d.state,(d.bytes+d.reserved_bytes)::int as bytes,d.pinned,d.reproducible,
 d.invalidated_at is not null as invalid,d.last_used_at::text as stamp,extract(epoch from d.last_used_at)::float8*1000 as "lastUsed",
 ${active} as active from a_doc_cad_derivatives d where d.org=$1 and d.state<>'gone'
 order by (d.invalidated_at is null), (d.state='ready'), d.last_used_at limit 256`,
    [org],
  );
  const sum = await tx.query(
    "select coalesce(sum(bytes+reserved_bytes),0) as used from a_doc_cad_derivatives where org=$1 and state<>'gone'",
    [org],
  );
  return { rows: rows.rows, used: Number(sum.rows[0].used) };
}
export async function evictCad(tx: DocTx, o: CadRow, action: "claim" | "check" | "finish") {
  const p = binding(o);
  const locked = await tx.query(
    `select state from a_doc_cad_derivatives where ${objectMatch} and not pinned and reproducible
 and last_used_at=$5::timestamptz for update`,
    [...p, o.stamp],
  );
  const state = locked.rows[0]?.state;
  if (
    !state ||
    !(action === "claim"
      ? ["quarantined", "ready", "evicting"].includes(state)
      : state === "evicting")
  )
    return false;
  const next =
    action === "finish"
      ? "state='gone',bytes=0,reserved_bytes=0,manifest_json=null"
      : "state='evicting'";
  const changed = await tx.query(
    `update a_doc_cad_derivatives d set ${next} where ${objectMatch} and not ${active}`,
    p,
  );
  return changed.rowCount === 1;
}
// Called under the global lease. Leave uncertain references charged until confirmed by the owner.
export async function reconcileCad(tx: DocTx, org: string) {
  await tx.query(
    `update a_doc_cad_jobs set status='cancelled',finished_at=clock_timestamp()
 where org=$1 and status in ('running','queued') and created_at<clock_timestamp()-interval '10 minutes'`,
    [org],
  );
  await tx.query(
    `update a_doc_cad_derivatives d set state='quarantined' where d.org=$1 and d.state='staging'
 and exists(select from a_doc_cad_jobs j where j.org=d.org and j.job_id=d.job_id and j.status='cancelled')`,
    [org],
  );
  await tx.query(
    `update a_doc_cad_refs r set released_at=clock_timestamp() where r.org=$1 and r.released_at is null
 and r.expires_at<clock_timestamp()-interval '1 minute' and not exists(select from a_doc_open_tickets t
 where t.org=r.org and t.id=r.ticket_id and t.expires_at>clock_timestamp() and t.revoked_at is null)`,
    [org],
  );
}

export async function renewCad(tx: DocTx, o: CadObject, t: TicketRow, ref: string) {
  const result = await tx.query(
    `update a_doc_cad_refs set expires_at=least($7::timestamptz,clock_timestamp()+interval '45 seconds')
 where ${objectMatch} and ref_id=$5 and ticket_id=$6 and released_at is null`,
    [...binding(o), ref, t.id, t.expires_at],
  );
  requireDoc(result.rowCount === 1);
}
export async function quarantineCad(tx: DocTx, o: CadObject) {
  await tx.query(
    `update a_doc_cad_derivatives set state='quarantined' where ${objectMatch} and state='ready'`,
    binding(o),
  );
}
