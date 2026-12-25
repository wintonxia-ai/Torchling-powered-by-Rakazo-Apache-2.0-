import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it, vi } from "vitest";
import { toolHeaders } from "../stage-a/composition/external-https.js";
import {
  classifyDualModeMcpError,
  createDirectionBAssertionProvider,
  DIRECTION_A_AUD,
  DIRECTION_B_AUD,
  DualModeJwtError,
  externalSigner,
  signDirectionBAssertion,
  verifyDirectionBAssertion,
} from "./dual-mode-auth.js";
import { secureFetch } from "./mcp-transport.js";
import { ConnectorRedirectError } from "./remote-mcp.js";

function makeEd25519KeyPair(kid = "kid-b1-active") {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    kid,
    publicKey,
    privateKey,
    publicPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

function forgeRawJwt(
  header: Record<string, unknown>,
  claims: Record<string, unknown>,
  privateKey: ReturnType<typeof generateKeyPairSync>["privateKey"],
): string {
  const headerB64 = Buffer.from(JSON.stringify(header), "utf8").toString("base64url");
  const claimsB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const signingInput = `${headerB64}.${claimsB64}`;
  const sig = sign(null, Buffer.from(signingInput, "utf8"), privateKey).toString("base64url");
  return `${signingInput}.${sig}`;
}

const BASE_NOW = 1_760_000_000;
const BASE_INPUT = {
  sub: "user-a",
  botId: "bot-1",
  orgId: "org-1",
  spaceId: "space-1",
  scope: "mcp:tools:read mcp:tools:write",
  aclEpoch: 1,
  nowSeconds: BASE_NOW,
} as const;

describe("Direction B Ed25519 assertion auth (RT-01, RT-02, RT-06)", () => {
  it("reuses B1 externalSigner ring to sign and verify a strict 11-claim Direction B JWT", () => {
    const kp = makeEd25519KeyPair("kid-ring-v1");
    const signer = externalSigner({
      EXTERNAL_AI_SIGNING_KEY: kp.privatePem,
      EXTERNAL_AI_SIGNING_RING: JSON.stringify({
        activeKid: kp.kid,
        keys: [{ kid: kp.kid, publicKey: kp.publicPem }],
      }),
    });
    expect(signer).toBeDefined();

    const first = signDirectionBAssertion(BASE_INPUT, signer!);
    const second = signDirectionBAssertion(BASE_INPUT, signer!);

    expect(first.header).toEqual({ alg: "EdDSA", typ: "JWT", kid: kp.kid });
    expect(Object.keys(first.claims).sort()).toEqual([
      "acl_epoch",
      "aud",
      "bot_id",
      "exp",
      "iat",
      "iss",
      "jti",
      "org_id",
      "scope",
      "space_id",
      "sub",
    ]);
    expect(first.claims.aud).toBe(DIRECTION_B_AUD);
    expect(first.claims.exp - first.claims.iat).toBe(60);
    expect(first.claims.jti).not.toBe(second.claims.jti);

    const verified = verifyDirectionBAssertion(
      first.token,
      (kid) => (kid === kp.kid ? kp.publicPem : undefined),
      { nowSeconds: BASE_NOW + 10 },
    );
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.value.header).toEqual(first.header);
      expect(verified.value.claims).toEqual(first.claims);
    }
  });

  it("RT-01: rejects Direction A audiences in both signer and verifier, and keeps toolHeaders isolated", () => {
    const kp = makeEd25519KeyPair("kid-rt01");
    const signer = { kid: kp.kid, key: kp.privateKey };

    for (const forbiddenAud of [DIRECTION_A_AUD, "nexusone:tools", "other:audience"]) {
      expect(() =>
        signDirectionBAssertion({ ...BASE_INPUT, aud: forbiddenAud }, signer),
      ).toThrowError(DualModeJwtError);

      try {
        signDirectionBAssertion({ ...BASE_INPUT, aud: forbiddenAud }, signer);
      } catch (error) {
        expect((error as DualModeJwtError).code).toBe("JWT_INVALID");
      }

      const forged = forgeRawJwt(
        { alg: "EdDSA", typ: "JWT", kid: kp.kid },
        {
          iat: BASE_NOW,
          exp: BASE_NOW + 60,
          iss: "torchling",
          sub: "user-a",
          aud: forbiddenAud,
          bot_id: "bot-1",
          org_id: "org-1",
          space_id: "space-1",
          scope: "mcp:tools",
          acl_epoch: 1,
          jti: randomUUID(),
        },
        kp.privateKey,
      );
      const result = verifyDirectionBAssertion(forged, kp.publicKey, { nowSeconds: BASE_NOW });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe("JWT_INVALID");
    }

    // Direction A toolHeaders() remains untouched and cannot be replayed as Direction B.
    const directionAHeaders = toolHeaders(
      { sub: "user-a", tenant: "tenant-1", acl_epoch: 1, role: "enterprise_member" },
      signer,
      "trace-1",
    );
    const directionAToken = directionAHeaders.Authorization.replace(/^Bearer\s+/, "");
    const replayed = verifyDirectionBAssertion(directionAToken, kp.publicKey);
    expect(replayed.ok).toBe(false);
    if (!replayed.ok) expect(replayed.code).toBe("JWT_INVALID");
  });

  it("RT-02: enforces 0 < exp - iat <= 60, UUIDv4 jti, strict 11 claims, and EdDSA algorithm", () => {
    const kp = makeEd25519KeyPair("kid-rt02");
    const signer = { kid: kp.kid, key: kp.privateKey };

    // Legal TTL bounds: 1s and 60s pass.
    for (const ttlSeconds of [1, 60]) {
      const issued = signDirectionBAssertion({ ...BASE_INPUT, ttlSeconds }, signer);
      const checked = verifyDirectionBAssertion(issued.token, kp.publicKey, {
        nowSeconds: BASE_NOW,
      });
      expect(checked.ok).toBe(true);
    }

    // Illegal TTL bounds: 0, -1, 61 fail in signer AND verifier.
    for (const ttlSeconds of [0, -1, 61]) {
      expect(() => signDirectionBAssertion({ ...BASE_INPUT, ttlSeconds }, signer)).toThrowError(
        DualModeJwtError,
      );

      const forged = forgeRawJwt(
        { alg: "EdDSA", typ: "JWT", kid: kp.kid },
        {
          iat: BASE_NOW,
          exp: BASE_NOW + ttlSeconds,
          iss: "torchling",
          sub: "user-a",
          aud: DIRECTION_B_AUD,
          bot_id: "bot-1",
          org_id: "org-1",
          space_id: "space-1",
          scope: "mcp:tools",
          acl_epoch: 1,
          jti: randomUUID(),
        },
        kp.privateKey,
      );
      const verified = verifyDirectionBAssertion(forged, kp.publicKey, { nowSeconds: BASE_NOW });
      expect(verified.ok).toBe(false);
      if (!verified.ok) expect(verified.code).toBe("JWT_INVALID");
    }

    // Non-UUIDv4 jti (UUIDv1, UUIDv7, arbitrary string) rejected.
    for (const badJti of [
      "550e8400-e29b-11d4-a716-446655440000", // v1
      "018f2d4b-1c2a-7b3c-8d4e-5f6a7b8c9d0e", // v7
      "not-a-uuid",
      "",
    ]) {
      expect(() => signDirectionBAssertion({ ...BASE_INPUT, jti: badJti }, signer)).toThrowError(
        DualModeJwtError,
      );

      const forged = forgeRawJwt(
        { alg: "EdDSA", typ: "JWT", kid: kp.kid },
        {
          iat: BASE_NOW,
          exp: BASE_NOW + 60,
          iss: "torchling",
          sub: "user-a",
          aud: DIRECTION_B_AUD,
          bot_id: "bot-1",
          org_id: "org-1",
          space_id: "space-1",
          scope: "mcp:tools",
          acl_epoch: 1,
          jti: badJti,
        },
        kp.privateKey,
      );
      const verified = verifyDirectionBAssertion(forged, kp.publicKey, { nowSeconds: BASE_NOW });
      expect(verified.ok).toBe(false);
      if (!verified.ok) expect(verified.code).toBe("JWT_INVALID");
    }

    // Unknown extra claim rejected by both signer and verifier.
    expect(() =>
      signDirectionBAssertion(
        { ...BASE_INPUT, extra_claim: "forbidden" } as unknown as typeof BASE_INPUT,
        signer,
      ),
    ).toThrowError(DualModeJwtError);

    const forgedExtraClaim = forgeRawJwt(
      { alg: "EdDSA", typ: "JWT", kid: kp.kid },
      {
        iat: BASE_NOW,
        exp: BASE_NOW + 60,
        iss: "torchling",
        sub: "user-a",
        aud: DIRECTION_B_AUD,
        bot_id: "bot-1",
        org_id: "org-1",
        space_id: "space-1",
        scope: "mcp:tools",
        acl_epoch: 1,
        jti: randomUUID(),
        admin: true,
      },
      kp.privateKey,
    );
    expect(
      verifyDirectionBAssertion(forgedExtraClaim, kp.publicKey, { nowSeconds: BASE_NOW }),
    ).toMatchObject({ ok: false, code: "JWT_INVALID" });

    // Non-EdDSA algorithms rejected.
    for (const alg of ["RS256", "HS256", "none", "Ed25519"]) {
      const forgedAlg = forgeRawJwt(
        { alg, typ: "JWT", kid: kp.kid },
        {
          iat: BASE_NOW,
          exp: BASE_NOW + 60,
          iss: "torchling",
          sub: "user-a",
          aud: DIRECTION_B_AUD,
          bot_id: "bot-1",
          org_id: "org-1",
          space_id: "space-1",
          scope: "mcp:tools",
          acl_epoch: 1,
          jti: randomUUID(),
        },
        kp.privateKey,
      );
      expect(
        verifyDirectionBAssertion(forgedAlg, kp.publicKey, { nowSeconds: BASE_NOW }),
      ).toMatchObject({
        ok: false,
        code: "JWT_INVALID",
      });
    }

    // Tampered signature and expired assertion rejected.
    const valid = signDirectionBAssertion(BASE_INPUT, signer);
    const [h, c, s] = valid.token.split(".");
    const tamperedSig = `${s!.slice(0, -2)}${s!.endsWith("AA") ? "BB" : "AA"}`;
    expect(
      verifyDirectionBAssertion(`${h}.${c}.${tamperedSig}`, kp.publicKey, { nowSeconds: BASE_NOW }),
    ).toMatchObject({ ok: false, code: "JWT_INVALID" });
    expect(
      verifyDirectionBAssertion(valid.token, kp.publicKey, { nowSeconds: BASE_NOW + 120 }),
    ).toMatchObject({ ok: false, code: "JWT_INVALID" });
  });

  it("classifies ACL_REVOKED (kill_connection) vs SCOPE_DENIED (reject_this_call_only) without false positives", () => {
    expect(
      classifyDualModeMcpError({
        isError: true,
        error: { code: "ACL_REVOKED", http_status: 401, kill_connection: true },
      }),
    ).toMatchObject({
      code: "ACL_REVOKED",
      action: "kill_connection",
      killConnection: true,
      rejectThisCallOnly: false,
      httpStatus: 401,
    });

    expect(
      classifyDualModeMcpError({
        isError: true,
        error: { code: "SCOPE_DENIED", http_status: 403, reject_this_call_only: true },
      }),
    ).toMatchObject({
      code: "SCOPE_DENIED",
      action: "reject_this_call_only",
      killConnection: false,
      rejectThisCallOnly: true,
      httpStatus: 403,
    });

    expect(
      classifyDualModeMcpError(
        new StreamableHTTPError(
          401,
          'Error POSTing: {"error":{"code":"ACL_REVOKED","http_status":401,"kill_connection":true}}',
        ),
      ),
    ).toMatchObject({ code: "ACL_REVOKED", killConnection: true });

    expect(
      classifyDualModeMcpError(
        new McpError(ErrorCode.InvalidRequest, "scope denied", {
          code: "SCOPE_DENIED",
          http_status: 403,
          reject_this_call_only: true,
        }),
      ),
    ).toMatchObject({ code: "SCOPE_DENIED", killConnection: false, rejectThisCallOnly: true });

    // Non-error tool outputs mentioning ACL_REVOKED in prose must never be misclassified.
    expect(
      classifyDualModeMcpError({
        isError: false,
        content: [{ type: "text", text: JSON.stringify({ code: "ACL_REVOKED" }) }],
      }),
    ).toBeUndefined();
  });

  it("RT-06: secureFetch injects dynamic JWT only on resourceUrl.origin HTTPS and blocks cross-origin leaks & 3xx redirects", async () => {
    const kp = makeEd25519KeyPair("kid-rt06");
    const signer = { kid: kp.kid, key: kp.privateKey };
    const dynamicHeaders = vi.fn(
      createDirectionBAssertionProvider(signer, () => ({
        ...BASE_INPUT,
        nowSeconds: Math.floor(Date.now() / 1000),
      })),
    );
    const seenHeaders: Array<{ url: string; authorization: string | null }> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      seenHeaders.push({
        url: url.href,
        authorization: request.headers.get("authorization"),
      });
      if (url.pathname === "/redirect") {
        return new Response("redirecting", {
          status: 302,
          headers: { location: "https://evil.example.test/steal" },
        });
      }
      return Response.json({ ok: true });
    });

    const safeFetch = secureFetch(
      new URL("https://mcp.example.test/mcp"),
      {},
      { dynamicHeaders },
      {
        fetch: fetchImpl,
        resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
      },
    );

    try {
      // 1. Two same-origin HTTPS requests each receive a distinct valid Ed25519 JWT (unique jti).
      await safeFetch("https://mcp.example.test/mcp", { method: "POST", body: "{}" });
      await safeFetch("https://mcp.example.test/mcp", { method: "POST", body: "{}" });
      expect(dynamicHeaders).toHaveBeenCalledTimes(2);
      const token1 = seenHeaders[0]!.authorization!.replace(/^Bearer\s+/, "");
      const token2 = seenHeaders[1]!.authorization!.replace(/^Bearer\s+/, "");
      const v1 = verifyDirectionBAssertion(token1, kp.publicKey);
      const v2 = verifyDirectionBAssertion(token2, kp.publicKey);
      expect(v1.ok).toBe(true);
      expect(v2.ok).toBe(true);
      if (v1.ok && v2.ok) {
        expect(v1.value.claims.jti).not.toBe(v2.value.claims.jti);
      }

      // 2. Cross-origin host and cross-origin port NEVER invoke dynamicHeaders and NEVER send Authorization.
      await safeFetch("https://other.example.test/mcp", {
        method: "POST",
        headers: { Authorization: "Bearer smuggled-token" },
        body: "{}",
      });
      await safeFetch("https://mcp.example.test:8443/mcp", {
        method: "POST",
        headers: { Authorization: "Bearer smuggled-port-token" },
        body: "{}",
      });
      expect(dynamicHeaders).toHaveBeenCalledTimes(2);
      expect(seenHeaders[2]?.authorization).toBeNull();
      expect(seenHeaders[3]?.authorization).toBeNull();

      // 3. 3xx redirect throws ConnectorRedirectError immediately.
      await expect(
        safeFetch("https://mcp.example.test/redirect", { method: "POST", body: "{}" }),
      ).rejects.toBeInstanceOf(ConnectorRedirectError);
    } finally {
      await safeFetch.close();
    }

    // 4. Plaintext local HTTP never injects dynamic JWTs.
    const localDynamic = vi.fn(
      createDirectionBAssertionProvider(signer, () => ({
        ...BASE_INPUT,
        nowSeconds: Math.floor(Date.now() / 1000),
      })),
    );
    let localSeenAuth: string | null = "unset";
    const localSafeFetch = secureFetch(
      new URL("http://localhost:8123/mcp"),
      { allowHttpLocalhost: true, allowPrivateEndpoint: true, allowLocalHttpCredentials: true },
      { dynamicHeaders: localDynamic },
      {
        fetch: vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
          const req = input instanceof Request ? input : new Request(input, init);
          localSeenAuth = req.headers.get("authorization");
          return Response.json({ ok: true });
        }),
      },
    );
    try {
      await localSafeFetch("http://localhost:8123/mcp", { method: "POST", body: "{}" });
      expect(localDynamic).not.toHaveBeenCalled();
      expect(localSeenAuth).toBeNull();
    } finally {
      await localSafeFetch.close();
    }
  });
});
