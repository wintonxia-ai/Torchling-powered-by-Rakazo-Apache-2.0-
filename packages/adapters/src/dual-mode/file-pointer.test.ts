import { createHash, generateKeyPairSync } from "node:crypto";
import type { FilePointer, FileRefKind } from "@rakazo/contracts/dual-mode";
import { FILE_POINTER_BYTE_LIMITS, FILE_POINTER_MAX_TTL_MS } from "@rakazo/contracts/dual-mode";
import { describe, expect, it, vi } from "vitest";
import { isEgressRefused } from "../network/network-address.js";
import {
  assertValidFilePointerUrl,
  createFilePointerIssuer,
  DualModeFilePointerError,
  fetchVerifiedFilePointer,
  issueFilePointer,
  redactFilePointerPath,
  verifyBytesSha256,
  verifyFilePointerToken,
} from "./file-pointer.js";

const edKeys = generateKeyPairSync("ed25519");
const edKeysOther = generateKeyPairSync("ed25519");
const hmacSecret = "0123456789abcdef0123456789abcdef0123456789abcdef";

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function makePointer(overrides: Partial<FilePointer> = {}, bytes = new Uint8Array([1, 2, 3, 4])) {
  const nowMs = Date.parse("2026-12-26T00:00:00.000Z");
  return {
    nowMs,
    bytes,
    pointer: {
      download_url: "https://files.example.com/api/v1/dual-mode/file-pointers/sample",
      sha256: sha256Hex(bytes),
      mime: "image/png",
      bytes: bytes.byteLength,
      issued_at: new Date(nowMs).toISOString(),
      expires_at: new Date(nowMs + 5 * 60 * 1000).toISOString(),
      allow_redirects: false as const,
      ref_kind: "image_ref" as FileRefKind,
      ...overrides,
    },
  };
}

const publicResolve = async () => [{ address: "93.184.216.34", family: 4 }];

describe("Dual-Mode file_pointer issuer and token verification", () => {
  it("issues and verifies Ed25519 (EdDSA) and HMAC-SHA256 (HS256) tokens with exact bounds", () => {
    const nowMs = Date.parse("2026-12-26T00:00:00.000Z");
    const sample = new Uint8Array([10, 20, 30, 40]);
    const digest = sha256Hex(sample);

    const edIssuer = createFilePointerIssuer({
      signer: { alg: "EdDSA", kid: "dm-kid-1", privateKey: edKeys.privateKey },
      downloadOrigin: "https://media.example.com",
    });
    const issuedEd = edIssuer.issue({
      sourceKind: "artifact",
      resourceId: "art_1",
      spaceId: "spc_1",
      userId: "usr_1",
      aclEpoch: 2,
      refKind: "image_ref",
      sha256: digest,
      mime: "image/png",
      bytes: FILE_POINTER_BYTE_LIMITS.image_ref, // exact 10MB passes
      ttlMs: FILE_POINTER_MAX_TTL_MS, // exact 900s passes
      nowMs,
    });
    expect(issuedEd.pointer.allow_redirects).toBe(false);
    expect(issuedEd.pointer.download_url).toBe(
      `https://media.example.com/api/v1/dual-mode/file-pointers/${issuedEd.token}`,
    );
    expect(redactFilePointerPath(issuedEd.pointer.download_url)).toBe(
      "https://media.example.com/api/v1/dual-mode/file-pointers/[REDACTED_FILE_POINTER_TOKEN]",
    );

    const verifiedEd = verifyFilePointerToken(
      issuedEd.token,
      {
        alg: "EdDSA",
        publicKeyForKid: (kid) => (kid === "dm-kid-1" ? edKeys.publicKey : undefined),
      },
      nowMs + FILE_POINTER_MAX_TTL_MS - 1,
    );
    expect(verifiedEd.resourceId).toBe("art_1");
    expect(verifiedEd.aclEpoch).toBe(2);

    // Exact expiration timestamp rejects as expired.
    expect(() =>
      verifyFilePointerToken(
        issuedEd.token,
        { alg: "EdDSA", publicKeyForKid: () => edKeys.publicKey },
        nowMs + FILE_POINTER_MAX_TTL_MS,
      ),
    ).toThrow(/expired/i);

    // Wrong key rejects.
    expect(() =>
      verifyFilePointerToken(
        issuedEd.token,
        { alg: "EdDSA", publicKeyForKid: () => edKeysOther.publicKey },
        nowMs,
      ),
    ).toThrow(/signature/i);

    // Algorithm confusion (HS256 verifier must reject EdDSA token).
    expect(() =>
      verifyFilePointerToken(issuedEd.token, { alg: "HS256", secret: hmacSecret }, nowMs),
    ).toThrow(/algorithm/i);

    // HS256 issue + verify round-trip for exact 20MB xlsx and 50MB pdf bounds.
    const issuedXlsx = issueFilePointer(
      {
        sourceKind: "doc_asset",
        resourceId: "doc_1",
        revisionId: "rev_1",
        orgId: "org_1",
        spaceId: "spc_1",
        userId: "usr_1",
        aclEpoch: 1,
        refKind: "xlsx_ref",
        sha256: digest,
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        bytes: FILE_POINTER_BYTE_LIMITS.xlsx_ref,
        ttlMs: 900_000,
        downloadOrigin: "https://media.example.com",
        nowMs,
      },
      { alg: "HS256", kid: "hmac-1", secret: hmacSecret },
    );
    const verifiedXlsx = verifyFilePointerToken(
      issuedXlsx.token,
      { alg: "HS256", secret: hmacSecret, expectedKid: "hmac-1" },
      nowMs + 1000,
    );
    expect(verifiedXlsx.refKind).toBe("xlsx_ref");

    const issuedPdf = issueFilePointer(
      {
        sourceKind: "artifact",
        resourceId: "art_pdf",
        spaceId: "spc_1",
        userId: "usr_1",
        aclEpoch: 1,
        refKind: "pdf_ref",
        sha256: digest,
        mime: "application/pdf",
        bytes: FILE_POINTER_BYTE_LIMITS.pdf_ref,
        ttlMs: 900_000,
        downloadOrigin: "https://media.example.com",
        nowMs,
      },
      { alg: "HS256", secret: hmacSecret },
    );
    expect(issuedPdf.pointer.bytes).toBe(50 * 1024 * 1024);
  });

  it("rejects invalid issuer inputs (URL credentials/fragments/http, bad sha256, +1B, +1s)", () => {
    const nowMs = Date.parse("2026-12-26T00:00:00.000Z");
    const digest = sha256Hex(new Uint8Array([1]));
    const signer = { alg: "HS256" as const, secret: hmacSecret };
    const base = {
      sourceKind: "artifact" as const,
      resourceId: "art_1",
      spaceId: "spc_1",
      userId: "usr_1",
      aclEpoch: 1,
      refKind: "image_ref" as const,
      sha256: digest,
      mime: "image/png",
      bytes: 1024,
      ttlMs: 60_000,
      downloadOrigin: "https://media.example.com",
      nowMs,
    };

    expect(() =>
      issueFilePointer({ ...base, bytes: FILE_POINTER_BYTE_LIMITS.image_ref + 1 }, signer),
    ).toThrow(DualModeFilePointerError);
    expect(() =>
      issueFilePointer(
        { ...base, refKind: "xlsx_ref", bytes: FILE_POINTER_BYTE_LIMITS.xlsx_ref + 1 },
        signer,
      ),
    ).toThrow(DualModeFilePointerError);
    expect(() =>
      issueFilePointer(
        { ...base, refKind: "pdf_ref", bytes: FILE_POINTER_BYTE_LIMITS.pdf_ref + 1 },
        signer,
      ),
    ).toThrow(DualModeFilePointerError);
    expect(() =>
      issueFilePointer({ ...base, ttlMs: FILE_POINTER_MAX_TTL_MS + 1000 }, signer),
    ).toThrow(DualModeFilePointerError);
    expect(() => issueFilePointer({ ...base, ttlMs: 0 }, signer)).toThrow(DualModeFilePointerError);
    expect(() => issueFilePointer({ ...base, sha256: digest.toUpperCase() }, signer)).toThrow(
      DualModeFilePointerError,
    );
    expect(() =>
      issueFilePointer({ ...base, downloadOrigin: "http://media.example.com" }, signer),
    ).toThrow(DualModeFilePointerError);
    expect(() =>
      issueFilePointer({ ...base, downloadOrigin: "https://user:pass@media.example.com" }, signer),
    ).toThrow(DualModeFilePointerError);
    expect(() =>
      issueFilePointer({ ...base, downloadOrigin: "https://media.example.com#frag" }, signer),
    ).toThrow(DualModeFilePointerError);
    expect(() => assertValidFilePointerUrl("https://media.example.com/file#")).toThrow(
      DualModeFilePointerError,
    );
  });
});

describe("RT-07: file_pointer protocol, redirect, SSRF and DNS rebinding guard", () => {
  it.each([
    "http://files.example.com/a.png",
    "https://user:pass@files.example.com/a.png",
    "https://files.example.com/a.png#fragment",
    "javascript:alert(1)",
    "file:///etc/passwd",
  ])(
    "blocks invalid/non-https/credential/fragment URL %s with FILE_POINTER_INVALID",
    async (url) => {
      const fetchSpy = vi.fn();
      const { pointer, nowMs } = makePointer({ download_url: url });
      await expect(
        fetchVerifiedFilePointer(pointer, {
          nowMs,
          fetch: fetchSpy as unknown as typeof globalThis.fetch,
          resolveHostname: publicResolve,
        }),
      ).rejects.toMatchObject({ code: "FILE_POINTER_INVALID" });
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  it.each([
    "https://127.0.0.1/a.png",
    "https://10.0.0.5/a.png",
    "https://172.16.0.10/a.png",
    "https://192.168.1.20/a.png",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::ffff:169.254.169.254]/a.png",
    "https://[::ffff:127.0.0.1]/a.png",
    "https://[::1]/a.png",
    "https://[fe80::1]/a.png",
    "https://[fd00:ec2::254]/a.png",
    "https://internal.local/a.png",
    "https://service.internal/a.png",
    "https://localhost/a.png",
    "https://metadata.google.internal/a.png",
  ])("blocks SSRF host/IP literal %s with EgressRefused and zero bytes leaked", async (url) => {
    const fetchSpy = vi.fn();
    const { pointer, nowMs } = makePointer({ download_url: url });
    let caught: unknown;
    try {
      await fetchVerifiedFilePointer(pointer, {
        nowMs,
        fetch: fetchSpy as unknown as typeof globalThis.fetch,
        resolveHostname: publicResolve,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DualModeFilePointerError);
    expect((caught as DualModeFilePointerError).code).toBe("FILE_POINTER_EGRESS_REFUSED");
    expect(isEgressRefused(caught)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each(["127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "::ffff:169.254.169.254"])(
    "blocks DNS resolution to non-public address %s",
    async (privateIp) => {
      const fetchSpy = vi.fn();
      const { pointer, nowMs } = makePointer();
      let caught: unknown;
      try {
        await fetchVerifiedFilePointer(pointer, {
          nowMs,
          fetch: fetchSpy as unknown as typeof globalThis.fetch,
          resolveHostname: async () => [
            { address: privateIp, family: privateIp.includes(":") ? 6 : 4 },
          ],
        });
      } catch (error) {
        caught = error;
      }
      expect(isEgressRefused(caught)).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  it("blocks TOCTOU DNS rebinding when connect-time lookup flips from public IP to loopback", async () => {
    const { pointer, nowMs } = makePointer({
      download_url: "https://rebind.example.invalid/api/v1/dual-mode/file-pointers/sample",
    });
    let lookups = 0;
    let caught: unknown;
    try {
      await fetchVerifiedFilePointer(pointer, {
        nowMs,
        timeoutMs: 5_000,
        resolveHostname: async () => {
          lookups += 1;
          return lookups === 1
            ? [{ address: "93.184.216.34", family: 4 }]
            : [{ address: "127.0.0.1", family: 4 }];
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(lookups).toBeGreaterThanOrEqual(2);
    expect(isEgressRefused(caught)).toBe(true);
  });

  it("enforces redirect: 'error' and explicitly rejects 3xx responses", async () => {
    const { pointer, nowMs } = makePointer();

    // Case 1: fetch honors redirect: 'error' by throwing TypeError.
    const throwingFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      throw new TypeError("fetch failed", { cause: new Error("unexpected redirect") });
    });
    await expect(
      fetchVerifiedFilePointer(pointer, {
        nowMs,
        fetch: throwingFetch as unknown as typeof globalThis.fetch,
        resolveHostname: publicResolve,
      }),
    ).rejects.toMatchObject({ code: "FILE_POINTER_REDIRECT_FORBIDDEN" });

    // Case 2: misbehaving/mock transport still returns a 302 to an internal IP.
    const redirect302Fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      return new Response("redirecting", {
        status: 302,
        headers: { location: "https://127.0.0.1/internal" },
      });
    });
    await expect(
      fetchVerifiedFilePointer(pointer, {
        nowMs,
        fetch: redirect302Fetch as unknown as typeof globalThis.fetch,
        resolveHostname: publicResolve,
      }),
    ).rejects.toMatchObject({ code: "FILE_POINTER_REDIRECT_FORBIDDEN" });
  });
});

describe("RT-08: file_pointer size limits, TTL bounds, streaming cap and SHA-256 verification", () => {
  it("accepts exact 900s TTL and rejects 901s TTL or already-expired pointers", async () => {
    const payload = new Uint8Array([7, 8, 9, 10]);
    const nowMs = Date.parse("2026-12-26T00:00:00.000Z");

    const exact = makePointer(
      {
        issued_at: new Date(nowMs).toISOString(),
        expires_at: new Date(nowMs + 900_000).toISOString(),
      },
      payload,
    );
    const okResult = await fetchVerifiedFilePointer(exact.pointer, {
      nowMs,
      resolveHostname: publicResolve,
      fetch: async () =>
        new Response(payload, { status: 200, headers: { "content-type": "image/png" } }),
    });
    expect(okResult.bytes).toEqual(payload);
    expect(okResult.sha256).toBe(exact.pointer.sha256);

    // 15min + 1s (901s)
    const overTtl = makePointer(
      {
        issued_at: new Date(nowMs).toISOString(),
        expires_at: new Date(nowMs + 901_000).toISOString(),
      },
      payload,
    );
    await expect(
      fetchVerifiedFilePointer(overTtl.pointer, {
        nowMs,
        resolveHostname: publicResolve,
        fetch: async () => new Response(payload, { status: 200 }),
      }),
    ).rejects.toMatchObject({ code: "FILE_POINTER_INVALID" });

    // Expired
    const expired = makePointer(
      {
        issued_at: new Date(nowMs - 10_000).toISOString(),
        expires_at: new Date(nowMs - 1_000).toISOString(),
      },
      payload,
    );
    await expect(
      fetchVerifiedFilePointer(expired.pointer, {
        nowMs,
        resolveHostname: publicResolve,
        fetch: async () => new Response(payload, { status: 200 }),
      }),
    ).rejects.toMatchObject({ code: "FILE_POINTER_INVALID" });
  });

  it("allows exact 10MB image_ref download and rejects declared ref_kind size limits +1B (10MB+1B, 20MB+1B, 50MB+1B)", async () => {
    const exact10Mb = new Uint8Array(FILE_POINTER_BYTE_LIMITS.image_ref);
    exact10Mb[0] = 0x89;
    exact10Mb[exact10Mb.byteLength - 1] = 0x42;
    const exactCase = makePointer({ ref_kind: "image_ref" }, exact10Mb);
    const fetched = await fetchVerifiedFilePointer(exactCase.pointer, {
      nowMs: exactCase.nowMs,
      resolveHostname: publicResolve,
      fetch: async () => new Response(exact10Mb, { status: 200 }),
    });
    expect(fetched.bytes.byteLength).toBe(FILE_POINTER_BYTE_LIMITS.image_ref);
    expect(fetched.sha256).toBe(exactCase.pointer.sha256);

    const cases: Array<[FileRefKind, number]> = [
      ["image_ref", FILE_POINTER_BYTE_LIMITS.image_ref + 1],
      ["xlsx_ref", FILE_POINTER_BYTE_LIMITS.xlsx_ref + 1],
      ["pdf_ref", FILE_POINTER_BYTE_LIMITS.pdf_ref + 1],
    ];
    for (const [refKind, overBytes] of cases) {
      const { pointer, nowMs } = makePointer({ ref_kind: refKind, bytes: overBytes });
      await expect(
        fetchVerifiedFilePointer(pointer, {
          nowMs,
          resolveHostname: publicResolve,
          fetch: vi.fn() as unknown as typeof globalThis.fetch,
        }),
      ).rejects.toMatchObject({ code: "FILE_POINTER_INVALID" });
    }
  });

  it("rejects upstream streaming +1 extra byte and 1-bit SHA-256 tampering without returning bytes", async () => {
    const original = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x42]);
    const { pointer, nowMs } = makePointer({}, original);

    // +1 extra byte streamed without Content-Length header
    const plusOne = new Uint8Array([...original, 0x00]);
    const extraStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(plusOne.subarray(0, 3));
        controller.enqueue(plusOne.subarray(3));
        controller.close();
      },
    });
    await expect(
      fetchVerifiedFilePointer(pointer, {
        nowMs,
        resolveHostname: publicResolve,
        fetch: async () => new Response(extraStream, { status: 200 }),
      }),
    ).rejects.toMatchObject({ code: "FILE_POINTER_TOO_LARGE" });

    // 1-bit flipped in payload
    const flipped = new Uint8Array(original);
    flipped[2] = (flipped[2] ?? 0) ^ 0x01;
    expect(verifyBytesSha256(flipped, pointer.sha256)).toBe(false);
    await expect(
      fetchVerifiedFilePointer(pointer, {
        nowMs,
        resolveHostname: publicResolve,
        fetch: async () => new Response(flipped, { status: 200 }),
      }),
    ).rejects.toMatchObject({ code: "FILE_POINTER_DIGEST_MISMATCH" });
  });
});
