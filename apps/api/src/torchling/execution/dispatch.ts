import { z } from "zod";
import { hash, uuid } from "../../routes/torchling-work/model.js";
import type { Snapshot } from "./model.js";
import { id, refuse } from "./model.js";
import { token } from "./receipt.js";

export const closedHosts = Object.freeze({ orcaLocalHost: false, remoteGatewayHost: false });
export type HostFlags = { readonly [K in keyof typeof closedHosts]: boolean };
const positive = z.int().positive();
const revision = z.int32().positive();
const digest = z.string().regex(/^[a-f0-9]{64}$/);

// Facts returned by the server's locked authority readers only. A grant for
// another branch, action, device version or directory cannot replace this one.
const target = z.discriminatedUnion("path", [
  z.strictObject({
    path: z.literal("orca_local"),
    deviceId: id,
    bindingId: uuid,
    bindingVersion: positive,
    instanceDigest: digest,
    orcaBotDigest: digest,
    rootRef: uuid,
    grantId: uuid,
    grantVersion: positive,
    action: z.enum(["read", "search"]),
  }),
  z.strictObject({
    path: z.literal("gateway_remote"),
    projectId: id,
    repositoryId: id,
    branch: id,
    action: token,
    grantId: uuid,
    grantVersion: positive,
  }),
]);
const tenant = { org: id, spaceId: id, userId: id };
const order = { ...tenant, workId: uuid, revision };
const assignment = {
  ...order,
  botId: id,
  assignmentId: uuid,
  parentAttemptId: uuid.nullable(),
  target,
};
const authority = z.strictObject({
  ...assignment,
  // A projection of work_people and the effective, independent grants. The
  // reader also checks group/source, holds, Bot tenure and session validity.
  authorized: z.literal(true),
  revokedAt: z.null(),
  expiresAt: positive,
  state: z.enum(["open", "returned"]),
  reviewerId: id,
  reviewer: z.strictObject({ id, kind: z.literal("human"), active: z.literal(true) }),
  criteria: z
    .string()
    .max(4000)
    .regex(/[^\s\p{C}]/u)
    .refine((s) => !/[\0\p{Surrogate}]/u.test(s)),
  criteriaVersion: revision,
});
const task = z.strictObject({
  ...assignment,
  attemptId: uuid,
  routeId: uuid,
  generation: positive,
  fence: positive,
});
const authorization = z.strictObject({
  task,
  producer: token,
  instanceId: token,
  revokedAt: z.null(),
  expiresAt: positive,
});
export type Task = z.infer<typeof task>;
export type Tenant = Pick<Task, keyof typeof tenant>;
export type Authority = z.infer<typeof authority>;
export type HostAuthorization = z.infer<typeof authorization>;

export function currentAuthority(
  expected: Tenant & { workId: string; expectedRevision: number },
  value: unknown,
  now: number,
) {
  const parsed = authority.safeParse(value);
  if (!parsed.success) refuse("FORBIDDEN");
  const a = parsed.data;
  if (
    a.org !== expected.org ||
    a.spaceId !== expected.spaceId ||
    a.userId !== expected.userId ||
    a.workId !== expected.workId ||
    !positive.safeParse(now).success ||
    a.expiresAt <= now
  )
    refuse("FORBIDDEN");
  if (a.revision !== expected.expectedRevision) refuse("STALE_WORK");
  if (a.reviewer.id !== a.reviewerId || a.reviewer.id === a.botId) refuse("INVALID_ACCEPTANCE");
  return a;
}

export function acceptance(a: Authority) {
  return hash(a.reviewerId, a.criteriaVersion, a.criteria);
}

export function assignmentMatches(a: Authority, t: Task) {
  return (
    a.botId === t.botId &&
    a.assignmentId === t.assignmentId &&
    a.parentAttemptId === t.parentAttemptId &&
    hash(a.target) === hash(t.target)
  );
}

// Child credentials are independent, but never widen the original task.
export function withinParent(child: Task["target"], parent: Task["target"]) {
  if (child.path === "gateway_remote")
    return (
      parent.path === child.path &&
      child.projectId === parent.projectId &&
      child.repositoryId === parent.repositoryId &&
      child.branch === parent.branch &&
      child.action === parent.action
    );
  return (
    parent.path === child.path &&
    child.rootRef === parent.rootRef &&
    child.deviceId === parent.deviceId &&
    child.instanceDigest === parent.instanceDigest &&
    child.action === parent.action
  );
}

export function requireHost(state: Snapshot, flags: HostFlags, proof: null): never;
export function requireHost(
  state: Snapshot,
  flags: HostFlags,
  proof: { task: Task; authorization: unknown; now: number },
): HostAuthorization;
export function requireHost(
  state: Snapshot,
  flags: HostFlags,
  proof: { task: Task; authorization: unknown; now: number } | null,
): HostAuthorization {
  const r = state.route;
  if (
    r?.state !== "active" ||
    (r.path === "orca_local" ? flags.orcaLocalHost : flags.remoteGatewayHost) !== true ||
    !proof
  )
    refuse("UNVERIFIED_HOST");
  const parsed = authorization.safeParse(proof.authorization);
  if (!parsed.success) refuse("UNVERIFIED_HOST");
  const grant = parsed.data;
  const t = grant.task;
  if (
    !positive.safeParse(proof.now).success ||
    grant.expiresAt <= proof.now ||
    t.workId !== state.workId ||
    t.attemptId !== state.attemptId ||
    t.revision !== state.revision ||
    t.routeId !== r.routeId ||
    t.target.path !== r.path ||
    t.generation !== r.generation ||
    t.fence !== r.fence ||
    hash(t) !== hash(task.parse(proof.task))
  )
    refuse("UNVERIFIED_HOST");
  return grant;
}
