import { createHash } from "node:crypto";
import { ClientError } from "@rakazo/core";
import type { ContentKeyRing, PoolClient } from "@rakazo/db";
import { z } from "zod";

const errors = {
  400: ["BAD_REQUEST", "INVALID_INPUT", "请求内容无效"],
  401: ["UNAUTHORIZED", "UNAUTHENTICATED", "需要登录"],
  403: ["FORBIDDEN", "FORBIDDEN", "当前账号无权执行此操作"],
  404: ["NOT_FOUND", "NOT_FOUND", "工作单或来源不存在"],
  409: ["CONFLICT", "CONFLICT", "内容或权限已变更，请刷新后重试"],
} as const;

export type ReviewBlock = "failed" | "conflict";

const blocked = {
  stale: ["STALE_REVISION", "工作单版本已更新，请刷新后确认当前批次。"],
  evidence: ["EVIDENCE_REQUIRED", "请补充当前验收版本的交付证据。"],
  intent: ["REVIEW_REQUIRED", "目标、规范或验收条件有变，请重新审查工作单。"],
  reused: ["REQUEST_ID_REUSED", "该请求编号已用于其他内容，请重新提交。"],
  failed: ["EXECUTION_FAILED", "执行失败未恢复，不能批准或驳回。"],
  conflict: ["DELIVERY_CONFLICT", "交付冲突未清除，不能批准或驳回。"],
} as const;

export class WorkError extends ClientError {
  constructor(
    readonly status: keyof typeof errors,
    origin = false,
    block?: keyof typeof blocked,
  ) {
    const [kind, code, message] = errors[status];
    const [reason, hint] = block ? blocked[block] : [code, message];
    super(kind, origin ? "请求来源无效" : hint, origin ? "INVALID_ORIGIN" : reason);
  }
}

export function check(condition: unknown, status: keyof typeof errors = 409): asserts condition {
  if (!condition) throw new WorkError(status);
}

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  check(result.success, 400);
  return result.data;
}

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !v.includes("\0") && !/\p{Surrogate}/u.test(v));
const id = text(160);
const revision = z.int32().positive();
export const uuid = z.uuid().refine((v) => v === v.toLowerCase());
const sha = z.string().regex(/^[a-f0-9]{64}$/);

export const source = z.strictObject({ threadId: id, messageId: id });
export const pagination = z.strictObject({
  q: z
    .string()
    .trim()
    .max(160)
    .refine((v) => !/[\0\p{Surrogate}]/u.test(v))
    .optional(),
  state: z.enum(["open", "pending_review", "returned", "approved"]).optional(),
  limit: z
    .string()
    .regex(/^[1-9]\d{0,2}$/)
    .transform(Number)
    .pipe(z.number().max(100))
    .default(50),
  collaboration: z.enum(["created", "review", "joint"]).optional(),
  updated: z.enum(["asc", "desc"]).optional(),
  offset: z
    .string()
    .regex(/^(0|[1-9]\d{0,9})$/)
    .transform(Number)
    .pipe(z.int32().nonnegative())
    .default(0),
});
export const draft = z.strictObject({
  spaceId: id,
  source: source.nullable(),
  title: text(200),
  objective: text(4000),
  scope: text(4000),
  deliverable: text(4000),
  criteria: text(4000),
  leadBotId: id,
  reviewerId: id,
});
export const preview = draft.extend({ confirmId: uuid, previewRevision: revision.nullable() });
export const create = z.strictObject({
  confirmId: uuid,
  previewRevision: revision,
  previewDigest: sha,
  draft,
  reassignmentDigest: sha.nullable(),
});
const change = { requestId: uuid, expectedRevision: revision };
export const submit = z.strictObject({
  ...change,
  previousDeliveryId: uuid.nullable(),
  criteriaVersion: revision,
  summary: text(4000),
  version: text(160),
  evidence: text(8000),
});
export const setReviewer = z.strictObject({ ...change, reviewerId: id });
export const review = z
  .strictObject({
    ...change,
    deliveryId: uuid,
    criteriaVersion: revision,
    decision: z.enum(["approve", "return"]),
    reason: text(1000).nullable(),
  })
  .refine((v) => v.decision === "approve" || v.reason !== null);

export type Draft = z.infer<typeof draft>;
export type Source = z.infer<typeof source>;
export type Change =
  | { kind: "submit"; data: z.infer<typeof submit> }
  | { kind: "setReviewer"; data: z.infer<typeof setReviewer> }
  | { kind: "review"; data: z.infer<typeof review> };
export type Ref = { id: string; name: string };
export type State = "open" | "pending_review" | "returned" | "approved";
export type Action = "create" | "submit" | "setReviewer" | "approve" | "return";
export type Result = {
  workId: string;
  revision: number;
  state: State;
  action: Action;
  deliveryId: string | null;
  replayed: boolean;
};
export type Tx = Pick<PoolClient, "query">;
export type Identity = { org: string; spaceId: string; userId: string };
export type Context = Identity & {
  tx: Tx;
  me: Ref;
  space: Ref;
  ring: ContentKeyRing | undefined;
  sessionId?: string | null;
  // A deferred operation can reauthorize the same caller after its first transaction commits.
  transactAgain?: <T>(op: (fresh: Context) => Promise<T>) => Promise<T>;
};
export type ConfirmedOrder = Order & {
  confirm_id: string;
  preview_revision: number;
  preview_digest: string;
};
export type Order = {
  id: string;
  creator_id: string;
  creator_name: string;
  reviewer_id: string;
  reviewer_name: string;
  title: string;
  objective: string;
  scope: string;
  deliverable: string;
  criteria: string;
  lead_bot_id: string;
  lead_bot_name: string;
  thread_id: string | null;
  message_id: string | null;
  state: State;
  revision: number;
  criteria_version: number;
  current_delivery_id: string | null;
  created_at: Date;
  updated_at: Date;
};

export function hash(...values: unknown[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

export function reviewerOf(work: Pick<Order, "reviewer_id" | "reviewer_name">) {
  return { id: work.reviewer_id, name: work.reviewer_name };
}

export function permissions(
  work: Order,
  userId: string,
  reviewerActive: boolean,
  block: ReviewBlock | null = null,
) {
  const owner = work.creator_id === userId;
  return {
    canSubmit: owner && reviewerActive && (work.state === "open" || work.state === "returned"),
    canSetReviewer: owner && ["open", "pending_review", "returned"].includes(work.state),
    canReview:
      block === null &&
      reviewerActive &&
      userId === work.reviewer_id &&
      work.state === "pending_review" &&
      !!work.current_delivery_id,
  };
}
