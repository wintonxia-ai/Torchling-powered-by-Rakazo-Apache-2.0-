import { z } from "zod";
import type { OfflineNotice } from "./offline.js";
import { noticeText } from "./offline.js";

export const externalId = z.string().regex(/^[a-zA-Z0-9_.:@-]{1,160}$/);
export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/i);
export const externalRoles = z.enum([
  "public_user",
  "parttime_bd",
  "enterprise_readonly",
  "enterprise_member",
  "enterprise_admin",
  "station_ops_admin",
  "platform_super_admin",
]);
export type ExternalRole = z.infer<typeof externalRoles>;
export const jwtHeader = z.strictObject({
  alg: z.enum(["EdDSA", "Ed25519"]),
  typ: z.literal("JWT"),
  kid: externalId,
});
const ids = z.array(externalId).max(512).optional();
export const allowedObjects = z.strictObject({
  projectIds: ids,
  stationIds: ids,
  schemeIds: ids,
  leadIds: ids,
  workOrderIds: ids,
  resourceIds: ids,
});
export const jwtClaims = z
  .strictObject({
    iss: externalId,
    aud: z.literal("torchling:external-ai-org:v1"),
    sub: externalId,
    tenant: externalId,
    acl_epoch: z.int().positive(),
    role: externalRoles,
    scope: z.array(externalId).max(64),
    allowed_objects: allowedObjects,
    iat: z.int().nonnegative(),
    exp: z.int().positive(),
    jti: z.uuidv4(),
  })
  .refine(
    (v) =>
      v.exp > v.iat &&
      v.exp - v.iat <= 60 &&
      (v.role !== "parttime_bd" || v.tenant === "nx_pool_parttime"),
  );
export type ExternalClaims = z.infer<typeof jwtClaims>;
export const externalScope = z.strictObject({
  orgId: externalId,
  clientId: externalId,
  extTenantId: externalId,
  extUserId: externalId,
});
export type ExternalScope = z.infer<typeof externalScope>;
export const revokeRequest = z.strictObject({
  eventId: z.uuid(),
  extTenantId: externalId,
  extUserId: externalId,
  minAclEpoch: z.int().positive(),
  reason: z.string().min(1).max(200),
  terminateActiveStreams: z.boolean(),
});
export const etag = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[^"'\p{Cc}]+$/u);
const pointer = z.string().max(64);
export const pageContextBytes = (v: unknown) =>
  new TextEncoder().encode(JSON.stringify(v)).byteLength;
export const pageContext = z
  .strictObject({
    route: z
      .string()
      .min(1)
      .max(160)
      .regex(/^\/[a-zA-Z0-9/_:-]{0,159}$/),
    surface: z.enum(["web_enterprise", "web_admin", "mini_pro", "mini_charging"]).optional(),
    contextEpoch: z.int().nonnegative().optional(),
    projectId: pointer.optional(),
    stationId: pointer.optional(),
    schemeId: pointer.optional(),
    leadId: pointer.optional(),
    tab: pointer.optional(),
    selectedIds: z.array(pointer).max(32).optional(),
    resourceVersion: etag.optional(),
    locale: z.enum(["zh-CN", "en-US"]).optional(),
  })
  .refine((v) => pageContextBytes(v) <= 8192, "PAGE_CONTEXT_TOO_LARGE");
export type PageContext = z.infer<typeof pageContext>;
export const pageContextJsonSchema = z.toJSONSchema(pageContext);
export const attachments = z
  .array(
    z.discriminatedUnion("kind", [
      z.strictObject({
        kind: z.literal("image_ref"),
        attachmentId: externalId,
        signedUrl: z.url({ protocol: /^https$/ }).max(4096),
        expiresAt: z.iso.datetime({ offset: true }),
        mime: z.enum(["image/jpeg", "image/png", "image/webp"]),
        sha256: digestSchema,
        bytes: z
          .int()
          .min(1)
          .max(10 * 1024 * 1024),
      }),
      z.strictObject({
        kind: z.literal("document_chunks"),
        attachmentId: externalId,
        fileName: z.string().min(1).max(256),
        mime: z.enum([
          "application/pdf",
          "text/plain",
          "text/csv",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ]),
        totalPages: z.int().positive(),
        chunks: z
          .array(
            z.strictObject({
              page: z.int().positive(),
              index: z.int().nonnegative(),
              text: z.string().min(1).max(4000),
            }),
          )
          .min(1)
          .max(24),
      }),
    ]),
  )
  .max(6)
  .refine((list) => {
    const chunks = list.flatMap((a) => (a.kind === "document_chunks" ? a.chunks : []));
    return (
      chunks.length <= 24 &&
      chunks.reduce((s, c) => s + c.text.length, 0) <= 64000 &&
      list.every(
        (a) => a.kind !== "document_chunks" || a.chunks.every((c) => c.page <= a.totalPages),
      )
    );
  });
export const readToolId = z.enum(["read_project", "verify_site_evidence"]);
export const toolRegistration = z.strictObject({
  toolId: readToolId,
  method: z.enum(["GET", "POST"]),
  endpointUrl: z.url({ protocol: /^https$/ }),
  timeoutMs: z.int().positive().max(15000).default(8000),
  allowedRoles: z.array(externalRoles.exclude(["platform_super_admin"])).min(1),
});
export type ReadTool = z.infer<typeof toolRegistration>;
export const taskPolicy = z.strictObject({
  strictTaskMode: z.literal(true),
  allowedTools: z.array(readToolId).max(2),
  boundSkillIds: z
    .array(externalId)
    .min(1)
    .max(2)
    .refine(
      (ids) =>
        new Set(ids).size === ids.length && ids.every((id) => !/^(platform|builtin):/i.test(id)),
    ),
  explorationCap: z.int().min(0).max(2).default(1),
  cautionFloor: z.int().min(4).max(5).default(5),
  verificationFloor: z.int().min(4).max(5).default(5),
  outOfScopeReply: z.string().trim().min(1).max(500),
});
export type TaskPolicy = z.infer<typeof taskPolicy>;
export const createExternalSession = z.strictObject({
  businessRef: externalId,
  pageContext: pageContext.optional(),
});
export const externalMessage = z.strictObject({
  text: z.string().min(1).max(16000),
  pageContext: pageContext.optional(),
  attachments: attachments.optional(),
  read: z.strictObject({ toolId: readToolId, input: z.record(z.string(), z.unknown()) }).optional(),
});
export type ExternalMessage = z.infer<typeof externalMessage>;
export const confirmExternal = z.strictObject({
  expectedVersion: z.int().positive(),
  confirmId: z.uuid(),
  option: z.string().min(1).max(256),
});
export const externalNode = z.strictObject({
  nodeId: externalId,
  nodeName: z.string().trim().min(1).max(120),
  botId: externalId,
  botName: z.string().trim().min(1).max(120),
});
export type ExternalNode = z.infer<typeof externalNode>;
export const externalCard = z.strictObject({
  cardId: z.uuid(),
  title: z.string().max(180),
  items: z
    .array(z.strictObject({ label: z.string().max(120), value: z.string().max(1000) }))
    .max(32),
});
export const externalQuestion = z.strictObject({
  confirmId: z.uuid(),
  question: z.string().min(1).max(800),
  options: z.array(z.string().min(1).max(256)).min(1).max(12),
});
export const externalClient = z.strictObject({
  clientId: externalId,
  keyId: externalId,
  publicKey: z.string().max(1024),
  canaryPercent: z.int().min(0).max(100),
  dailyBudgetMicros: z.int().nonnegative(),
  monthlyBudgetMicros: z.int().nonnegative(),
  perUserRpm: z.int().positive().max(10000),
  concurrency: z.int().positive().max(1000),
  allowedMediaHosts: z.array(z.hostname()).max(32),
  allowedToolHosts: z.array(z.hostname()).max(32),
  tools: z.array(toolRegistration).max(2),
  callbackBase: z.url({ protocol: /^https$/ }).optional(),
  offlineNotice: z.union([noticeText, z.literal("")]).default(""),
  retentionDays: z.union([z.literal(30), z.literal(90)]).default(30),
});
export type ExternalClient = z.infer<typeof externalClient> & {
  version: number;
  status: "draft" | "published" | "offline";
  edition: number | null;
  quotaExhausted?: boolean;
  nodes: ExternalNode[];
};
export class ExternalError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 502 | 503,
    readonly code: string,
    readonly offlineNotice?: OfflineNotice,
  ) {
    super(code);
  }
}
export function allowedTarget(claims: ExternalClaims, id: string) {
  const o = claims.allowed_objects;
  return (
    claims.role === "station_ops_admin" ? [o.stationIds, o.workOrderIds] : Object.values(o)
  ).some((list) => list?.includes(id));
}
export function authorizePage(claims: ExternalClaims, p?: PageContext) {
  if (!p) return;
  if (
    claims.role === "station_ops_admin" &&
    (p.projectId || p.leadId || p.schemeId) &&
    !p.stationId
  )
    throw new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
  for (const [name, values] of [
    ["projectId", claims.allowed_objects.projectIds],
    ["stationId", claims.allowed_objects.stationIds],
    ["schemeId", claims.allowed_objects.schemeIds],
    ["leadId", claims.allowed_objects.leadIds],
  ] as const) {
    const value = p[name];
    if (value && !values?.includes(value)) throw new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
  }
  if (p.selectedIds?.some((id) => !allowedTarget(claims, id)))
    throw new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
}
