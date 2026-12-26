import { createHmac, timingSafeEqual } from "node:crypto";
import type { CollabMode } from "@rakazo/contracts/doc-engine";
import { inspectContent } from "../../../doc-engine/content-inspector.js";
import type { OfficeJwtSecrets } from "./jwt.js";
import { signOfficeJwt } from "./jwt.js";

export const OFFICE_SHEET_LIMIT = 20_971_520;
export const OFFICE_KEY_RE = /^[A-Za-z0-9_-]{32,128}$/;
const OOXML = new Set(["docx", "xlsx", "pptx"]);
const LEGACY = /\.(?:doc|xls|ppt|wps|et|dps|docm|xlsm|pptm)$/i;

export type OfficeEditorConfigInput = {
  documentKey: string;
  participantId: string;
  participantName?: string;
  downloadId: string;
  fileName: string;
  mode: CollabMode;
  canDownload: boolean;
};

const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeParticipantName(name?: string) {
  if (typeof name !== "string") return "协作者";
  const cleaned = name
    .replace(/[\p{Cc}<>]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  if (!cleaned || EMAIL_LIKE.test(cleaned)) return "协作者";
  return cleaned;
}

export type OfficeEditorRuntime = {
  secrets: OfficeJwtSecrets;
  keySecret: Uint8Array;
  downloadBaseUrl: string;
  callbackUrl: string;
  now?: () => number;
};

function extOf(name: string) {
  return name.slice(name.lastIndexOf(".") + 1).toLowerCase();
}

function hmac(secret: Uint8Array, value: string) {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

export function deriveDocumentKey(
  secret: Uint8Array,
  input: { org: string; docId: string; revisionId: string; roomId: string },
) {
  const key = hmac(secret, `${input.org}\n${input.docId}\n${input.revisionId}\n${input.roomId}`);
  if (!OFFICE_KEY_RE.test(key) || key.length > 128) throw new Error("OFFICE_KEY");
  return key;
}

export function deriveParticipantId(
  secret: Uint8Array,
  input: { ticketId: string; userId: string; sessionId: string },
) {
  return hmac(secret, `${input.ticketId}\n${input.userId}\n${input.sessionId}`).slice(0, 48);
}

export function officeCollabEligible(input: {
  fileName: string;
  mime: string;
  bytes: Buffer;
  verified: boolean;
  sizeBytes?: number;
}) {
  if (!input.verified) return false;
  if (LEGACY.test(input.fileName)) return false;
  const ext = extOf(input.fileName);
  if (!OOXML.has(ext)) return false;
  const size = input.sizeBytes ?? input.bytes.length;
  if (ext === "xlsx" && size > OFFICE_SHEET_LIMIT) return false;
  try {
    const inspected = inspectContent(input.fileName, input.bytes);
    return inspected.mime === input.mime;
  } catch {
    return false;
  }
}

export function officePermissions(mode: CollabMode, canDownload: boolean) {
  const edit = mode === "edit";
  const comment = mode === "edit" || mode === "comment";
  return {
    edit,
    comment,
    review: edit,
    download: canDownload,
    print: canDownload,
    copy: canDownload,
    fillForms: edit,
    modifyFilter: edit,
    modifyContentControl: edit,
    chat: false,
  };
}

export function officeFileType(fileName: string) {
  const ext = extOf(fileName);
  if (!OOXML.has(ext)) throw new Error("OFFICE_TYPE");
  return ext;
}

export async function buildOfficeEditorConfig(
  runtime: OfficeEditorRuntime,
  input: OfficeEditorConfigInput,
) {
  if (!OFFICE_KEY_RE.test(input.documentKey)) throw new Error("OFFICE_KEY");
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(input.participantId)) throw new Error("OFFICE_PARTICIPANT");
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(input.downloadId)) throw new Error("OFFICE_DOWNLOAD");
  const fileType = officeFileType(input.fileName);
  const download = new URL(
    `DownloadFile/${encodeURIComponent(input.downloadId)}`,
    runtime.downloadBaseUrl.endsWith("/") ? runtime.downloadBaseUrl : `${runtime.downloadBaseUrl}/`,
  );
  const config = {
    documentType: fileType === "xlsx" ? "cell" : fileType === "pptx" ? "slide" : "word",
    document: {
      fileType,
      key: input.documentKey,
      title: input.fileName,
      url: download.href,
      permissions: officePermissions(input.mode, input.canDownload),
    },
    editorConfig: {
      lang: "zh",
      mode: input.mode === "edit" ? "edit" : "view",
      callbackUrl: runtime.callbackUrl,
      coEditing: { mode: "fast", change: false },
      user: { id: input.participantId, name: sanitizeParticipantName(input.participantName) },
      customization: {
        anonymous: { request: false },
        comments: input.mode !== "readonly",
        compactHeader: true,
        feedback: false,
        help: false,
      },
    },
  };
  const token = await signOfficeJwt(
    "browser",
    config as unknown as Record<string, unknown>,
    runtime.secrets,
    runtime.now?.(),
  );
  return Object.freeze({ ...config, token });
}

export function sameOpaque(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
