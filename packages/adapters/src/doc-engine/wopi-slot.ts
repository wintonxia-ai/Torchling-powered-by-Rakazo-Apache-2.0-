import { createHmac, timingSafeEqual } from "node:crypto";
import { wopiCallback, wopiCallbackRefusal, wopiProvider, wopiSlotStatus } from "@rakazo/contracts";
import { requireDoc } from "@rakazo/db/doc-engine";
import { fileMime } from "./content-inspector.js";

export {
  deriveDocumentKey,
  deriveParticipantId,
  OFFICE_SHEET_LIMIT,
  officeCollabEligible,
} from "../providers/office/onlyoffice/editor.js";

const officeExclusive = new Set<string>();
export function officeExclusiveKey(org: string, docId: string) {
  return `${org}:${docId}`;
}
export function setOfficeCollabExclusive(org: string, docId: string, exclusive: boolean) {
  const key = officeExclusiveKey(org, docId);
  if (exclusive) officeExclusive.add(key);
  else officeExclusive.delete(key);
}
export function officeCollabExclusive(org: string, docId: string) {
  return officeExclusive.has(officeExclusiveKey(org, docId));
}
export function assertOfficeLegacyWrite(org: string, docId: string) {
  requireDoc(!officeCollabExclusive(org, docId), "OFFICE_COLLAB_EXCLUSIVE", 409);
}
export function wopiEligible(name: string, mime: string) {
  return /\.(?:xlsx|docx|pptx)$/i.test(name) && fileMime(name) === mime;
}
export function wopiConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.DOCUMENT_WOPI_ENABLED !== "true") return null;
  const provider = wopiProvider.safeParse(env.DOCUMENT_WOPI_PROVIDER);
  const secret = env.DOCUMENT_WOPI_HMAC_SECRET;
  const origins = (env.DOCUMENT_WOPI_ALLOWLIST ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  requireDoc(
    secret &&
      Buffer.byteLength(secret) >= 32 &&
      provider.success &&
      origins.length &&
      origins.every((v) => URL.canParse(v) && new URL(v).origin === v && v.startsWith("https://")),
    "WOPI_DISABLED_OR_INVALID",
    503,
  );
  return { provider: provider.data, secret, origins };
}
export function wopiStatus(settings = wopiConfig()) {
  return settings
    ? {
        enabled: true,
        provider: settings.provider,
        origin: settings.origins[0],
        sandbox: "allow-scripts allow-forms",
      }
    : wopiSlotStatus.parse({
        enabled: false,
        provider: null,
        fallbackPath: "docx_light_preview_and_native_convert",
        acceptanceStatus: "dependency_unmet_optional_container_absent",
      });
}
export function verifyWopi(
  raw: Buffer,
  origin: string,
  signature: string,
  config = wopiConfig(),
  now = Date.now(),
) {
  requireDoc(config, "WOPI_DISABLED_OR_INVALID");
  requireDoc(
    config.origins.includes(origin) && /^[a-f0-9]{64}$/.test(signature),
    "WOPI_DISABLED_OR_INVALID",
  );
  const expected = createHmac("sha256", config.secret).update(`${origin}\n`).update(raw).digest();
  requireDoc(timingSafeEqual(expected, Buffer.from(signature, "hex")), "WOPI_DISABLED_OR_INVALID");
  const v = wopiCallback.parse(JSON.parse(raw.toString()));
  requireDoc(
    v.provider === config.provider && Math.abs(v.timestamp - now) <= 300000,
    "WOPI_DISABLED_OR_INVALID",
  );
  return v;
}
export function revokedCallback(
  v: ReturnType<typeof verifyWopi>,
  fileName: string,
  detectedMime: string,
) {
  requireDoc(wopiEligible(fileName, detectedMime));
  return wopiCallbackRefusal.parse({
    ok: false,
    code: "TICKET_REVOKED",
    provider: v.provider,
    docId: v.docId,
    fileName,
    detectedMime,
    wopiEligible: true,
    ticketId: v.ticketId,
    action: v.action,
    signatureVerified: true,
    revisionWritten: false,
    message: "文档编辑权限已撤销，拒绝外部 Office 回存。",
    blockEventRecorded: true,
  });
}
