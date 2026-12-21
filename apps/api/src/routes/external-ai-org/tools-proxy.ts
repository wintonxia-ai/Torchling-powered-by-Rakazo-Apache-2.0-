import { createHash } from "node:crypto";
import type { Signer } from "@rakazo/adapters/external-ai-org";
import { allowedUrl, pinned, toolHeaders } from "@rakazo/adapters/external-ai-org";

export {
  allowedUrl,
  publicAddress,
  type Signer,
  toolHeaders,
} from "@rakazo/adapters/external-ai-org";

import type { ExternalMessage } from "@rakazo/contracts/external-ai-org";
import {
  digestSchema,
  ExternalError,
  etag,
  externalId,
  filterConfidential,
  toolRegistration,
} from "@rakazo/contracts/external-ai-org";

import type { Access } from "@rakazo/db/external-ai-org";
import { z } from "zod";

const deny = () => new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
export const toolSchemas = {
  read_project: {
    inputSchema: z.strictObject({ projectId: externalId }),
    outputSchema: z.strictObject({
      projectId: externalId,
      name: z.string().max(200),
      resourceVersion: etag,
      summary: z.string().max(8000).optional(),
      unlockedValuationRange: z.string().max(120).optional(),
    }),
  },
  verify_site_evidence: {
    inputSchema: z.strictObject({
      projectId: externalId,
      leadId: externalId,
      imageSha256: digestSchema,
      claimedLat: z.number().min(-90).max(90),
      claimedLng: z.number().min(-180).max(180),
      attachmentId: externalId,
    }),
    outputSchema: z.strictObject({
      gpsValid: z.boolean(),
      distanceMeters: z.number().nonnegative(),
      exifTimestamp: z.iso.datetime({ offset: true }).nullable(),
      dupHit90d: z.boolean(),
      matchedRecordId: externalId.nullable(),
      confidence: z.number().min(0).max(1),
      flags: z.array(z.string().max(120)).max(64),
    }),
  },
};
export async function readTool(
  a: Access,
  read: NonNullable<ExternalMessage["read"]>,
  signer: Signer,
  trace: string,
  signal: AbortSignal,
) {
  const { claims, client } = a;
  const cfg = toolRegistration.safeParse(client.tools.find((t) => t.toolId === read.toolId));
  if (
    !cfg.success ||
    claims.role === "platform_super_admin" ||
    claims.role === "station_ops_admin" ||
    !cfg.data.allowedRoles.includes(claims.role)
  )
    throw deny();
  const tool = cfg.data,
    schema = toolSchemas[tool.toolId];
  const input = schema.inputSchema.safeParse(read.input);
  if (
    !input.success ||
    !claims.allowed_objects.projectIds?.includes(input.data.projectId) ||
    ("leadId" in input.data &&
      (typeof input.data.leadId !== "string" ||
        !claims.allowed_objects.leadIds?.includes(input.data.leadId)))
  )
    throw deny();
  const url = allowedUrl(tool.endpointUrl, client.allowedToolHosts);
  if (url.search) throw deny();
  if (tool.method === "GET")
    for (const [key, v] of Object.entries(input.data)) url.searchParams.set(key, String(v));
  const bytes = await pinned(
    url,
    AbortSignal.any([signal, AbortSignal.timeout(tool.timeoutMs)]),
    256 * 1024,
    toolHeaders(claims, signer, trace),
    tool.method === "POST" ? JSON.stringify(input.data) : undefined,
  );
  const parsed = schema.outputSchema.safeParse(
    filterConfidential(JSON.parse(bytes.toString("utf8")), claims.role),
  );
  if (!parsed.success) throw new ExternalError(502, "SCHEMA_VALIDATION_FAILED");
  if ("projectId" in parsed.data && parsed.data.projectId !== input.data.projectId) throw deny();
  return parsed.data;
}
export function checkMedia(msg: ExternalMessage, hosts: string[], now = Date.now()) {
  for (const item of msg.attachments ?? [])
    if (item.kind === "image_ref") {
      allowedUrl(item.signedUrl, hosts);
      const ttl = Date.parse(item.expiresAt) - now;
      if (!(ttl > 0 && ttl <= 900000)) throw new ExternalError(400, "INVALID_ATTACHMENT");
    }
}
export async function loadImages(msg: ExternalMessage, hosts: string[], signal: AbortSignal) {
  const images: string[] = [];
  for (const item of msg.attachments ?? [])
    if (item.kind === "image_ref") {
      checkMedia(msg, hosts);
      const bytes = await pinned(
        allowedUrl(item.signedUrl, hosts),
        AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        item.bytes,
        {},
      );
      if (
        bytes.length !== item.bytes ||
        createHash("sha256").update(bytes).digest("hex") !== item.sha256.toLowerCase()
      )
        throw new ExternalError(400, "INVALID_ATTACHMENT");
      images.push("data:" + item.mime + ";base64," + bytes.toString("base64"));
    }
  return images;
}
