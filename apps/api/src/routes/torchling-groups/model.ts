import { GROUP_MEMBER_MAX } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { ContentKeyRing, PoolClient } from "@rakazo/db";
import { z } from "zod";
import type { DiscussionJob } from "./discussion.js";

const errors = {
  400: ["BAD_REQUEST", "INVALID_INPUT", "请求内容无效"],
  401: ["UNAUTHORIZED", "UNAUTHENTICATED", "需要登录"],
  403: ["FORBIDDEN", "FORBIDDEN", "没有操作权限"],
  404: ["NOT_FOUND", "NOT_FOUND", "群或内容不可用"],
  409: ["CONFLICT", "CONFLICT", "状态已变化，请刷新后重试"],
} as const;

export class GroupError extends ClientError {
  constructor(
    readonly status: keyof typeof errors,
    origin = false,
  ) {
    const [kind, code, message] = errors[status];
    super(kind, origin ? "请求来源无效" : message, origin ? "INVALID_ORIGIN" : code);
  }
}

export function check(value: unknown, status: keyof typeof errors = 409): asserts value {
  if (!value) throw new GroupError(status);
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
export const uuid = z.uuid().refine((v) => v === v.toLowerCase());
const managed = (prefix: string) =>
  z.string().refine((v) => v.startsWith(prefix) && uuid.safeParse(v.slice(4)).success);
export const groupId = managed("tlg_");
export const messageId = managed("tlm_");
export const regenerateInput = z.strictObject({
  generation: z.string().regex(/^\d{1,12}\.\d{6}$/),
});
export const empty = z.strictObject({});
export const pauseInput = z.strictObject({ paused: z.boolean() });
export const inviteInput = z.strictObject({ kind: z.enum(["human", "bot"]), targetId: text(160) });
export const batchInput = z.strictObject({ invitees: z.array(inviteInput).min(1).max(64) });
export const createInput = z.strictObject({
  requestId: uuid,
  name: text(80),
  createSpaceId: text(200).optional(),
  invitees: z.array(inviteInput).max(64).optional(),
});
export const shareInput = z.strictObject({ botId: text(160) });
export const roleInput = z.strictObject({ role: z.enum(["admin", "member"]) });
export const cursorInput = z
  .strictObject({
    readSeq: z.int32().min(-1).optional(),
    pinned: z.boolean().optional(),
    muted: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0);
const seqCursor = z
  .string()
  .regex(/^(0|[1-9]\d{0,9})$/)
  .transform(Number)
  .pipe(z.int32());
export const pageInput = z.strictObject({
  q: text(120).optional(),
  beforeSeq: seqCursor.optional(),
  afterSeq: seqCursor.optional(),
  limit: z
    .string()
    .regex(/^[1-9]\d{0,2}$/)
    .transform(Number)
    .pipe(z.number().max(100))
    .default(50),
});
export const sendInput = z.strictObject({
  requestId: uuid,
  body: text(8000).refine((v) => !v.includes("/w/space/private?")),
  replyTo: messageId.optional(),
  mentions: z
    .array(z.strictObject({ participantId: uuid, intent: z.enum(["mention", "consult"]) }))
    .max(32)
    .refine((items) => new Set(items.map((x) => x.participantId)).size === items.length)
    .default([]),
});

export type Send = z.infer<typeof sendInput>;
export type Page = z.infer<typeof pageInput>;
export type Cursor = z.infer<typeof cursorInput>;
export type Invite = z.infer<typeof inviteInput>;
export type Create = z.infer<typeof createInput>;
export type Ref = { id: string; name: string };
export type Person = Ref & { member_key: string; space_name: string };
export type Role = "owner" | "admin" | "member";
export type BotKind = "private" | "public" | "project";
export type Group = {
  group_id: string;
  thread_id: string;
  name: string;
  next_seq: number;
  management_frozen: boolean;
  lifecycle_version?: string;
  dissolved_at?: Date | null;
  bots_paused?: boolean;
  pause_version?: string;
  space_manager?: boolean;
};
export function requireManagementOpen(group: Group) {
  check(group.management_frozen === false, 403);
}
export type Participant = {
  participant_id: string;
  subject_id: string;
  member_key: string | null;
  role: Role;
  kind: "human" | "bot";
};
export type Bot = Ref & {
  bot_kind: BotKind;
  own_private: boolean;
  share_id: string | null;
  can_invite: boolean;
  participant_id: string | null;
};
export type Identity = { org: string; spaceId: string; userId: string };
export type Tx = Pick<PoolClient, "query">;
export type Context = Identity & {
  createScope?: boolean;
  aiOrganization?: boolean;
  projectSpace?: boolean;
  tx: Tx;
  schedule?: (job: DiscussionJob) => void;
  ring: ContentKeyRing | undefined;
  me: Ref;
  space: Ref;
  key: string;
};
const AI_ORGANIZATION_MAX_SEATS = 16;
export const botMemberLimit = (ctx: Context) =>
  ctx.aiOrganization ? AI_ORGANIZATION_MAX_SEATS : GROUP_MEMBER_MAX;
export const botMentionLimit = (ctx: Context) =>
  ctx.aiOrganization ? AI_ORGANIZATION_MAX_SEATS : 3;
export const ref = ({ id, name }: Ref): Ref => ({ id, name });
export const manager = (role: Role | null) => role === "owner" || role === "admin";
export const ok = { ok: true } as const;
