import { createHash, generateKeyPairSync } from "node:crypto";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { FilePointerTokenClaims } from "../../../../../packages/adapters/src/dual-mode/index.js";
import { issueFilePointer } from "../../../../../packages/adapters/src/dual-mode/index.js";
import { mountDualModeRoutes } from "./mount.js";

const edKeys = generateKeyPairSync("ed25519");
const hmacSecret = "abcdef0123456789abcdef0123456789abcdef0123456789";

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

describe("GET /api/v1/dual-mode/file-pointers/:token (RT-08 / RT-09)", () => {
  it("streams verified file with security headers and forbids Cookie header (RT-09)", async () => {
    const fileBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x55]);
    const digest = sha256Hex(fileBytes);
    const nowMs = Date.parse("2026-12-26T00:00:00.000Z");

    const issued = issueFilePointer(
      {
        sourceKind: "artifact",
        resourceId: "art_png_1",
        spaceId: "spc_1",
        userId: "usr_1",
        aclEpoch: 3,
        refKind: "image_ref",
        sha256: digest,
        mime: "image/png",
        bytes: fileBytes.byteLength,
        ttlMs: 300_000,
        downloadOrigin: "https://media.example.com",
        nowMs,
      },
      { alg: "EdDSA", kid: "fp-ed-1", privateKey: edKeys.privateKey },
    );

    const readContent = vi.fn(async (_claims: FilePointerTokenClaims) => ({
      bytes: fileBytes,
      fileName: "diagram.png",
    }));
    const onAccess = vi.fn();

    const app = new Hono();
    mountDualModeRoutes(app, {
      filePointerDownload: {
        verifier: {
          alg: "EdDSA",
          publicKeyForKid: (kid) => (kid === "fp-ed-1" ? edKeys.publicKey : undefined),
        },
        resolveAclEpoch: async () => 3,
        readContent,
        nowMs: () => nowMs + 60_000,
        onAccess,
      },
    });

    // RT-09: Cookie header is strictly forbidden with 400 COOKIE_FORBIDDEN_ON_STREAM before reading storage.
    const cookieRes = await app.request(
      `https://media.example.com/api/v1/dual-mode/file-pointers/${issued.token}`,
      { headers: { Cookie: "better-auth.session_token=leaked" } },
    );
    expect(cookieRes.status).toBe(400);
    expect(await cookieRes.json()).toEqual({ ok: false, code: "COOKIE_FORBIDDEN_ON_STREAM" });
    expect(cookieRes.headers.get("cache-control")).toBe("no-store");
    expect(readContent).not.toHaveBeenCalled();

    // Valid cookie-less request streams verified bytes with no-store, nosniff, attachment headers.
    const okRes = await app.request(
      `https://media.example.com/api/v1/dual-mode/file-pointers/${issued.token}`,
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control")).toBe("no-store");
    expect(okRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(okRes.headers.get("content-disposition")).toBe('attachment; filename="diagram.png"');
    expect(okRes.headers.get("content-type")).toBe("image/png");
    expect(okRes.headers.get("content-length")).toBe(String(fileBytes.byteLength));
    const received = new Uint8Array(await okRes.arrayBuffer());
    expect(received).toEqual(fileBytes);
    expect(onAccess).toHaveBeenCalledWith(
      "/api/v1/dual-mode/file-pointers/[REDACTED_FILE_POINTER_TOKEN]",
    );
  });

  it("blocks expired tokens, revoked aclEpoch, digest tampering and oversized storage reads", async () => {
    const fileBytes = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const digest = sha256Hex(fileBytes);
    const nowMs = Date.parse("2026-12-26T00:00:00.000Z");

    const issued = issueFilePointer(
      {
        sourceKind: "doc_asset",
        resourceId: "doc_pdf_1",
        spaceId: "spc_1",
        userId: "usr_1",
        aclEpoch: 2,
        refKind: "pdf_ref",
        sha256: digest,
        mime: "application/pdf",
        bytes: fileBytes.byteLength,
        ttlMs: 900_000,
        downloadOrigin: "https://media.example.com",
        nowMs,
      },
      { alg: "HS256", secret: hmacSecret },
    );

    let currentNow = nowMs + 1000;
    let currentEpoch = 2;
    let storedBytes = fileBytes;

    const app = new Hono();
    mountDualModeRoutes(app, {
      filePointerDownload: {
        verifier: { alg: "HS256", secret: hmacSecret },
        resolveAclEpoch: async () => currentEpoch,
        readContent: async () => ({ bytes: storedBytes }),
        nowMs: () => currentNow,
      },
    });

    // Expired token -> 403 FILE_POINTER_TOKEN_EXPIRED
    currentNow = nowMs + 900_001;
    const expiredRes = await app.request(
      `https://media.example.com/api/v1/dual-mode/file-pointers/${issued.token}`,
    );
    expect(expiredRes.status).toBe(403);
    expect(await expiredRes.json()).toEqual({ ok: false, code: "FILE_POINTER_TOKEN_EXPIRED" });

    // Revoked aclEpoch -> 403 ACL_REVOKED
    currentNow = nowMs + 1000;
    currentEpoch = 3;
    const revokedRes = await app.request(
      `https://media.example.com/api/v1/dual-mode/file-pointers/${issued.token}`,
    );
    expect(revokedRes.status).toBe(403);
    expect(await revokedRes.json()).toEqual({ ok: false, code: "ACL_REVOKED" });

    // Tampered storage bytes (1-bit flipped) -> 502 FILE_POINTER_DIGEST_MISMATCH
    currentEpoch = 2;
    const tampered = new Uint8Array(fileBytes);
    tampered[0] = (tampered[0] ?? 0) ^ 0x01;
    storedBytes = tampered;
    const mismatchRes = await app.request(
      `https://media.example.com/api/v1/dual-mode/file-pointers/${issued.token}`,
    );
    expect(mismatchRes.status).toBe(502);
    expect(await mismatchRes.json()).toEqual({ ok: false, code: "FILE_POINTER_DIGEST_MISMATCH" });

    // Storage returns +1 extra byte -> 502 FILE_POINTER_TOO_LARGE
    storedBytes = new Uint8Array([...fileBytes, 0x99]);
    const overRes = await app.request(
      `https://media.example.com/api/v1/dual-mode/file-pointers/${issued.token}`,
    );
    expect(overRes.status).toBe(502);
    expect(await overRes.json()).toEqual({ ok: false, code: "FILE_POINTER_TOO_LARGE" });

    // Restored bytes -> 200 with exact "attachment" disposition
    storedBytes = fileBytes;
    const okRes = await app.request(
      `https://media.example.com/api/v1/dual-mode/file-pointers/${issued.token}`,
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("content-disposition")).toBe("attachment");
  });
});
