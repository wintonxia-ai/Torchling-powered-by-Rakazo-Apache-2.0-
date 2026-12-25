import http from "node:http";
import type { AddressInfo } from "node:net";
import type { PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import {
  buildRevokeSelfProof as e1BuildRevokeSelfProof,
  buildWsAuthProof as e1BuildWsAuthProof,
  decryptBlindFillSecret as e1DecryptBlindFillSecret,
  deriveSessionKeys as e1DeriveSessionKeys,
  generateEcdhKeyPair as e1GenerateEcdhKeyPair,
  randomHex as e1RandomHex,
  signResultFramePayload as e1SignResultFramePayload,
  signStateSyncFrame as e1SignStateSyncFrame,
  utf8Decode as e1Utf8Decode,
  verifyCommandEnvelope as e1VerifyCommandEnvelope,
} from "../../../../../extensions/torchling-chrome/src/protocol/crypto.js";
import type {
  PairExchangeResponse,
  WsAuthOkFrame,
  WsCommandFrame,
  WsResultFrame,
  WsRevokeFrame,
} from "./index.js";
import {
  createLocalBrowserWsHandler,
  LOCAL_BROWSER_ERROR_CODES,
  LOCAL_BROWSER_HTTP_PREFIX,
  LOCAL_BROWSER_WS_PATH,
  LocalBrowserRelayRegistry,
  mountLocalBrowserRoutes,
} from "./index.js";

const VALID_EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
const VALID_EXT_ORIGIN = `chrome-extension://${VALID_EXT_ID}`;
const WEB_ORIGIN = "https://app.torchling.test";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    await fn?.();
  }
});

async function readNodeRequestBody(req: http.IncomingMessage): Promise<Buffer | undefined> {
  if (req.method === "GET" || req.method === "HEAD") return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
}

async function startRealE2Server() {
  const relay = new LocalBrowserRelayRegistry({ disableSweepTimer: true });
  cleanups.push(() => relay.dispose());

  const app = new Hono();
  const prisma = {
    $queryRaw: vi.fn(async () => [{ allowed: true }]),
    spaceSettingOverride: { findFirst: vi.fn(async () => null) },
  } as unknown as Pick<PrismaClient, "spaceSettingOverride" | "$queryRaw">;

  mountLocalBrowserRoutes(app, {
    prisma,
    relay,
    allowedExtensionIds: new Set([VALID_EXT_ID]),
    session: async () => ({
      sessionId: "web-sess-interop-1",
      actor: {
        userId: "user-interop-1",
        spaceId: "space-personal-interop-1",
      },
    }),
  });

  const wsHandler = createLocalBrowserWsHandler({
    relay,
    allowedExtensionIds: new Set([VALID_EXT_ID]),
    authTimeoutMs: 5_000,
    heartbeatMs: 20_000,
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${req.url ?? "/"}`;
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) {
          for (const item of value) headers.append(key, item);
        } else if (typeof value === "string") {
          headers.set(key, value);
        }
      }
      const body = await readNodeRequestBody(req);
      const response = await app.fetch(
        new Request(url, {
          method: req.method,
          headers,
          body: body ? new Uint8Array(body) : undefined,
        }),
      );
      res.statusCode = response.status;
      response.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      const resBuf = Buffer.from(await response.arrayBuffer());
      res.end(resBuf);
    } catch (error) {
      res.statusCode = 500;
      res.end(error instanceof Error ? error.message : "Internal error");
    }
  });

  server.on("upgrade", wsHandler.handleUpgrade);

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  cleanups.push(async () => {
    wsHandler.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  return {
    port,
    httpBase: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}${LOCAL_BROWSER_WS_PATH}`,
    relay,
  };
}

describe("Item #951 Real E1 (Web Crypto) <-> E2 (Node HTTP + WS Relay) Interop", () => {
  it("completes full pair -> ECDH P-256/HKDF -> WS auth -> state_sync -> snapshot -> blind_fill -> revoke -> 4403 reconnect block", async () => {
    const { httpBase, wsUrl, relay } = await startRealE2Server();

    // 1. Web client requests a 6-digit one-time pairing code over real HTTP.
    const pairRes = await fetch(`${httpBase}${LOCAL_BROWSER_HTTP_PREFIX}/pair`, {
      method: "POST",
      headers: { origin: WEB_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(pairRes.status).toBe(201);
    const { code } = (await pairRes.json()) as { code: string };
    expect(code).toMatch(/^\d{6}$/);

    // 2. E1 (Web Crypto) generates P-256 keypair and performs cookie-less POST /pair/exchange.
    const e1Ecdh = await e1GenerateEcdhKeyPair();
    const exchangeRes = await fetch(`${httpBase}${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
      method: "POST",
      headers: { origin: VALID_EXT_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        code,
        extensionId: VALID_EXT_ID,
        extensionVersion: "0.1.0",
        clientPubKeyJwk: e1Ecdh.publicKeyJwk,
      }),
    });
    expect(exchangeRes.status).toBe(201);
    const pairData = (await exchangeRes.json()) as PairExchangeResponse;
    expect(pairData.sessionId).toBeTruthy();

    // E1 derives K_auth, K_cmd, K_res, K_fill via Web Crypto ECDH + HKDF-SHA256.
    const e1Keys = await e1DeriveSessionKeys(
      e1Ecdh.privateKey,
      pairData.serverPubKeyJwk,
      pairData.sessionId,
    );

    // 3. Connect to real WS endpoint and send E1-signed first-frame auth.
    const ws = new WebSocket(wsUrl, {
      headers: { Origin: VALID_EXT_ORIGIN },
    });
    cleanups.push(() => {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    });
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });

    const authOkPromise = new Promise<WsAuthOkFrame>((resolve, reject) => {
      ws.once("message", (raw) => resolve(JSON.parse(raw.toString("utf8")) as WsAuthOkFrame));
      ws.once("close", (closeCode, reason) =>
        reject(new Error(`Unexpected close ${closeCode}: ${reason.toString("utf8")}`)),
      );
    });
    const authTs = Date.now();
    const authNonce = e1RandomHex(16);
    const authProof = await e1BuildWsAuthProof(e1Keys.kAuth, pairData.sessionId, authTs, authNonce);
    ws.send(
      JSON.stringify({
        type: "auth",
        sessionId: pairData.sessionId,
        timestamp: authTs,
        nonce: authNonce,
        proof: authProof,
      }),
    );

    const authOk = await authOkPromise;
    expect(authOk.type).toBe("auth_ok");
    expect(authOk.sessionId).toBe(pairData.sessionId);

    // 4. E1 sends signed state_sync authorizing https://oa.example.com.
    const stateSync = await e1SignStateSyncFrame(e1Keys.kRes, {
      type: "state_sync",
      sessionId: pairData.sessionId,
      activeOrigin: "https://oa.example.com",
      allowedOrigins: ["https://oa.example.com"],
      pendingWriteConfirm: false,
      ts: Date.now(),
    });
    ws.send(JSON.stringify(stateSync));
    await new Promise((resolve) => setTimeout(resolve, 25));

    const statusRes = await fetch(`${httpBase}${LOCAL_BROWSER_HTTP_PREFIX}/status`, {
      method: "GET",
      headers: { origin: WEB_ORIGIN },
    });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toMatchObject({
      connected: true,
      sessionId: pairData.sessionId,
      activeOrigin: "https://oa.example.com",
      allowedOrigins: ["https://oa.example.com"],
    });

    // Attach E1 real crypto handler for incoming E2 signed commands + revoke frames.
    const secretPlaintext = "Interop!Vault#Secret$2026";
    const capturedWireFrames: string[] = [];
    const decryptedSecrets: string[] = [];
    const revokeFramePromise = new Promise<WsRevokeFrame>((resolve) => {
      ws.on("message", async (raw) => {
        const text = raw.toString("utf8");
        capturedWireFrames.push(text);
        const frame = JSON.parse(text) as WsCommandFrame | WsRevokeFrame;

        if (frame.type === "revoke") {
          resolve(frame);
          return;
        }
        if (frame.type !== "command") return;

        // Verify E2's HMAC-SHA256 command envelope & canonical argsHash using E1 Web Crypto.
        const validSig = await e1VerifyCommandEnvelope(e1Keys.kCmd, frame.envelope, frame.payload);
        expect(validSig).toBe(true);

        if (frame.envelope.action === "local_browser_snapshot") {
          const snapshotData = {
            origin: "https://oa.example.com",
            url: "https://oa.example.com/login",
            title: "OA Sign-In",
            elements: [
              { ref: "e1", tag: "input", role: "textbox", type: "text", label: "账号" },
              { ref: "e2", tag: "input", role: "textbox", type: "password", label: "密码" },
            ],
          };
          const sig = await e1SignResultFramePayload(e1Keys.kRes, {
            sessionId: pairData.sessionId,
            callId: frame.envelope.callId,
            ok: true,
            dataOrError: snapshotData,
          });
          const resultFrame: WsResultFrame = {
            type: "result",
            sessionId: pairData.sessionId,
            callId: frame.envelope.callId,
            ok: true,
            origin: "https://oa.example.com",
            data: snapshotData,
            ts: Date.now(),
            signature: sig,
          };
          ws.send(JSON.stringify(resultFrame));
          return;
        }

        if (frame.envelope.action === "local_browser_blind_fill") {
          // Hard redline: WSS wire frame MUST contain zero plaintext.
          expect(text).not.toContain(secretPlaintext);

          const payload = frame.payload as {
            ref: string;
            expectedOrigin: string;
            fieldKind: "password" | "username";
            ciphertext: string;
            iv: string;
            tag: string;
          };
          const plainBytes = await e1DecryptBlindFillSecret(
            e1Keys.kFill,
            { ciphertext: payload.ciphertext, iv: payload.iv, tag: payload.tag },
            {
              sessionId: frame.envelope.sessionId,
              callId: frame.envelope.callId,
              expectedOrigin: payload.expectedOrigin,
              ref: payload.ref,
            },
          );
          const recovered = e1Utf8Decode(plainBytes);
          plainBytes.fill(0);
          decryptedSecrets.push(recovered);

          const maskedReceipt = {
            ok: true,
            filled: true,
            ref: payload.ref,
            maskedPreview: "••••••",
          };
          const sig = await e1SignResultFramePayload(e1Keys.kRes, {
            sessionId: pairData.sessionId,
            callId: frame.envelope.callId,
            ok: true,
            dataOrError: maskedReceipt,
          });
          const resultFrame: WsResultFrame = {
            type: "result",
            sessionId: pairData.sessionId,
            callId: frame.envelope.callId,
            ok: true,
            origin: payload.expectedOrigin,
            data: maskedReceipt,
            ts: Date.now(),
            signature: sig,
          };
          ws.send(JSON.stringify(resultFrame));
        }
      });
    });

    // 5. E2 dispatches local_browser_snapshot -> E1 verifies signature & replies with signed result.
    const snapDispatched = await relay.dispatch({
      userId: "user-interop-1",
      spaceId: "space-personal-interop-1",
      action: "local_browser_snapshot",
      origin: "*",
      payload: { maxElements: 50 },
    });
    expect(snapDispatched).toMatchObject({
      ok: true,
      sessionId: pairData.sessionId,
      origin: "https://oa.example.com",
      data: {
        title: "OA Sign-In",
      },
    });

    // 6. E2 dispatches local_browser_blind_fill -> E1 verifies 0 wire plaintext, decrypts via K_fill + AAD, returns masked receipt.
    const fillDispatched = await relay.dispatch({
      userId: "user-interop-1",
      spaceId: "space-personal-interop-1",
      action: "local_browser_blind_fill",
      origin: "https://oa.example.com",
      blindFill: {
        ref: "e2",
        expectedOrigin: "https://oa.example.com",
        fieldKind: "password",
        hidden: true,
        plaintext: secretPlaintext,
      },
    });
    expect(fillDispatched).toMatchObject({
      ok: true,
      sessionId: pairData.sessionId,
      origin: "https://oa.example.com",
      data: {
        ok: true,
        filled: true,
        ref: "e2",
        maskedPreview: "••••••",
      },
    });
    expect(decryptedSecrets).toEqual([secretPlaintext]);
    expect(JSON.stringify(fillDispatched)).not.toContain(secretPlaintext);
    expect(capturedWireFrames.some((frame) => frame.includes(secretPlaintext))).toBe(false);

    // 7. Trigger POST /revoke red emergency stop -> E1 receives revoke frame + 4403 close.
    const closePromise = new Promise<{ code: number; reason: string }>((resolve) => {
      ws.once("close", (codeClose, reason) =>
        resolve({ code: codeClose, reason: reason.toString("utf8") }),
      );
    });

    const revokeRes = await fetch(`${httpBase}${LOCAL_BROWSER_HTTP_PREFIX}/revoke`, {
      method: "POST",
      headers: { origin: WEB_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ sessionId: pairData.sessionId, reason: "interop_emergency_stop" }),
    });
    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toEqual({
      revoked: true,
      revokedSessionId: pairData.sessionId,
    });

    const [revokeFrame, closed] = await Promise.all([revokeFramePromise, closePromise]);
    expect(revokeFrame.type).toBe("revoke");
    expect(revokeFrame.sessionId).toBe(pairData.sessionId);
    expect(closed.code).toBe(4403);

    // Subsequent reconnect attempt using E1 auth proof for the revoked session MUST be rejected with 4403 E_EMERGENCY_STOPPED.
    const wsReconnect = new WebSocket(wsUrl, {
      headers: { Origin: VALID_EXT_ORIGIN },
    });
    cleanups.push(() => wsReconnect.terminate());
    await new Promise<void>((resolve, reject) => {
      wsReconnect.once("open", () => resolve());
      wsReconnect.once("error", reject);
    });
    const reconnectClosePromise = new Promise<{ code: number; reason: string }>((resolve) => {
      wsReconnect.once("close", (codeClose, reason) =>
        resolve({ code: codeClose, reason: reason.toString("utf8") }),
      );
    });
    const ts2 = Date.now();
    const nonce2 = e1RandomHex(16);
    const proof2 = await e1BuildWsAuthProof(e1Keys.kAuth, pairData.sessionId, ts2, nonce2);
    wsReconnect.send(
      JSON.stringify({
        type: "auth",
        sessionId: pairData.sessionId,
        timestamp: ts2,
        nonce: nonce2,
        proof: proof2,
      }),
    );
    const reconnectClosed = await reconnectClosePromise;
    expect(reconnectClosed.code).toBe(4403);
    expect(reconnectClosed.reason).toBe(LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED);
  });

  it("verifies E1 Web Crypto revoke-self HMAC proof against E2 POST /revoke-self", async () => {
    const { httpBase, relay } = await startRealE2Server();

    const pairRes = await fetch(`${httpBase}${LOCAL_BROWSER_HTTP_PREFIX}/pair`, {
      method: "POST",
      headers: { origin: WEB_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    const { code } = (await pairRes.json()) as { code: string };

    const e1Ecdh = await e1GenerateEcdhKeyPair();
    const exchangeRes = await fetch(`${httpBase}${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
      method: "POST",
      headers: { origin: VALID_EXT_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        code,
        extensionId: VALID_EXT_ID,
        extensionVersion: "0.1.0",
        clientPubKeyJwk: e1Ecdh.publicKeyJwk,
      }),
    });
    const pairData = (await exchangeRes.json()) as PairExchangeResponse;
    const e1Keys = await e1DeriveSessionKeys(
      e1Ecdh.privateKey,
      pairData.serverPubKeyJwk,
      pairData.sessionId,
    );

    const ts = Date.now();
    const revokeProof = await e1BuildRevokeSelfProof(e1Keys.kAuth, pairData.sessionId, ts);
    const revokeSelfRes = await fetch(`${httpBase}${LOCAL_BROWSER_HTTP_PREFIX}/revoke-self`, {
      method: "POST",
      headers: {
        origin: VALID_EXT_ORIGIN,
        "content-type": "application/json",
        "x-local-browser-session": pairData.sessionId,
        "x-local-browser-proof": revokeProof,
      },
      body: JSON.stringify({
        sessionId: pairData.sessionId,
        timestamp: ts,
        reason: "extension_emergency_stop",
      }),
    });
    expect(revokeSelfRes.status).toBe(204);
    expect(relay.isSessionRevoked(pairData.sessionId)).toBe(true);
  });
});
