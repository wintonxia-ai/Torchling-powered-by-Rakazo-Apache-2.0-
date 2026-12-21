import { ClientError } from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import { z } from "zod";
import type { Session } from "../torchling-customer/http.js";

const uuid = z.uuid().transform((v) => v.toLowerCase());
const version = z.int().positive().max(2147483646);
const nodeId = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => v.trim() === v && !/[\0\p{Surrogate}]/u.test(v));
const composition = z.enum(["human", "mixed", "ai"]);
const memberKind = z.enum(["human", "bot"]);
const memberId = z.string().min(1).max(200);

export const nodeAddSchema = z
  .strictObject({
    parentId: nodeId,
    requestId: uuid,
    name: z.string().trim().min(1).max(80).optional(),
    composition: composition.optional(),
    memberKind: memberKind.optional(),
    memberId: memberId.optional(),
    role: z.string().trim().max(120).optional(),
  })
  .superRefine((value, ctx) => {
    const movingMember = value.memberKind !== undefined || value.memberId !== undefined;
    if (movingMember) {
      if (!value.memberKind || !value.memberId) {
        ctx.addIssue({
          code: "custom",
          message: "Provide memberKind and memberId together",
          path: ["memberId"],
        });
      }
      if (value.name !== undefined || value.composition !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: "A member placement carries no department fields",
          path: ["name"],
        });
      }
      return;
    }
    if (!value.name || !value.composition) {
      ctx.addIssue({
        code: "custom",
        message: "Provide name and composition for a department",
        path: ["name"],
      });
    }
  });

export const nodeAdjustSchema = z.strictObject({
  requestId: uuid,
  nodeId,
  name: z.string().trim().min(1).max(80),
  parentId: nodeId,
  composition: composition.optional(),
  expectedRevision: version,
});

export const nodeDeleteSchema = z.strictObject({
  requestId: uuid,
  nodeId,
  expectedRevision: version,
});

export type NodeAddInput = z.infer<typeof nodeAddSchema>;
export type NodeAdjustInput = z.infer<typeof nodeAdjustSchema>;
export type NodeDeleteInput = z.infer<typeof nodeDeleteSchema>;

const failure = z.strictObject({
  code: z.enum(["FORBIDDEN", "CONFLICT", "INVALID_REQUEST", "NODE_NOT_EMPTY"]),
  error: z.string().optional(),
});
export const nodeChangeSchema = z.strictObject({
  nodeId: z.string().min(1),
  revision: version,
  replayed: z.boolean(),
});
export type NodeChange = z.infer<typeof nodeChangeSchema>;
type Projection = { value: unknown }[];

function fail(code: z.infer<typeof failure>["code"], error?: string): never {
  if (code === "FORBIDDEN") throw new ClientError("FORBIDDEN", error ?? "无权访问", "FORBIDDEN");
  if (code === "INVALID_REQUEST")
    throw new ClientError("BAD_REQUEST", error ?? "请求内容无效", "INVALID_REQUEST");
  if (code === "NODE_NOT_EMPTY")
    throw new ClientError(
      "CONFLICT",
      error ?? "部门下仍有成员或子部门，请先迁移后再删除",
      "NODE_NOT_EMPTY",
    );
  throw new ClientError("CONFLICT", error ?? "状态已变化，请刷新后重试", "CONFLICT");
}

function validateChange(value: unknown, expected?: { nodeId: string } | { prefix: string }) {
  const rejected = failure.safeParse(value);
  if (rejected.success) fail(rejected.data.code, rejected.data.error);
  const parsed = nodeChangeSchema.safeParse(value);
  if (!parsed.success) throw new Error("Unexpected organization write result");
  if (expected && "nodeId" in expected && parsed.data.nodeId !== expected.nodeId)
    throw new Error("Organization write returned another node");
  if (expected && "prefix" in expected && !parsed.data.nodeId.startsWith(expected.prefix))
    throw new Error("Organization write returned another node");
  return parsed.data;
}

export async function runNodeAdd(
  tx: Prisma.TransactionClient,
  org: string,
  session: Session,
  input: NodeAddInput,
): Promise<NodeChange> {
  if (input.memberKind === "bot") {
    if (input.role) fail("INVALID_REQUEST", "公共岗位请走任命审批");
    const [permission] = await tx.$queryRaw<{ allowed: boolean }[]>`
      SELECT (torchling_governance.org_studio(${org},${session.sessionId},
       jsonb_build_object('action','placement','bot',${input.memberId}::text))->>'allowed')::boolean AS allowed`;
    if (!permission?.allowed) fail("FORBIDDEN");
  }
  const [row] = await tx.$queryRaw<Projection>`
    SELECT torchling_governance.org_node_add(${org},${session.sessionId},${input.requestId}::uuid,
      ${input.parentId},${input.name || null}::text,${input.composition ?? null}::text,
      ${input.memberKind ?? null}::text,${input.memberId ?? null}::text,
      ${input.role ?? null}::text) AS value`;
  const expected =
    input.memberKind && input.memberId
      ? { nodeId: `${input.memberKind}/${input.memberId}` }
      : { prefix: "dept/" };
  return validateChange(row?.value, expected);
}

export async function runNodeAdjust(
  tx: Prisma.TransactionClient,
  org: string,
  session: Session,
  input: NodeAdjustInput,
): Promise<NodeChange> {
  const [row] = await tx.$queryRaw<Projection>`
    SELECT torchling_governance.org_node_adjust(${org},${session.sessionId},${input.requestId}::uuid,
      ${input.nodeId},${input.name},${input.parentId},${input.composition ?? null}::text,
      ${input.expectedRevision}::integer) AS value`;
  return validateChange(row?.value, { nodeId: input.nodeId });
}

export async function runNodeDelete(
  tx: Prisma.TransactionClient,
  org: string,
  session: Session,
  input: NodeDeleteInput,
): Promise<NodeChange> {
  const [row] = await tx.$queryRaw<Projection>`
    SELECT torchling_governance.org_node_delete(${org},${session.sessionId},${input.requestId}::uuid,
      ${input.nodeId},${input.expectedRevision}::integer) AS value`;
  return validateChange(row?.value, { nodeId: input.nodeId });
}
