import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { upgrade } from "../stage-a-composition/upgrade.js";
import type {
  PairExchangeResponse,
  WsAuthOkFrame,
  WsCommandFrame,
  WsResultFrame,
  WsRevokeFrame,
} from "./index.js";
import {
  buildRevokeSelfProof,
  buildWsAuthProof,
  createLocalBrowserWsHandler,
  decryptBlindFillSecret,
  deriveServerSessionKeys,
  generateServerEcdhKeyPair,
  LOCAL_BROWSER_ERROR_CODES,
  LOCAL_BROWSER_HTTP_PREFIX,
  LOCAL_BROWSER_INTERNAL_DISPATCH_PATH,
  LOCAL_BROWSER_WS_PATH,
  LocalBrowserRelayRegistry,
  localBrowserForwardSecret,
  mountLocalBrowserInternalRoutes,
  mountLocalBrowserRoutes,
  signResultFramePayload,
  signStateSyncFrame,
  verifyCommandEnvelope,
} from "./index.js";

const VALID_EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
const VALID_EXT_ORIGIN = `chrome-extension://${VALID_EXT_ID}`;
const OTHER_EXT_ID = "ponmlkjihgfedcbaponmlkjihgfedcba";
const OTHER_EXT_ORIGIN = `chrome-extension://${OTHER_EXT_ID}`;
const WEB_ORIGIN = "https://app.torchling.test";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    await fn?.();
  }
});

function createMockPrisma(personalVaultAllowed = true) {
  return {
    $queryRaw: vi.fn(async () => [{ allowed: personalVaultAllowed }]),
    spaceSettingOverride: { findFirst: vi.fn(async () => null) },
  } as unknown as Pick<PrismaClient, "spaceSettingOverride" | "$queryRaw">;
}

function createTestApp(options?: {
  personalVaultAllowed?: boolean;
  userId?: string;
  spaceId?: string;
  webSessionId?: string;
  allowedExtensionIds?: ReadonlySet<string> | null;
  now?: () => number;
  verifyWebSession?: (userId: string, webSessionId: string) => Promise<boolean>;
  forwardSecret?: string;
}) {
  const relay = new LocalBrowserRelayRegistry({
    now: options?.now,
    verifyWebSession: options?.verifyWebSession,
    disableSweepTimer: true,
  });
  cleanups.push(() => relay.dispose());

  const app = new Hono();
  const prisma = createMockPrisma(options?.personalVaultAllowed ?? true);
  const forwardSecret =
    options?.forwardSecret ?? localBrowserForwardSecret("test-encryption-key-for-local-browser");

  mountLocalBrowserRoutes(app, {
    prisma,
    relay,
    allowedExtensionIds: options?.allowedExtensionIds,
    session: async () => ({
      sessionId: options?.webSessionId ?? "web-sess-1",
      actor: {
        userId: options?.userId ?? "user-1",
        spaceId: options?.spaceId ?? "space-personal-1",
      },
    }),
  });
  mountLocalBrowserInternalRoutes(app, { relay, forwardSecret });

  return { app, relay, prisma, forwardSecret };
}

async function startWsServer(
  relay: LocalBrowserRelayRegistry,
  options?: {
    allowedExtensionIds?: ReadonlySet<string> | null;
    authTimeoutMs?: number;
    viaStageAUpgrade?: boolean;
  },
) {
  const wsHandler = createLocalBrowserWsHandler({
    relay,
    allowedExtensionIds: options?.allowedExtensionIds,
    authTimeoutMs: options?.authTimeoutMs ?? 5_000,
    heartbeatMs: 20_000,
  });
  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  const onUpgrade = options?.viaStageAUpgrade
    ? upgrade(undefined, undefined, undefined, wsHandler.handleUpgrade)
    : wsHandler.handleUpgrade;
  server.on("upgrade", onUpgrade);

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  cleanups.push(async () => {
    wsHandler.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { port, wsHandler };
}

async function rawUpgradeStatus(
  port: number,
  path: string,
  headers: Record<string, string> = {},
): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1",
      port,
      path,
      method: "GET",
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        ...headers,
      },
    });
    req.on("response", (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve(res.statusCode ?? 101);
    });
    req.on("error", reject);
    req.end();
  });
}

async function pairAndConnectWs(
  app: Hono,
  port: number,
  options?: { extId?: string; activeOrigin?: string },
) {
  const extId = options?.extId ?? VALID_EXT_ID;
  const extOrigin = `chrome-extension://${extId}`;

  const pairRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair`, {
    method: "POST",
    headers: { origin: WEB_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(pairRes.status).toBe(201);
  const { code } = (await pairRes.json()) as { code: string };

  const clientEcdh = generateServerEcdhKeyPair();
  const exRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
    method: "POST",
    headers: { origin: extOrigin, "content-type": "application/json" },
    body: JSON.stringify({
      code,
      extensionId: extId,
      extensionVersion: "0.1.0",
      clientPubKeyJwk: clientEcdh.publicKeyJwk,
    }),
  });
  expect(exRes.status).toBe(201);
  const pairData = (await exRes.json()) as PairExchangeResponse;
  const clientKeys = deriveServerSessionKeys(
    clientEcdh.privateKey,
    pairData.serverPubKeyJwk,
    pairData.sessionId,
  );

  const ws = new WebSocket(`ws://127.0.0.1:${port}${LOCAL_BROWSER_WS_PATH}`, {
    headers: { Origin: extOrigin },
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

  const ts = Date.now();
  const nonce = randomBytes(16).toString("hex");
  const authOkPromise = new Promise<WsAuthOkFrame>((resolve, reject) => {
    ws.once("message", (raw) => resolve(JSON.parse(raw.toString("utf8")) as WsAuthOkFrame));
    ws.once("close", (codeClose, reason) =>
      reject(new Error(`Unexpected close ${codeClose}: ${reason.toString("utf8")}`)),
    );
  });
  ws.send(
    JSON.stringify({
      type: "auth",
      sessionId: pairData.sessionId,
      timestamp: ts,
      nonce,
      proof: buildWsAuthProof(clientKeys.kAuth, pairData.sessionId, ts, nonce),
    }),
  );
  const authOk = await authOkPromise;
  expect(authOk.type).toBe("auth_ok");
  expect(authOk.sessionId).toBe(pairData.sessionId);

  if (options?.activeOrigin) {
    const stateSync = signStateSyncFrame(clientKeys.kRes, {
      type: "state_sync",
      sessionId: pairData.sessionId,
      activeOrigin: options.activeOrigin,
      allowedOrigins: [options.activeOrigin],
      pendingWriteConfirm: false,
      ts: Date.now(),
    });
    ws.send(JSON.stringify(stateSync));
    // Give event loop a tick to process state_sync
    await new Promise((r) => setTimeout(r, 20));
  }

  return { ws, sessionId: pairData.sessionId, clientKeys };
}

describe("Item #951 E2 — Server 0-SQL WSS Relay & Red-Team Suite (RT-10/12/13/14/15)", () => {
  it("RT-10: encrypts blind-fill payload with K_fill AES-256-GCM (AAD bound) with 0 plaintext in WSS wire frames", async () => {
    const { app, relay } = createTestApp();
    const { port } = await startWsServer(relay);
    const { ws, sessionId, clientKeys } = await pairAndConnectWs(app, port, {
      activeOrigin: "https://oa.example.com",
    });

    const secretPlaintext = "TopSecret#VaultPass!2026";
    const wireFrames: string[] = [];

    ws.on("message", (raw) => {
      const text = raw.toString("utf8");
      wireFrames.push(text);
      const frame = JSON.parse(text) as WsCommandFrame;
      if (frame.type !== "command") return;

      // Verify HMAC-SHA256 envelope & argsHash on extension side.
      expect(verifyCommandEnvelope(clientKeys.kCmd, frame.envelope, frame.payload)).toBe(true);
      expect(frame.envelope.expiresAt - frame.envelope.issuedAt).toBeLessThanOrEqual(30_000);

      // Verify plaintext NEVER appears anywhere in the raw WSS frame.
      expect(text).not.toContain(secretPlaintext);

      // Extension decrypts ciphertext using K_fill + AAD(sessionId|callId|expectedOrigin|ref).
      const payload = frame.payload as {
        ref: string;
        expectedOrigin: string;
        fieldKind: string;
        ciphertext: string;
        iv: string;
        tag: string;
      };
      const decrypted = decryptBlindFillSecret(
        clientKeys.kFill,
        { ciphertext: payload.ciphertext, iv: payload.iv, tag: payload.tag },
        {
          sessionId: frame.envelope.sessionId,
          callId: frame.envelope.callId,
          expectedOrigin: payload.expectedOrigin,
          ref: payload.ref,
        },
      );
      expect(decrypted.toString("utf8")).toBe(secretPlaintext);

      // Reply with signed masked result (0 plaintext).
      const data = { ok: true, filled: true, ref: payload.ref, maskedPreview: "••••••" };
      const resultFrame: WsResultFrame = {
        type: "result",
        sessionId,
        callId: frame.envelope.callId,
        ok: true,
        origin: payload.expectedOrigin,
        data,
        ts: Date.now(),
        signature: signResultFramePayload(clientKeys.kRes, {
          sessionId,
          callId: frame.envelope.callId,
          ok: true,
          dataOrError: data,
        }),
      };
      ws.send(JSON.stringify(resultFrame));
    });

    const dispatched = await relay.dispatch({
      userId: "user-1",
      spaceId: "space-personal-1",
      action: "local_browser_blind_fill",
      origin: "https://oa.example.com",
      blindFill: {
        ref: "e12",
        expectedOrigin: "https://oa.example.com",
        fieldKind: "password",
        hidden: true,
        plaintext: secretPlaintext,
      },
    });

    expect(dispatched.ok).toBe(true);
    expect(wireFrames).toHaveLength(1);
    expect(JSON.stringify(dispatched)).not.toContain(secretPlaintext);
  });

  it("RT-12: 100ms atomic emergency stop aborts in-flight calls, revokes session, and rejects all reconnects/commands with E_EMERGENCY_STOPPED", async () => {
    const { app, relay } = createTestApp();
    const { port } = await startWsServer(relay);
    const { ws, sessionId, clientKeys } = await pairAndConnectWs(app, port, {
      activeOrigin: "https://feishu.cn",
    });

    const revokeFramePromise = new Promise<WsRevokeFrame>((resolve) => {
      ws.on("message", (raw) => {
        const frame = JSON.parse(raw.toString("utf8")) as { type: string };
        if (frame.type === "revoke") resolve(frame as WsRevokeFrame);
      });
    });
    const closePromise = new Promise<{ code: number; reason: string }>((resolve) => {
      ws.once("close", (code, reason) => resolve({ code, reason: reason.toString("utf8") }));
    });

    // Start an in-flight write call (extension intentionally does not reply yet).
    const inFlightPromise = relay.dispatch({
      userId: "user-1",
      spaceId: "space-personal-1",
      action: "local_browser_act",
      origin: "https://feishu.cn",
      payload: { actions: [{ kind: "click", ref: "e14" }] },
    });

    // Trigger Web-side red emergency stop and measure wall latency.
    const started = performance.now();
    const revokeRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/revoke`, {
      method: "POST",
      headers: { origin: WEB_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ sessionId, reason: "user_emergency_stop" }),
    });
    const inFlightResult = await inFlightPromise;
    const elapsedMs = performance.now() - started;

    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toEqual({ revoked: true, revokedSessionId: sessionId });
    expect(elapsedMs).toBeLessThan(100);
    expect(inFlightResult).toMatchObject({
      ok: false,
      error: { code: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED },
    });

    const [revokeFrame, closed] = await Promise.all([revokeFramePromise, closePromise]);
    expect(revokeFrame.sessionId).toBe(sessionId);
    expect(closed.code).toBe(4403);
    expect(relay.isSessionRevoked(sessionId)).toBe(true);

    // Subsequent command for revoked sessionId or user/space returns E_EMERGENCY_STOPPED.
    const afterCmd = await relay.dispatch({
      userId: "user-1",
      spaceId: "space-personal-1",
      sessionId,
      action: "local_browser_snapshot",
      origin: "*",
    });
    expect(afterCmd).toMatchObject({
      ok: false,
      error: { code: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED },
    });

    // Subsequent WS reconnect attempt with same revoked sessionId is closed 4403 E_EMERGENCY_STOPPED.
    const wsReconnect = new WebSocket(`ws://127.0.0.1:${port}${LOCAL_BROWSER_WS_PATH}`, {
      headers: { Origin: VALID_EXT_ORIGIN },
    });
    cleanups.push(() => wsReconnect.terminate());
    await new Promise<void>((resolve) => wsReconnect.once("open", () => resolve()));
    const reconnectClose = new Promise<{ code: number; reason: string }>((resolve) => {
      wsReconnect.once("close", (code, reason) =>
        resolve({ code, reason: reason.toString("utf8") }),
      );
    });
    const ts = Date.now();
    const nonce = randomBytes(16).toString("hex");
    wsReconnect.send(
      JSON.stringify({
        type: "auth",
        sessionId,
        timestamp: ts,
        nonce,
        proof: buildWsAuthProof(clientKeys.kAuth, sessionId, ts, nonce),
      }),
    );
    const closedAgain = await reconnectClose;
    expect(closedAgain.code).toBe(4403);
    expect(closedAgain.reason).toBe(LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED);
  });

  it("RT-12b: extension revoke-self keepalive fallback verifies HMAC proof and revokes session", async () => {
    const { app, relay } = createTestApp();
    const { port } = await startWsServer(relay);
    const { sessionId, clientKeys } = await pairAndConnectWs(app, port);

    const ts = Date.now();
    // Invalid proof -> 401
    const badRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/revoke-self`, {
      method: "POST",
      headers: {
        origin: VALID_EXT_ORIGIN,
        "content-type": "application/json",
        "x-local-browser-session": sessionId,
        "x-local-browser-proof": "invalid-proof",
      },
      body: JSON.stringify({ sessionId, timestamp: ts, reason: "extension_emergency_stop" }),
    });
    expect(badRes.status).toBe(401);
    expect(relay.isSessionRevoked(sessionId)).toBe(false);

    // Valid HMAC proof -> 204 & permanently revoked
    const proof = buildRevokeSelfProof(clientKeys.kAuth, sessionId, ts);
    const okRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/revoke-self`, {
      method: "POST",
      headers: {
        origin: VALID_EXT_ORIGIN,
        "content-type": "application/json",
        "x-local-browser-session": sessionId,
        "x-local-browser-proof": proof,
      },
      body: JSON.stringify({ sessionId, timestamp: ts, reason: "extension_emergency_stop" }),
    });
    expect(okRes.status).toBe(204);
    expect(relay.isSessionRevoked(sessionId)).toBe(true);
  });

  it("RT-13: rejects non-personal space / shared space / project space / public bot HTTP endpoints with 403 E_SPACE_FORBIDDEN", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org-company");
    const { app, relay } = createTestApp({ personalVaultAllowed: false });

    const statusRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/status`, {
      method: "GET",
      headers: { origin: WEB_ORIGIN },
    });
    expect(statusRes.status).toBe(403);
    expect(await statusRes.json()).toMatchObject({
      code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
    });

    const pairRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair`, {
      method: "POST",
      headers: { origin: WEB_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(pairRes.status).toBe(403);
    expect(await pairRes.json()).toMatchObject({
      code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
    });

    const revokeRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/revoke`, {
      method: "POST",
      headers: { origin: WEB_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(revokeRes.status).toBe(403);
    expect(await revokeRes.json()).toMatchObject({
      code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
    });

    // Cross-space session ownership check on dispatch
    const personalApp = createTestApp({ personalVaultAllowed: true, spaceId: "space-a" });
    const { port } = await startWsServer(personalApp.relay);
    await pairAndConnectWs(personalApp.app, port);
    const crossSpace = await personalApp.relay.dispatch({
      userId: "user-1",
      spaceId: "space-b",
      action: "local_browser_snapshot",
      origin: "*",
    });
    expect(crossSpace).toMatchObject({
      ok: false,
      error: { code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN },
    });
    expect(relay.getStatus({ userId: "user-1", spaceId: "space-personal-1" }).connected).toBe(
      false,
    );
  });

  it("RT-14: burns pairing code after 3 wrong guesses, rejects replay after 1 valid use, and enforces 429 IP rate limit", async () => {
    let clock = 1_766_700_000_000;
    const { app } = createTestApp({ now: () => clock });
    const clientEcdh = generateServerEcdhKeyPair();

    // 1) Generate code, submit 3 wrong codes -> 4th attempt with the RIGHT code must fail (burned)
    const pair1 = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair`, {
      method: "POST",
      headers: { origin: WEB_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(pair1.status).toBe(201);
    const { code: realCode1 } = (await pair1.json()) as { code: string };
    const wrongCode = realCode1 === "000000" ? "111111" : "000000";

    for (let i = 0; i < 3; i += 1) {
      const res = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
        method: "POST",
        headers: { origin: VALID_EXT_ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({
          code: wrongCode,
          extensionId: VALID_EXT_ID,
          extensionVersion: "0.1.0",
          clientPubKeyJwk: clientEcdh.publicKeyJwk,
        }),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        code: LOCAL_BROWSER_ERROR_CODES.PAIR_INVALID_OR_EXPIRED,
      });
    }

    // 4th attempt with the real code must be rejected because 3 wrong attempts burned it.
    const burnedRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
      method: "POST",
      headers: { origin: VALID_EXT_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        code: realCode1,
        extensionId: VALID_EXT_ID,
        extensionVersion: "0.1.0",
        clientPubKeyJwk: clientEcdh.publicKeyJwk,
      }),
    });
    expect(burnedRes.status).toBe(400);
    expect(await burnedRes.json()).toMatchObject({
      code: LOCAL_BROWSER_ERROR_CODES.PAIR_INVALID_OR_EXPIRED,
    });

    // 5th attempt still under IP cap (400), 6th attempt within 60s hits 429 E_PAIR_RATE_LIMITED!
    const fifth = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
      method: "POST",
      headers: { origin: VALID_EXT_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        code: wrongCode,
        extensionId: VALID_EXT_ID,
        extensionVersion: "0.1.0",
        clientPubKeyJwk: clientEcdh.publicKeyJwk,
      }),
    });
    expect(fifth.status).toBe(400);

    const sixth = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
      method: "POST",
      headers: { origin: VALID_EXT_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        code: wrongCode,
        extensionId: VALID_EXT_ID,
        extensionVersion: "0.1.0",
        clientPubKeyJwk: clientEcdh.publicKeyJwk,
      }),
    });
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get("retry-after")).toBeTruthy();
    expect(await sixth.json()).toMatchObject({
      code: LOCAL_BROWSER_ERROR_CODES.PAIR_RATE_LIMITED,
    });

    // Advance clock past 60s window -> test one-time consume + replay rejection.
    clock += 61_000;
    const pair2 = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair`, {
      method: "POST",
      headers: { origin: WEB_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    const { code: realCode2 } = (await pair2.json()) as { code: string };

    const firstUse = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
      method: "POST",
      headers: { origin: VALID_EXT_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        code: realCode2,
        extensionId: VALID_EXT_ID,
        extensionVersion: "0.1.0",
        clientPubKeyJwk: clientEcdh.publicKeyJwk,
      }),
    });
    expect(firstUse.status).toBe(201);

    const replay = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
      method: "POST",
      headers: { origin: VALID_EXT_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        code: realCode2,
        extensionId: VALID_EXT_ID,
        extensionVersion: "0.1.0",
        clientPubKeyJwk: clientEcdh.publicKeyJwk,
      }),
    });
    expect(replay.status).toBe(400);
    expect(await replay.json()).toMatchObject({
      code: LOCAL_BROWSER_ERROR_CODES.PAIR_INVALID_OR_EXPIRED,
    });
  });

  it("RT-15: blocks bad Origin (403), Cookie on /pair/exchange & /revoke-self (400), extension allowlist violations (403), and WS query strings (400)", async () => {
    const allowedIds = new Set([VALID_EXT_ID]);
    const { app, relay } = createTestApp({ allowedExtensionIds: allowedIds });
    const { port } = await startWsServer(relay, {
      allowedExtensionIds: allowedIds,
      viaStageAUpgrade: true,
      authTimeoutMs: 120,
    });
    const clientEcdh = generateServerEcdhKeyPair();

    // 1. Bad Origin on /pair/exchange -> 403
    const evilOriginRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
      method: "POST",
      headers: { origin: "https://evil.com", "content-type": "application/json" },
      body: JSON.stringify({
        code: "123456",
        extensionId: VALID_EXT_ID,
        extensionVersion: "0.1.0",
        clientPubKeyJwk: clientEcdh.publicKeyJwk,
      }),
    });
    expect(evilOriginRes.status).toBe(403);

    // 2. Non-allowlisted chrome-extension:// ID -> 403
    const unlistedExtRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
      method: "POST",
      headers: { origin: OTHER_EXT_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        code: "123456",
        extensionId: OTHER_EXT_ID,
        extensionVersion: "0.1.0",
        clientPubKeyJwk: clientEcdh.publicKeyJwk,
      }),
    });
    expect(unlistedExtRes.status).toBe(403);

    // 3. Cookie header on /pair/exchange -> 400 rejected
    const cookieExchangeRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, {
      method: "POST",
      headers: {
        origin: VALID_EXT_ORIGIN,
        cookie: "session=stolen",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        code: "123456",
        extensionId: VALID_EXT_ID,
        extensionVersion: "0.1.0",
        clientPubKeyJwk: clientEcdh.publicKeyJwk,
      }),
    });
    expect(cookieExchangeRes.status).toBe(400);

    // 4. Cookie header on /revoke-self -> 400 rejected
    const cookieRevokeRes = await app.request(`${LOCAL_BROWSER_HTTP_PREFIX}/revoke-self`, {
      method: "POST",
      headers: {
        origin: VALID_EXT_ORIGIN,
        cookie: "session=stolen",
        "content-type": "application/json",
      },
      body: JSON.stringify({ sessionId: "lbs_1", timestamp: Date.now() }),
    });
    expect(cookieRevokeRes.status).toBe(400);

    // 5. WS upgrade with Query String (?token=abc) -> 400 rejected!
    const queryStatus = await rawUpgradeStatus(port, `${LOCAL_BROWSER_WS_PATH}?token=abc`, {
      Origin: VALID_EXT_ORIGIN,
    });
    expect(queryStatus).toBe(400);

    // 6. WS upgrade with bad Origin -> 403 rejected!
    const badWsOrigin = await rawUpgradeStatus(port, LOCAL_BROWSER_WS_PATH, {
      Origin: "https://evil.com",
    });
    expect(badWsOrigin).toBe(403);

    // 7. WS upgrade with Cookie -> 400 rejected!
    const cookieWs = await rawUpgradeStatus(port, LOCAL_BROWSER_WS_PATH, {
      Origin: VALID_EXT_ORIGIN,
      Cookie: "session=abc",
    });
    expect(cookieWs).toBe(400);

    // 8. WS upgrade that fails to send first-frame auth within timeout -> closed 1008 auth_timeout
    const idleWs = new WebSocket(`ws://127.0.0.1:${port}${LOCAL_BROWSER_WS_PATH}`, {
      headers: { Origin: VALID_EXT_ORIGIN },
    });
    cleanups.push(() => idleWs.terminate());
    const timeoutClose = await new Promise<{ code: number; reason: string }>((resolve) => {
      idleWs.once("close", (code, reason) => resolve({ code, reason: reason.toString("utf8") }));
    });
    expect(timeoutClose.code).toBe(1008);
    expect(timeoutClose.reason).toBe("auth_timeout");
  });

  it("internal dispatch route enforces HMAC forward secret and forwards status/commands with 0 SQL", async () => {
    const { app, relay, forwardSecret } = createTestApp();
    const { port } = await startWsServer(relay);
    const { ws, sessionId, clientKeys } = await pairAndConnectWs(app, port, {
      activeOrigin: "https://docs.example.com",
    });

    // Unauthenticated internal dispatch -> 401
    const unauth = await app.request(LOCAL_BROWSER_INTERNAL_DISPATCH_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "status", userId: "user-1", spaceId: "space-personal-1" }),
    });
    expect(unauth.status).toBe(401);

    // Authenticated status query -> 200 connected
    const statusRes = await app.request(LOCAL_BROWSER_INTERNAL_DISPATCH_PATH, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${forwardSecret}`,
      },
      body: JSON.stringify({ op: "status", userId: "user-1", spaceId: "space-personal-1" }),
    });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toMatchObject({
      connected: true,
      sessionId,
      activeOrigin: "https://docs.example.com",
    });

    // Authenticated command dispatch -> round-trips through WSS relay
    ws.on("message", (raw) => {
      const frame = JSON.parse(raw.toString("utf8")) as WsCommandFrame;
      if (frame.type !== "command") return;
      const data = { origin: "https://docs.example.com", title: "Spec", elements: [] };
      const reply: WsResultFrame = {
        type: "result",
        sessionId,
        callId: frame.envelope.callId,
        ok: true,
        origin: "https://docs.example.com",
        data,
        ts: Date.now(),
        signature: signResultFramePayload(clientKeys.kRes, {
          sessionId,
          callId: frame.envelope.callId,
          ok: true,
          dataOrError: data,
        }),
      };
      ws.send(JSON.stringify(reply));
    });

    const cmdRes = await app.request(LOCAL_BROWSER_INTERNAL_DISPATCH_PATH, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${forwardSecret}`,
      },
      body: JSON.stringify({
        op: "dispatch",
        userId: "user-1",
        spaceId: "space-personal-1",
        action: "local_browser_snapshot",
        origin: "*",
        payload: { maxElements: 50 },
      }),
    });
    expect(cmdRes.status).toBe(200);
    expect(await cmdRes.json()).toMatchObject({
      ok: true,
      sessionId,
      origin: "https://docs.example.com",
      data: { title: "Spec" },
    });
  });
});
