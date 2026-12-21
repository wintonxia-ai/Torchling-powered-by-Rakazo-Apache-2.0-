import { ClientError } from "@rakazo/core";
import { companyWorkspaceOrg } from "@rakazo/db";
import { z } from "zod";

export function isolatedOrg() {
  if (process.env.NODE_ENV === "test" && process.env.TORCHLING_ISOLATED_DRAFTS === "1")
    return companyWorkspaceOrg()?.trim();
}

export const uuid = z.uuid().refine((v) => v === v.toLowerCase());
export const version = z.int().positive();
export const action = z.enum(["search", "read", "send_model", "send_group"]);
const actions = z
  .array(action)
  .min(1)
  .max(4)
  .refine((v) => v.length === new Set(v).size);
const base = z.strictObject({ requestId: uuid, bindingVersion: version });
export const grant = base.extend({
  selectionId: uuid,
  expectedVersion: z.int().nonnegative(),
  actions,
  expiresAt: z.iso.datetime().regex(/T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/),
});
export const revoke = base.extend({ grantId: uuid, expectedVersion: version });
export const listed = z.array(
  z.strictObject({
    grantId: uuid,
    version,
    actions,
    expiresAt: z.iso.datetime({ offset: true }).transform((v) => new Date(v).toISOString()),
  }),
);
export const changed = z.strictObject({
  grantId: uuid,
  version,
  result: z.enum(["granted", "revoked"]),
  replayed: z.boolean(),
});

const errors = {
  INVALID_INPUT: [400, "BAD_REQUEST", "目录授权参数无效"],
  UNAUTHENTICATED: [401, "UNAUTHORIZED", "请先登录"],
  FORBIDDEN: [403, "FORBIDDEN", "当前绑定不可用或无权管理"],
  UNVERIFIED_HOST: [403, "FORBIDDEN", "无法核实宿主目录授权"],
  NOT_FOUND: [404, "NOT_FOUND", "目录授权不存在"],
  VERSION_CONFLICT: [409, "CONFLICT", "目录授权已变化，请刷新"],
  REQUEST_CONFLICT: [409, "CONFLICT", "请求号与原操作不符"],
  ALREADY_GRANTED: [409, "CONFLICT", "请先撤回现有目录授权"],
  BUSY: [409, "CONFLICT", "目录授权正在变更，请刷新"],
  TOO_LARGE: [413, "BAD_REQUEST", "请求内容过大"],
} as const;
export const refusal = z.strictObject({
  code: z.custom<keyof typeof errors>((v) => typeof v === "string" && Object.hasOwn(errors, v)),
});
export class DirectoryError extends ClientError {
  readonly status;
  constructor(code: keyof typeof errors) {
    const [status, kind, message] = errors[code];
    super(kind, message, code);
    this.status = status;
  }
}
export function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) throw new DirectoryError("INVALID_INPUT");
  return result.data;
}
