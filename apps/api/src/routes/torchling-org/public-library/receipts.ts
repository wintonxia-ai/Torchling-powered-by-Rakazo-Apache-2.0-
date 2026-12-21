import type { Prisma } from "@rakazo/db";
import type { Session } from "../../torchling-customer/http.js";
import { reject } from "../../torchling-customer/http.js";
import { digest } from "./data.js";
import type { Command, Ref } from "./schema.js";

export type Context = {
  tx: Prisma.TransactionClient;
  org: string;
  session: Session;
  invoke: (input: object) => Promise<object>;
};
type Write = Extract<Command, { requestId: string }>;
export type ApplyContext = Context & { op: Write };
export async function scope({ tx, org, session: { actor } }: Context, space = actor.spaceId) {
  const [r] = await tx.$queryRaw<
    { ok: string }[]
  >`SELECT set_config('app.org_id',${org},true) ok,set_config('app.space_id',${space},true)
 WHERE current_setting('app.user_id',true)=${actor.userId} AND current_setting('app.rls_bypass',true)='off'
 AND EXISTS(SELECT FROM public.space_members m JOIN public.spaces s ON s.id=m."spaceId" AND s."organizationId"=m."organizationId"
 WHERE m."organizationId"=${org} AND m."spaceId"=${space} AND m."userId"=${actor.userId} AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL)`;
  if (!r) reject("FORBIDDEN");
}
export async function once(c: ApplyContext, work: () => Promise<object>) {
  const {
    tx,
    org,
    session: {
      actor: { userId: uid, spaceId: space },
    },
    op,
  } = c;
  const { requestId: id, ref } = op;
  const hash = digest(op);
  await scope(c);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${org}||${uid}||${id}::uuid::text,1))`;
  const [saved] = await tx.$queryRaw<
    { request_hash: string; result_ref: object }[]
  >`SELECT request_hash,result_ref FROM torchling_governance.public_library_receipts
 WHERE org=${org} AND actor=${uid} AND source_space=${space} AND request_id=${id}::uuid`;
  if (saved) {
    if (saved.request_hash !== hash) reject("CONFLICT");
    return saved.result_ref;
  }
  if (process.env.TORCHLING_PUBLIC_LIBRARY_WRITE !== "1") reject("FORBIDDEN");
  const [old] =
    (await tx.$queryRaw`SELECT 1 FROM torchling_governance.ai_organizations WHERE org=${org} AND owner_id=${uid} AND request_id=${id}::uuid`) as unknown[];
  if (old) reject("CONFLICT");
  const result = await work();
  await scope(c);
  await tx.$executeRaw`INSERT INTO torchling_governance.public_library_receipts
 (org,actor,source_space,request_id,action,family,kind,template_id,revision,digest,request_hash,target_ref,stage,result_ref)
 VALUES(${org},${uid},${space},${id}::uuid,${op.action},${ref.family},${ref.kind},${ref.id},${ref.revision}::int,${ref.digest},${hash},${JSON.stringify({ type: op.target.type, target: digest(op.target) })}::jsonb,${"stage" in result ? String(result.stage) : "saved"},${JSON.stringify(result)}::jsonb)`;
  return result;
}
export async function bind(
  c: ApplyContext,
  space: string,
  kind: "bot" | "team",
  id: string,
  slot: string,
  ref: Ref,
  payload: object,
  options: { appointment?: object; member?: object; state?: string } = {},
) {
  const {
    tx,
    org,
    session: { actor },
    op,
  } = c;
  const uid = actor.userId;
  const count = await tx.$executeRaw`INSERT INTO torchling_governance.public_library_bindings
 (org,space,owner_id,object_kind,object_id,slot,revision,request_id,source_space,template_ref,payload_snapshot,snapshot_digest,appointment_ref,membership_ref,effective_state)
 SELECT ${org},${space},${uid},${kind},${id},${slot},coalesce(max(revision),0)+1,${op.requestId}::uuid,${actor.spaceId},${JSON.stringify(ref)}::jsonb,${JSON.stringify(payload)}::jsonb,${digest(payload)},${JSON.stringify(options.appointment) ?? null}::jsonb,${JSON.stringify(options.member) ?? null}::jsonb,${options.state ?? "active"}
 FROM torchling_governance.public_library_bindings WHERE org=${org} AND space=${space} AND owner_id=${uid} AND object_kind=${kind} AND object_id=${id} AND slot=${slot}`;
  if (count !== 1) reject("CONFLICT");
}
