import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildRevokeSelfProof,
  buildWsAuthProof,
  bytesToBase64Url,
  canonicalJson,
  decryptBlindFillSecret,
  deriveSessionKeys,
  encryptBlindFillSecret,
  generateEcdhKeyPair,
  signCommandEnvelope,
  signResultFramePayload,
  signStateSyncFrame,
  utf8Decode,
  verifyCommandEnvelope,
  verifyHmacBase64Url,
  wipeSessionKeys,
} from "../src/protocol/crypto.ts";
import { checkHardDenylist, HARD_DENIED_DOMAINS } from "../src/protocol/denylist.ts";
import { LOCAL_BROWSER_ERROR_CODES } from "../src/protocol/types.ts";

describe("Protocol Crypto (Pure Web Crypto ECDH / HKDF / HMAC / AES-GCM)", () => {
  it("derives identical independent 256-bit keys on client and server via ECDH P-256 + HKDF-SHA256", async () => {
    const client = await generateEcdhKeyPair();
    const server = await generateEcdhKeyPair();
    const sessionId = "lbs_test_session_01";

    const clientKeys = await deriveSessionKeys(client.privateKey, server.publicKeyJwk, sessionId);
    const serverKeys = await deriveSessionKeys(server.privateKey, client.publicKeyJwk, sessionId);

    assert.deepEqual(clientKeys.rawAuth, serverKeys.rawAuth);
    assert.deepEqual(clientKeys.rawCmd, serverKeys.rawCmd);
    assert.deepEqual(clientKeys.rawRes, serverKeys.rawRes);
    assert.deepEqual(clientKeys.rawFill, serverKeys.rawFill);

    // Ensure domain separation produces 4 distinct keys
    const keySet = new Set([
      bytesToBase64Url(clientKeys.rawAuth),
      bytesToBase64Url(clientKeys.rawCmd),
      bytesToBase64Url(clientKeys.rawRes),
      bytesToBase64Url(clientKeys.rawFill),
    ]);
    assert.equal(keySet.size, 4);

    // Wipe zeroes raw byte arrays
    wipeSessionKeys(clientKeys);
    assert.equal(
      clientKeys.rawAuth.every((b) => b === 0),
      true,
    );
    assert.equal(
      clientKeys.rawCmd.every((b) => b === 0),
      true,
    );
    assert.equal(
      clientKeys.rawRes.every((b) => b === 0),
      true,
    );
    assert.equal(
      clientKeys.rawFill.every((b) => b === 0),
      true,
    );
  });

  it("signs and verifies WS auth proof, revoke-self proof, command envelopes, and result frames", async () => {
    const client = await generateEcdhKeyPair();
    const server = await generateEcdhKeyPair();
    const sessionId = "lbs_test_session_02";
    const clientKeys = await deriveSessionKeys(client.privateKey, server.publicKeyJwk, sessionId);
    const serverKeys = await deriveSessionKeys(server.privateKey, client.publicKeyJwk, sessionId);

    const ts = 1766700000000;
    const nonce = "0123456789abcdef0123456789abcdef";
    const authProof = await buildWsAuthProof(clientKeys.kAuth, sessionId, ts, nonce);
    assert.equal(
      await verifyHmacBase64Url(serverKeys.kAuth, `ws-auth:${sessionId}:${ts}:${nonce}`, authProof),
      true,
    );
    assert.equal(
      await verifyHmacBase64Url(
        serverKeys.kAuth,
        `ws-auth:${sessionId}:${ts + 1}:${nonce}`,
        authProof,
      ),
      false,
    );

    const revokeProof = await buildRevokeSelfProof(clientKeys.kAuth, sessionId, ts);
    assert.equal(
      await verifyHmacBase64Url(serverKeys.kAuth, `revoke:${sessionId}:${ts}`, revokeProof),
      true,
    );

    const payload = { actions: [{ kind: "click", ref: "e14" }] };
    const signedEnvelope = await signCommandEnvelope(
      serverKeys.kCmd,
      {
        sessionId,
        callId: "call_01",
        nonce,
        issuedAt: ts,
        expiresAt: ts + 20_000,
        origin: "https://feishu.cn",
        action: "local_browser_act",
      },
      payload,
    );
    assert.equal(await verifyCommandEnvelope(clientKeys.kCmd, signedEnvelope, payload), true);
    assert.equal(
      await verifyCommandEnvelope(clientKeys.kCmd, signedEnvelope, {
        actions: [{ kind: "click", ref: "e15" }],
      }),
      false,
    );

    const stateFrame = await signStateSyncFrame(clientKeys.kRes, {
      type: "state_sync",
      sessionId,
      activeOrigin: "https://feishu.cn",
      allowedOrigins: ["https://b.example.com", "https://a.example.com"],
      pendingWriteConfirm: false,
      ts,
    });
    assert.ok(stateFrame.signature.length > 20);

    const resultSig = await signResultFramePayload(clientKeys.kRes, {
      sessionId,
      callId: "call_01",
      ok: true,
      dataOrError: { ok: true },
    });
    assert.ok(resultSig.length > 20);
    assert.equal(canonicalJson({ b: 2, a: 1 }), '{"a":1,"b":2}');
  });

  it("encrypts and decrypts blind-fill secrets with strict AES-256-GCM AAD binding", async () => {
    const client = await generateEcdhKeyPair();
    const server = await generateEcdhKeyPair();
    const sessionId = "lbs_test_session_03";
    const clientKeys = await deriveSessionKeys(client.privateKey, server.publicKeyJwk, sessionId);
    const serverKeys = await deriveSessionKeys(server.privateKey, client.publicKeyJwk, sessionId);

    const aad = {
      sessionId,
      callId: "call_bf_1",
      expectedOrigin: "https://oa.example.com",
      ref: "e3",
    };

    const cipher = await encryptBlindFillSecret(serverKeys.kFill, "UltraSecret#99!", aad);
    assert.equal(cipher.ciphertext.includes("UltraSecret"), false);

    const decrypted = await decryptBlindFillSecret(clientKeys.kFill, cipher, aad);
    assert.equal(utf8Decode(decrypted), "UltraSecret#99!");

    // Tampering with origin, ref, or callId in AAD must fail decryption
    await assert.rejects(() =>
      decryptBlindFillSecret(clientKeys.kFill, cipher, {
        ...aad,
        expectedOrigin: "https://evil.example.com",
      }),
    );
    await assert.rejects(() =>
      decryptBlindFillSecret(clientKeys.kFill, cipher, {
        ...aad,
        ref: "e4",
      }),
    );
    await assert.rejects(() =>
      decryptBlindFillSecret(clientKeys.kFill, cipher, {
        ...aad,
        callId: "call_bf_2",
      }),
    );
  });
});

describe("Hard Denylist Engine (Immutable Protocol & Domain Redlines)", () => {
  it("freezes the domain list so runtime code cannot mutate or disable it", () => {
    assert.equal(Object.isFrozen(HARD_DENIED_DOMAINS), true);
    assert.ok(HARD_DENIED_DOMAINS.includes("icbc.com.cn"));
    assert.ok(HARD_DENIED_DOMAINS.includes("alipay.com"));
    assert.ok(HARD_DENIED_DOMAINS.includes("1password.com"));
    assert.ok(HARD_DENIED_DOMAINS.includes("accounts.google.com"));
  });

  it("blocks financial, payment, brokerage, password manager, and identity domains against bypass tricks", () => {
    const blockedUrls = [
      "https://www.icbc.com.cn/icbc/",
      "https://MYBANK.ICBC.COM.CN./login",
      "https://auth.alipay.com/login/index.htm",
      "https://pay.weixin.qq.com/index.php",
      "https://app.1password.com/signin",
      "https://vault.bitwarden.com/#/login",
      "https://accounts.google.com/v3/signin",
      "https://login.microsoftonline.com/common/oauth2",
      "https://appleid.apple.com/auth",
      "https://checkout.stripe.com/c/pay/cs_test",
      "https://www.binance.com/en/trade",
      "https://icbc.com%2ecn/login",
      "https://user:pass@feishu.cn/",
    ];

    for (const url of blockedUrls) {
      const res = checkHardDenylist(url);
      assert.equal(res.allowed, false, `Expected hard denylist to block ${url}`);
      if (!res.allowed) {
        assert.equal(res.code, LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST);
      }
    }
  });

  it("blocks dangerous protocols and non-localhost plaintext HTTP, while allowing HTTPS & localhost", () => {
    const blocked = [
      "file:///etc/passwd",
      "ftp://files.example.com/a.txt",
      "chrome://settings",
      "edge://settings",
      "chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html",
      "about:blank",
      "view-source:https://feishu.cn",
      "data:text/html,<script>alert(1)</script>",
      "blob:https://feishu.cn/1234",
      "javascript:alert(1)",
      "http://example.com/login",
      "http://localhost.evil.com/",
      "https://feishu.cn/\nSet-Cookie: a=1",
    ];
    for (const url of blocked) {
      const res = checkHardDenylist(url);
      assert.equal(res.allowed, false, `Expected protocol/URL block for ${url}`);
    }

    const allowed = [
      ["https://feishu.cn/docs/abc", "https://feishu.cn"],
      ["https://OA.Example.COM./dashboard", "https://oa.example.com"],
      ["http://localhost:3000/app", "http://localhost:3000"],
      ["http://127.0.0.1:8080/test", "http://127.0.0.1:8080"],
    ];
    for (const [input, expectedOrigin] of allowed) {
      const res = checkHardDenylist(input);
      assert.equal(res.allowed, true, `Expected allow for ${input}`);
      if (res.allowed) {
        assert.equal(res.origin, expectedOrigin);
      }
    }
  });
});
