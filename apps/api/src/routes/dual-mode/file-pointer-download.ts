import { FILE_POINTER_BYTE_LIMITS } from "@rakazo/contracts/dual-mode";
import type { Hono } from "hono";
import type {
  FilePointerTokenClaims,
  FilePointerTokenVerifier,
} from "../../../../../packages/adapters/src/dual-mode/index.js";
import {
  DualModeFilePointerError,
  redactFilePointerPath,
  verifyBytesSha256,
  verifyFilePointerToken,
} from "../../../../../packages/adapters/src/dual-mode/index.js";

export interface DualModeFilePointerContent {
  readonly bytes: Uint8Array;
  readonly fileName?: string;
}

export interface DualModeFilePointerDownloadDeps {
  readonly verifier: FilePointerTokenVerifier;
  readonly resolveAclEpoch: (identity: {
    readonly orgId?: string;
    readonly spaceId: string;
    readonly userId: string;
  }) => Promise<number>;
  readonly readContent: (
    claims: FilePointerTokenClaims,
  ) => Promise<DualModeFilePointerContent | null>;
  readonly nowMs?: () => number;
  readonly onAccess?: (redactedPath: string) => void;
}

const STREAM_CHUNK_BYTES = 64 * 1024;
const SAFE_ATTACHMENT_FILENAME_RE = /^[A-Za-z0-9._-]{1,128}$/;

function attachmentDisposition(fileName?: string): string {
  if (!fileName || !SAFE_ATTACHMENT_FILENAME_RE.test(fileName)) {
    return "attachment";
  }
  return `attachment; filename="${fileName}"`;
}

function bytesToStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      const end = Math.min(offset + STREAM_CHUNK_BYTES, bytes.byteLength);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
    },
  });
}

function setSecurityHeaders(headers: Headers): void {
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
}

/**
 * Mounts the cookie-less, signed, streaming Dual-Mode `file_pointer` download route:
 * `GET /file-pointers/:token` (mounted under `/api/v1/dual-mode`).
 */
export function mountFilePointerDownload(app: Hono, deps: DualModeFilePointerDownloadDeps): void {
  app.get("/file-pointers/:token", async (c) => {
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");

    const token = c.req.param("token");
    deps.onAccess?.(redactFilePointerPath(`/api/v1/dual-mode/file-pointers/${token}`));

    // RT-09: strictly reject Cookie header on stream endpoints to prevent CSRF/session confusion.
    if (c.req.raw.headers.has("cookie")) {
      return c.json({ ok: false, code: "COOKIE_FORBIDDEN_ON_STREAM" }, 400);
    }

    const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
    let claims: FilePointerTokenClaims;
    try {
      claims = verifyFilePointerToken(token, deps.verifier, nowMs);
    } catch (error) {
      if (error instanceof DualModeFilePointerError) {
        return c.json({ ok: false, code: error.code }, 403);
      }
      return c.json({ ok: false, code: "FILE_POINTER_TOKEN_INVALID" }, 403);
    }

    const identity = {
      ...(claims.orgId !== undefined ? { orgId: claims.orgId } : {}),
      spaceId: claims.spaceId,
      userId: claims.userId,
    };

    const currentAclEpoch = await deps.resolveAclEpoch(identity);
    if (!Number.isSafeInteger(currentAclEpoch) || currentAclEpoch > claims.aclEpoch) {
      return c.json({ ok: false, code: "ACL_REVOKED" }, 403);
    }

    const content = await deps.readContent(claims);
    if (!content) {
      return c.json({ ok: false, code: "FILE_POINTER_NOT_FOUND" }, 404);
    }

    const kindLimit = FILE_POINTER_BYTE_LIMITS[claims.refKind];
    if (content.bytes.byteLength > kindLimit || content.bytes.byteLength > claims.bytes) {
      return c.json({ ok: false, code: "FILE_POINTER_TOO_LARGE" }, 502);
    }
    if (
      content.bytes.byteLength !== claims.bytes ||
      !verifyBytesSha256(content.bytes, claims.sha256)
    ) {
      return c.json({ ok: false, code: "FILE_POINTER_DIGEST_MISMATCH" }, 502);
    }

    // Re-check ACL epoch after storage I/O before releasing any byte.
    const recheckedAclEpoch = await deps.resolveAclEpoch(identity);
    if (!Number.isSafeInteger(recheckedAclEpoch) || recheckedAclEpoch > claims.aclEpoch) {
      return c.json({ ok: false, code: "ACL_REVOKED" }, 403);
    }

    const headers = new Headers();
    setSecurityHeaders(headers);
    headers.set("Content-Type", claims.mime);
    headers.set("Content-Length", String(content.bytes.byteLength));
    headers.set("Content-Disposition", attachmentDisposition(content.fileName));

    return new Response(bytesToStream(content.bytes), {
      status: 200,
      headers,
    });
  });
}
