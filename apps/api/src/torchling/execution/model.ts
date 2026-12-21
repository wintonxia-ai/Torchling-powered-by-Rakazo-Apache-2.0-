import { ClientError } from "@rakazo/core";
import { z } from "zod";
import { uuid } from "../../routes/torchling-work/model.js";

export const id = z
  .string()
  .min(1)
  .max(160)
  .refine((value) => value.trim() === value && !/[\0\p{Surrogate}]/u.test(value));
const revision = z.int32().positive();
const positive = z.int().positive();
const work = { workId: uuid, expectedRevision: revision };
const change = { ...work, requestId: uuid };
const pin = { routeId: uuid, generation: positive, fence: positive };
const local = {
  path: z.literal("orca_local"),
  deviceId: id,
  bindingId: uuid,
  bindingVersion: positive,
};
const remote = { path: z.literal("gateway_remote") };
const reserve = { ...change, kind: z.literal("reserve") };
const replace = {
  ...change,
  ...pin,
  kind: z.literal("switch"),
  stopProofId: uuid,
  revokeProofId: uuid,
  diffProofId: uuid,
};

export const command = z.union([
  z.strictObject({ ...work, kind: z.literal("read") }),
  z.strictObject({ ...reserve, ...local }),
  z.strictObject({ ...reserve, ...remote }),
  z.strictObject({ ...work, ...pin, kind: z.literal("dispatch"), attemptId: uuid }),
  z.strictObject({ ...change, ...pin, kind: z.literal("unknown"), attemptId: uuid }),
  z.strictObject({
    ...change,
    ...pin,
    kind: z.literal("child"),
    parentAttemptId: uuid,
    assignmentId: uuid,
  }),
  z.strictObject({ ...replace, ...local }),
  z.strictObject({ ...replace, ...remote }),
  // Legacy evidence-only reads are still denied by the sealed DB service.
  z.strictObject({
    ...work,
    kind: z.literal("receipt"),
    evidenceId: uuid,
    attemptId: uuid.optional(),
  }),
]);

export type ExecutionCommand = z.infer<typeof command>;

const route = z.strictObject({
  ...pin,
  path: z.enum(["orca_local", "gateway_remote"]),
  state: z.enum(["active", "unknown"]),
  workRevision: revision,
});

export const snapshot = z
  .strictObject({
    workId: uuid,
    revision,
    workState: z.enum(["open", "returned", "pending_review", "approved"]),
    route: route.nullable(),
    attemptId: uuid.nullable(),
    replayed: z.boolean(),
  })
  .refine((s) => (s.route === null) === (s.attemptId === null));

export type Snapshot = z.infer<typeof snapshot>;
export type ExecutionResult = Pick<Snapshot, "workId" | "revision" | "replayed" | "attemptId"> & {
  route: Omit<z.infer<typeof route>, "workRevision"> | null;
  runtimeEnabled: false;
  receipt: "archived" | "recorded" | null;
};

const failures = {
  INVALID_INPUT: ["BAD_REQUEST", "执行登记参数无效"],
  FORBIDDEN: ["FORBIDDEN", "当前无权操作此工作单"],
  STALE_BINDING: ["FORBIDDEN", "原设备绑定已失效"],
  NO_CHILD_ASSIGNMENT: ["FORBIDDEN", "缺少有效的子分配"],
  UNVERIFIED_HOST: ["FORBIDDEN", "执行宿主未获授权"],
  INVALID_ACCEPTANCE: ["FORBIDDEN", "验收人或验收标准无效"],
  CLARIFICATION_CONFLICT: ["CONFLICT", "澄清问题与原执行记录不符或已答复"],
  UNVERIFIED_SWITCH: ["FORBIDDEN", "无法核验切换证据"],
  UNVERIFIED_RECEIPT: ["FORBIDDEN", "无法核验运行回执"],
  NOT_FOUND: ["NOT_FOUND", "工作单不存在"],
  STALE_WORK: ["CONFLICT", "工作单已变更"],
  ROUTE_CONFLICT: ["CONFLICT", "执行路径或尝试已变更"],
  ROUTE_OCCUPIED: ["CONFLICT", "工作单已有执行路径"],
  REQUEST_CONFLICT: ["CONFLICT", "请求编号与原操作不符"],
  RECEIPT_CONFLICT: ["CONFLICT", "运行回执与原记录不符"],
  BUSY: ["CONFLICT", "工作单正在变更"],
} as const;

export function refuse(code: keyof typeof failures): never {
  const [kind, message] = failures[code];
  throw new ClientError(kind, message, code);
}

const rejection = z.strictObject({
  code: z.enum([
    "INVALID_INPUT",
    "INVALID_ACCEPTANCE",
    "STALE_BINDING",
    "NOT_FOUND",
    "STALE_WORK",
    "ROUTE_CONFLICT",
    "ROUTE_OCCUPIED",
    "REQUEST_CONFLICT",
  ]),
});

export function checkedSnapshot(value: unknown, input: ExecutionCommand): Snapshot {
  if (value === null) refuse("FORBIDDEN");
  const failure = rejection.safeParse(value);
  if (failure.success) refuse(failure.data.code);
  const parsed = snapshot.safeParse(value);
  if (!parsed.success || parsed.data.workId !== input.workId)
    throw new Error("Invalid execution projection");
  const state = parsed.data;
  const r = state.route;
  if (state.revision !== input.expectedRevision) refuse("STALE_WORK");
  if (input.kind === "receipt" && input.attemptId && input.attemptId !== state.attemptId)
    refuse("RECEIPT_CONFLICT");
  if (input.kind === "read" || input.kind === "receipt") return state;
  if (
    (state.workState !== "open" && state.workState !== "returned") ||
    (r && r.workRevision !== state.revision)
  )
    refuse("STALE_WORK");
  if (!r) refuse("ROUTE_CONFLICT");
  if (input.kind === "reserve") {
    if (r.path !== input.path || (!state.replayed && r.state !== "active"))
      refuse("ROUTE_OCCUPIED");
    return state;
  }
  if (r.routeId !== input.routeId || r.generation !== input.generation || r.fence !== input.fence)
    refuse("ROUTE_CONFLICT");
  if (input.kind === "unknown" && (r.state !== "unknown" || state.attemptId !== input.attemptId))
    refuse("ROUTE_CONFLICT");
  if (input.kind === "dispatch" && (r.state !== "active" || state.attemptId !== input.attemptId))
    refuse("ROUTE_CONFLICT");
  if (input.kind === "child") {
    if (r.state !== "active" || input.parentAttemptId !== state.attemptId) refuse("ROUTE_CONFLICT");
  }
  if (input.kind === "switch") {
    if (r.path === input.path) refuse("ROUTE_CONFLICT");
    // Three request IDs can never attest to shutdown, revocation and archived differences.
    refuse("UNVERIFIED_SWITCH");
  }
  return state;
}
