import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  ConnectorRedirectError,
  callRemoteMcpTool,
  createConnectorRuntime,
  RemoteMcpSessionCache,
  runRuntimeEnvFromProcess,
} from "@rakazo/adapters";
import type { FilePointerTokenClaims } from "@rakazo/adapters/dual-mode";
import {
  connectorTool,
  containsInternalCodeLeak,
  createDirectionBAssertionProvider,
  DIRECTION_A_AUD,
  DIRECTION_B_AUD,
  fetchVerifiedFilePointer,
  InMemoryDualModeBindingStore,
  issueFilePointer,
  prepareDualModeToolCall,
  processDualModeToolResult,
  signDirectionBAssertion,
  verifyDirectionBAssertion,
} from "@rakazo/adapters/dual-mode";
import { signatureBytes } from "@rakazo/adapters/external-ai-org";
import type { InboundEvent } from "@rakazo/contracts/dual-mode";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mountTorchlingPlatform } from "../../torchling/mount.js";
import type { DualModeBindingUpdateNotification, DualModeSessionActor } from "./mount.js";
import { createPublicKeyResolverFromMap, mountDualModeRoutes } from "./mount.js";

/**
 * 100% Local Loopback (127.0.0.1) End-to-End Red-Team Harness (RT-01 ~ RT-15)
 *
 * Strictly zero external network calls, zero NexusOne staging probes, zero real secrets.
 * All Ed25519 keys are ephemeral in-memory keys generated dynamically per test run.
 */

const MOCK_MCP_HOST = "mock-nexusone.example.test";
const MOCK_MCP_ORIGIN = `https://${MOCK_MCP_HOST}`;
const MOCK_MCP_ENDPOINT = `${MOCK_MCP_ORIGIN}/mcp`;
const MOCK_REDIRECT_ENDPOINT = `${MOCK_MCP_ORIGIN}/mcp-redirect`;
const MOCK_OTHER_HOST = "evil-other.example.test";
const MOCK_OTHER_ORIGIN = `https://${MOCK_OTHER_HOST}`;
const TORCHLING_HOST_ORIGIN = "https://torchling.example.test";

const PUBLIC_DNS_RESOLVER = async () => [{ address: "203.0.113.42", family: 4 as const }];

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function readNodeRequestBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function startNodeServer(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void,
): Promise<{ server: Server; port: number; baseUrl: string }> {
  const server = createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((error: unknown) => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: false, error: String(error) }));
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return {
    server,
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

async function closeNodeServer(server: Server | undefined): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

/**
 * Serves a Hono app over real loopback TCP (127.0.0.1:<randomPort>).
 */
function serveHonoOnLoopback(
  app: Hono,
): Promise<{ server: Server; port: number; baseUrl: string }> {
  return startNodeServer(async (req, res) => {
    const host = req.headers.host ?? "127.0.0.1";
    const url = `http://${host}${req.url ?? "/"}`;
    const body =
      req.method === "GET" || req.method === "HEAD" ? undefined : await readNodeRequestBody(req);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) headers.append(name, item);
      } else {
        headers.set(name, value);
      }
    }
    const webRequest = new Request(url, {
      method: req.method ?? "GET",
      headers,
      body: body && body.byteLength > 0 ? new Uint8Array(body) : undefined,
    });
    const webResponse = await app.fetch(webRequest);
    res.statusCode = webResponse.status;
    webResponse.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const responseBytes = Buffer.from(await webResponse.arrayBuffer());
    res.end(responseBytes);
  });
}

describe("Item #1017 P0-Final: 100% Local Loopback Mock E2E Red-Team Suite (RT-01 ~ RT-15)", () => {
  // Dynamic ephemeral Ed25519 keys generated only in memory for this test run.
  const torchlingKeyPair = generateKeyPairSync("ed25519");
  const nexusOneKeyPair = generateKeyPairSync("ed25519");
  const attackerKeyPair = generateKeyPairSync("ed25519");

  const torchlingSigner = { kid: "torchling-ed25519-k1", key: torchlingKeyPair.privateKey };
  const nexusOneKid = "nexusone-ed25519-k1";

  // Live servers
  let mockMcpServer: Server | undefined;
  let mockMcpBaseUrl = "";
  let mockOtherServer: Server | undefined;
  let mockOtherBaseUrl = "";
  let torchlingApiServer: Server | undefined;
  let torchlingApiBaseUrl = "";

  // Shared state for live servers
  const bindingStore = new InMemoryDualModeBindingStore();
  const inboundNotifications: DualModeBindingUpdateNotification[] = [];
  const filePointerAccessLogs: string[] = [];
  let activeSnapshotActor: DualModeSessionActor | null = null;
  let currentAclEpoch = 3;
  let fileStorageReadCount = 0;

  const storedFiles = new Map<string, { bytes: Uint8Array; fileName: string }>();

  // Mock NexusOne MCP Server telemetry
  const mcpTelemetry = {
    verifiedJtis: new Set<string>(),
    receivedTokens: [] as string[],
    receivedAuthHeadersOnOtherOrigin: [] as Array<string | undefined>,
    activeSessions: new Map<string, { userId: string; aclEpoch: number }>(),
    deletedSessions: [] as string[],
    initializedSessions: [] as string[],
    toolCalls: [] as Array<{ sessionId: string; tool: string; args: Record<string, unknown> }>,
    sessionCounter: 0,
  };

  function signNexusInboundEvent(
    pathname: string,
    body: unknown,
    options: {
      eventId?: string;
      keyId?: string;
      timestampSec?: number;
      privateKey?: typeof nexusOneKeyPair.privateKey;
    } = {},
  ): { headers: Record<string, string>; rawBody: string; eventId: string } {
    const eventId = options.eventId ?? randomUUID();
    const keyId = options.keyId ?? nexusOneKid;
    const timestamp = String(options.timestampSec ?? Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify(body);
    const bytes = Buffer.from(rawBody, "utf8");
    const sig = sign(
      null,
      signatureBytes(pathname, timestamp, eventId, bytes),
      options.privateKey ?? nexusOneKeyPair.privateKey,
    ).toString("base64url");
    return {
      eventId,
      rawBody,
      headers: {
        "Content-Type": "application/json",
        "X-Nexus-Key-Id": keyId,
        "X-Nexus-Timestamp": timestamp,
        "X-Nexus-Signature": `ed25519=${sig}`,
        "Idempotency-Key": eventId,
      },
    };
  }

  /**
   * Maps logical HTTPS test hosts to our live 127.0.0.1 loopback TCP servers while preserving
   * exact HTTP method, headers, body, and `redirect: "manual"` semantics.
   */
  const loopbackHttpsFetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    const parsed = new URL(req.url);
    let targetBase: string | undefined;
    if (parsed.hostname === MOCK_MCP_HOST) {
      targetBase = mockMcpBaseUrl;
    } else if (parsed.hostname === MOCK_OTHER_HOST) {
      targetBase = mockOtherBaseUrl;
    } else if (parsed.hostname === "media.torchling.example.test") {
      targetBase = torchlingApiBaseUrl;
    }
    if (!targetBase) {
      throw new Error(`Unexpected outbound host in local mock test: ${parsed.hostname}`);
    }
    const targetUrl = `${targetBase}${parsed.pathname}${parsed.search}`;
    const body =
      req.method === "GET" || req.method === "HEAD"
        ? undefined
        : Buffer.from(await req.arrayBuffer());
    return globalThis.fetch(targetUrl, {
      method: req.method,
      headers: req.headers,
      body,
      redirect: init?.redirect ?? "manual",
      signal: init?.signal ?? req.signal,
    });
  };

  beforeAll(async () => {
    // 1. Start live Torchling Dual-Mode API Server on 127.0.0.1:<random>
    const torchlingApp = new Hono();
    mountDualModeRoutes(torchlingApp, {
      filePointerDownload: {
        verifier: {
          alg: "EdDSA",
          publicKeyForKid: (kid) =>
            kid === torchlingSigner.kid ? torchlingKeyPair.publicKey : undefined,
        },
        resolveAclEpoch: async () => currentAclEpoch,
        readContent: async (claims: FilePointerTokenClaims) => {
          fileStorageReadCount += 1;
          return storedFiles.get(claims.resourceId) ?? null;
        },
        onAccess: (redactedPath) => {
          filePointerAccessLogs.push(redactedPath);
        },
      },
      inboundEvents: {
        bindingStore,
        resolvePublicKey: createPublicKeyResolverFromMap({
          [nexusOneKid]: nexusOneKeyPair.publicKey,
        }),
        onBindingUpdated: (notification) => {
          inboundNotifications.push(notification);
        },
      },
      snapshot: {
        bindingStore,
        sessionFor: async () => (activeSnapshotActor ? { actor: activeSnapshotActor } : null),
      },
    });
    const apiStarted = await serveHonoOnLoopback(torchlingApp);
    torchlingApiServer = apiStarted.server;
    torchlingApiBaseUrl = apiStarted.baseUrl;

    // 2. Start live secondary cross-origin server on 127.0.0.1:<random>
    const otherStarted = await startNodeServer((req, res) => {
      mcpTelemetry.receivedAuthHeadersOnOtherOrigin.push(req.headers.authorization);
      res.statusCode = 200;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true }));
    });
    mockOtherServer = otherStarted.server;
    mockOtherBaseUrl = otherStarted.baseUrl;

    // 3. Start live Mock NexusOne Dual-Mode MCP Server on 127.0.0.1:<random>
    const mcpStarted = await startNodeServer(async (req, res) => {
      const urlPath = (req.url ?? "/").split("?")[0] ?? "/";

      // RT-03 redirect trap endpoint
      if (urlPath === "/mcp-redirect") {
        res.statusCode = 302;
        res.setHeader("location", `${MOCK_OTHER_ORIGIN}/steal-auth`);
        res.end();
        return;
      }

      if (urlPath !== "/mcp") {
        res.statusCode = 404;
        res.end();
        return;
      }

      // Live Direction B Ed25519 JWT verification on every request
      const authHeader = req.headers.authorization;
      if (!authHeader?.startsWith("Bearer ")) {
        res.statusCode = 401;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: false, code: "JWT_INVALID" }));
        return;
      }
      const token = authHeader.slice("Bearer ".length).trim();
      const verified = verifyDirectionBAssertion(token, (kid) =>
        kid === torchlingSigner.kid ? torchlingKeyPair.publicKey : undefined,
      );
      if (!verified.ok) {
        res.statusCode = 401;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: false, code: "JWT_INVALID", issues: verified.issues }));
        return;
      }
      mcpTelemetry.receivedTokens.push(token);
      mcpTelemetry.verifiedJtis.add(verified.value.claims.jti);

      const sessionId = req.headers["mcp-session-id"] as string | undefined;

      if (req.method === "GET") {
        res.statusCode = 405;
        res.end();
        return;
      }

      if (req.method === "DELETE") {
        if (sessionId) {
          mcpTelemetry.deletedSessions.push(sessionId);
          mcpTelemetry.activeSessions.delete(sessionId);
        }
        res.statusCode = 202;
        res.end();
        return;
      }

      if (req.method !== "POST") {
        res.statusCode = 405;
        res.end();
        return;
      }

      const raw = await readNodeRequestBody(req);
      const rpc = JSON.parse(raw.toString("utf8")) as {
        id?: number;
        method?: string;
        params?: { name?: string; arguments?: Record<string, unknown> };
      };

      const sendJsonRpc = (
        payload: Record<string, unknown>,
        extraHeaders?: Record<string, string>,
      ) => {
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        if (extraHeaders) {
          for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
        }
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, ...payload }));
      };

      if (rpc.method === "initialize") {
        mcpTelemetry.sessionCounter += 1;
        const newSessionId = `mock-nx-session-${mcpTelemetry.sessionCounter}`;
        mcpTelemetry.activeSessions.set(newSessionId, {
          userId: verified.value.claims.sub,
          aclEpoch: verified.value.claims.acl_epoch,
        });
        mcpTelemetry.initializedSessions.push(newSessionId);
        sendJsonRpc(
          {
            result: {
              protocolVersion: "2025-11-25",
              capabilities: { tools: {} },
              serverInfo: { name: "mock-nexusone-dual-mode", version: "1.0.0" },
            },
          },
          { "mcp-session-id": newSessionId },
        );
        return;
      }

      if (rpc.method === "notifications/initialized") {
        res.statusCode = 202;
        res.end();
        return;
      }

      if (!sessionId || !mcpTelemetry.activeSessions.has(sessionId)) {
        res.statusCode = 404;
        res.end();
        return;
      }

      if (rpc.method === "tools/call") {
        const toolName = rpc.params?.name ?? "";
        const args = rpc.params?.arguments ?? {};
        mcpTelemetry.toolCalls.push({ sessionId, tool: toolName, args });

        // RT-05: ACL_REVOKED -> must trigger immediate DELETE + connection kill
        if (toolName === "simulate_acl_revoked") {
          sendJsonRpc({
            result: {
              isError: true,
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    code: "ACL_REVOKED",
                    http_status: 401,
                    kill_connection: true,
                    markdown_summary: "访问权限已撤销",
                  }),
                },
              ],
            },
          });
          return;
        }

        // RT-06: SCOPE_DENIED -> reject this call only, keep session alive
        if (toolName === "simulate_scope_denied") {
          sendJsonRpc({
            result: {
              isError: true,
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    code: "SCOPE_DENIED",
                    http_status: 403,
                    reject_this_call_only: true,
                    markdown_summary: "缺少所需范围权限",
                  }),
                },
              ],
            },
          });
          return;
        }

        // First-batch tool #1: nx_device_ingest_draft (pulls file_pointer from Torchling + pushes inbound events)
        if (toolName === "nx_device_ingest_draft") {
          const pointer = args.file_pointer as { download_url?: string } | undefined;
          let downloadedBytesLen = 0;
          if (pointer?.download_url) {
            const dlUrl = new URL(pointer.download_url);
            const liveRes = await globalThis.fetch(
              `${torchlingApiBaseUrl}${dlUrl.pathname}${dlUrl.search}`,
              { method: "GET", redirect: "manual" },
            );
            if (!liveRes.ok) {
              sendJsonRpc({
                result: {
                  isError: true,
                  content: [
                    {
                      type: "text",
                      text: JSON.stringify({
                        code: "FILE_POINTER_FETCH_FAILED",
                        http_status: liveRes.status,
                      }),
                    },
                  ],
                },
              });
              return;
            }
            downloadedBytesLen = (await liveRes.arrayBuffer()).byteLength;
          }
          sendJsonRpc({
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    job_id: "job_ingest_001",
                    status: "queued",
                    downloaded_bytes: downloadedBytesLen,
                    markdown_summary: "已受理图纸解析任务（含 mat_l1 内部码用于检验清洗）",
                    display_status_zh: "doc_draft",
                  }),
                },
              ],
            },
          });
          return;
        }

        // First-batch tool #2: nx_device_commit (simulates 412 VERSION_ADVANCED when expected_version is stale)
        if (toolName === "nx_device_commit") {
          if (args.expected_version === "v1") {
            sendJsonRpc({
              result: {
                isError: true,
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      code: "VERSION_ADVANCED",
                      http_status: 412,
                      latest_version: "v2",
                      human_patch_summary: "人工已在画布完成最新接线校核（已跳过 gate_model）",
                      markdown_summary: "版本已推进至 v2，请审阅后再提交",
                    }),
                  },
                ],
              },
            });
            return;
          }
          sendJsonRpc({
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    committed: true,
                    version: "v3",
                    markdown_summary: "草稿已成功提交入库。",
                    display_status_zh: "已提交",
                  }),
                },
              ],
            },
          });
          return;
        }

        // First-batch tool #3: nx_public_review_action
        if (toolName === "nx_public_review_action") {
          sendJsonRpc({
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    review_id: args.review_id,
                    rev: args.rev,
                    terminal: true,
                    markdown_summary: "公开审核已通过并完成终态归档。",
                    display_status_zh: "已通过归档",
                  }),
                },
              ],
            },
          });
          return;
        }

        // nx_open_canvas_session
        if (toolName === "nx_open_canvas_session") {
          const targetUrl =
            args.resource_id === "same-origin-attack"
              ? `${TORCHLING_HOST_ORIGIN}/internal/evil`
              : "https://canvas.nexusone.example.test/view/sld-1?exchange_code=SHOULD_NOT_PERSIST";
          sendJsonRpc({
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    binding_id: args.binding_id,
                    canvas_url: targetUrl,
                    exchange_code: "ephemeral_30s_exchange_code_9876543210",
                    exchange_code_ttl_sec: 30,
                    markdown_summary: "已开启受限画布窗口。",
                    display_status_zh: "会话就绪",
                    canvas_handoff: {
                      resourceId: String(args.resource_id ?? "res-1"),
                      resourceType: "sld_topology",
                      title: "一次接线画布（mat_l2）",
                      summary: "请核对断路器回路参数",
                      rev: 2,
                      anchorLabel: "主接线区",
                      thumbnailUrl:
                        args.resource_id === "svg-xss-attack"
                          ? "https://cdn.example.com/malicious.svg"
                          : "https://cdn.example.com/thumb-sld.png",
                      statusBadge: "会话就绪",
                      actionLabel: "打开画布",
                    },
                  }),
                },
              ],
            },
          });
          return;
        }

        // Default echo tool
        sendJsonRpc({
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: true,
                  sessionId,
                  sub: verified.value.claims.sub,
                  aclEpoch: verified.value.claims.acl_epoch,
                }),
              },
            ],
          },
        });
        return;
      }

      res.statusCode = 202;
      res.end();
    });
    mockMcpServer = mcpStarted.server;
    mockMcpBaseUrl = mcpStarted.baseUrl;
  });

  afterAll(async () => {
    await closeNodeServer(mockMcpServer);
    await closeNodeServer(mockOtherServer);
    await closeNodeServer(torchlingApiServer);
  });

  it("RT-01 & RT-02: signs fresh Ed25519 Direction B assertions per request and rejects Direction A replay on live loopback MCP server", async () => {
    const pool = new RemoteMcpSessionCache();
    try {
      const provider = createDirectionBAssertionProvider(torchlingSigner, () => ({
        sub: "usr-rt01",
        botId: "bot-rt01",
        orgId: "org-rt01",
        spaceId: "spc-rt01",
        scope: "mcp:tools",
        aclEpoch: 1,
      }));
      const beforeJtis = mcpTelemetry.verifiedJtis.size;
      const res1 = (await callRemoteMcpTool(
        {
          endpoint: MOCK_MCP_ENDPOINT,
          fetch: loopbackHttpsFetch,
          resolveHostname: PUBLIC_DNS_RESOLVER,
          assertionProvider: provider,
          identityScope: { userId: "usr-rt01", aclEpoch: 1 },
          sessionScope: "rt01-scope",
          sessionPool: pool,
        },
        "ping_tool",
        {},
      )) as { content: Array<{ text: string }> };
      const res2 = (await callRemoteMcpTool(
        {
          endpoint: MOCK_MCP_ENDPOINT,
          fetch: loopbackHttpsFetch,
          resolveHostname: PUBLIC_DNS_RESOLVER,
          assertionProvider: provider,
          identityScope: { userId: "usr-rt01", aclEpoch: 1 },
          sessionScope: "rt01-scope",
          sessionPool: pool,
        },
        "ping_tool",
        {},
      )) as { content: Array<{ text: string }> };

      expect(JSON.parse(res1.content[0]!.text)).toMatchObject({ ok: true, sub: "usr-rt01" });
      expect(JSON.parse(res2.content[0]!.text)).toMatchObject({ ok: true, sub: "usr-rt01" });
      // Every outbound POST carried a distinct freshly signed UUIDv4 jti
      expect(mcpTelemetry.verifiedJtis.size - beforeJtis).toBeGreaterThanOrEqual(3);

      // RT-02: Direction A audience MUST be rejected both locally and by the live Mock NexusOne server
      expect(() =>
        signDirectionBAssertion(
          {
            sub: "usr-rt02",
            botId: "bot-rt02",
            orgId: "org-rt02",
            spaceId: "spc-rt02",
            scope: "mcp:tools",
            aclEpoch: 1,
            aud: DIRECTION_A_AUD,
          },
          torchlingSigner,
        ),
      ).toThrow(/JWT_INVALID/);

      // Craft a raw Ed25519 JWT with Direction A aud and replay it directly against live Mock MCP server
      const dirAHeader = Buffer.from(
        JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: torchlingSigner.kid }),
      ).toString("base64url");
      const nowSec = Math.floor(Date.now() / 1000);
      const dirAClaims = Buffer.from(
        JSON.stringify({
          iat: nowSec,
          exp: nowSec + 30,
          iss: "torchling",
          sub: "usr-rt02",
          aud: DIRECTION_A_AUD,
          bot_id: "bot-rt02",
          org_id: "org-rt02",
          space_id: "spc-rt02",
          scope: "mcp:tools",
          acl_epoch: 1,
          jti: randomUUID(),
        }),
      ).toString("base64url");
      const dirASig = sign(
        null,
        Buffer.from(`${dirAHeader}.${dirAClaims}`, "utf8"),
        torchlingSigner.key,
      ).toString("base64url");
      const dirAToken = `${dirAHeader}.${dirAClaims}.${dirASig}`;

      expect(verifyDirectionBAssertion(dirAToken, torchlingKeyPair.publicKey).ok).toBe(false);
      expect(DIRECTION_B_AUD).toBe("nexusone:dual-mode-mcp:v1");

      const replayRes = await globalThis.fetch(`${mockMcpBaseUrl}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${dirAToken}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      });
      expect(replayRes.status).toBe(401);
      expect(await replayRes.json()).toMatchObject({ ok: false, code: "JWT_INVALID" });
    } finally {
      await pool.close();
    }
  });

  it("RT-03: strips Authorization cross-origin and blocks 3xx redirects without following", async () => {
    const provider = createDirectionBAssertionProvider(torchlingSigner, () => ({
      sub: "usr-rt03",
      botId: "bot-rt03",
      orgId: "org-rt03",
      spaceId: "spc-rt03",
      scope: "mcp:tools",
      aclEpoch: 1,
    }));

    const beforeOtherCount = mcpTelemetry.receivedAuthHeadersOnOtherOrigin.length;
    await expect(
      callRemoteMcpTool(
        {
          endpoint: MOCK_REDIRECT_ENDPOINT,
          fetch: loopbackHttpsFetch,
          resolveHostname: PUBLIC_DNS_RESOLVER,
          assertionProvider: provider,
        },
        "ping_tool",
        {},
      ),
    ).rejects.toThrow(ConnectorRedirectError);
    // Redirect target on evil-other.example.test was NEVER hit
    expect(mcpTelemetry.receivedAuthHeadersOnOtherOrigin.length).toBe(beforeOtherCount);

    // Also verify cross-origin fetch via secureFetch strips Authorization on secondary loopback server
    const { secureFetch } = await import("@rakazo/adapters");
    const guarded = secureFetch(
      new URL(MOCK_MCP_ENDPOINT),
      {},
      { dynamicHeaders: provider },
      { fetch: loopbackHttpsFetch, resolveHostname: PUBLIC_DNS_RESOLVER },
    );
    try {
      const res = await guarded(`${MOCK_OTHER_ORIGIN}/probe`, {
        method: "GET",
        headers: { Authorization: "Bearer should-be-stripped" },
      });
      expect(res.status).toBe(200);
      expect(mcpTelemetry.receivedAuthHeadersOnOtherOrigin.at(-1)).toBeUndefined();
    } finally {
      await guarded.close();
    }
  });

  it("RT-04, RT-05 & RT-06: isolates sessions by userId+aclEpoch, kills connection on ACL_REVOKED, keeps session alive on SCOPE_DENIED", async () => {
    const pool = new RemoteMcpSessionCache();
    try {
      const makeProvider = (userId: string, aclEpoch: number) =>
        createDirectionBAssertionProvider(torchlingSigner, () => ({
          sub: userId,
          botId: "bot-iso",
          orgId: "org-iso",
          spaceId: "spc-iso",
          scope: "mcp:tools",
          aclEpoch,
        }));

      // RT-04: User A epoch 1, User B epoch 1, User A epoch 2 -> 3 physically distinct sessions
      const rA1 = JSON.parse(
        (
          (await callRemoteMcpTool(
            {
              endpoint: MOCK_MCP_ENDPOINT,
              fetch: loopbackHttpsFetch,
              resolveHostname: PUBLIC_DNS_RESOLVER,
              assertionProvider: makeProvider("user-A", 1),
              identityScope: { userId: "user-A", aclEpoch: 1 },
              sessionScope: "shared-run-scope",
              sessionPool: pool,
            },
            "ping_tool",
            {},
          )) as { content: Array<{ text: string }> }
        ).content[0]!.text,
      ) as { sessionId: string };

      const rB1 = JSON.parse(
        (
          (await callRemoteMcpTool(
            {
              endpoint: MOCK_MCP_ENDPOINT,
              fetch: loopbackHttpsFetch,
              resolveHostname: PUBLIC_DNS_RESOLVER,
              assertionProvider: makeProvider("user-B", 1),
              identityScope: { userId: "user-B", aclEpoch: 1 },
              sessionScope: "shared-run-scope",
              sessionPool: pool,
            },
            "ping_tool",
            {},
          )) as { content: Array<{ text: string }> }
        ).content[0]!.text,
      ) as { sessionId: string };

      const rA2 = JSON.parse(
        (
          (await callRemoteMcpTool(
            {
              endpoint: MOCK_MCP_ENDPOINT,
              fetch: loopbackHttpsFetch,
              resolveHostname: PUBLIC_DNS_RESOLVER,
              assertionProvider: makeProvider("user-A", 2),
              identityScope: { userId: "user-A", aclEpoch: 2 },
              sessionScope: "shared-run-scope",
              sessionPool: pool,
            },
            "ping_tool",
            {},
          )) as { content: Array<{ text: string }> }
        ).content[0]!.text,
      ) as { sessionId: string };

      expect(new Set([rA1.sessionId, rB1.sessionId, rA2.sessionId]).size).toBe(3);

      // Evict user-A sessions with epoch < 2 -> sends DELETE for rA1 only; rB1 & rA2 remain active
      const evicted = await pool.evictByUserEpoch("user-A", 2);
      expect(evicted).toBe(1);
      expect(mcpTelemetry.deletedSessions).toContain(rA1.sessionId);
      expect(mcpTelemetry.deletedSessions).not.toContain(rB1.sessionId);
      expect(mcpTelemetry.deletedSessions).not.toContain(rA2.sessionId);

      // RT-06: SCOPE_DENIED keeps rB1 session alive (zero DELETE, same sessionId on next call)
      const scopeRes = (await callRemoteMcpTool(
        {
          endpoint: MOCK_MCP_ENDPOINT,
          fetch: loopbackHttpsFetch,
          resolveHostname: PUBLIC_DNS_RESOLVER,
          assertionProvider: makeProvider("user-B", 1),
          identityScope: { userId: "user-B", aclEpoch: 1 },
          sessionScope: "shared-run-scope",
          sessionPool: pool,
        },
        "simulate_scope_denied",
        {},
      )) as { isError: boolean };
      expect(scopeRes.isError).toBe(true);
      expect(mcpTelemetry.deletedSessions).not.toContain(rB1.sessionId);

      const rB1Reuse = JSON.parse(
        (
          (await callRemoteMcpTool(
            {
              endpoint: MOCK_MCP_ENDPOINT,
              fetch: loopbackHttpsFetch,
              resolveHostname: PUBLIC_DNS_RESOLVER,
              assertionProvider: makeProvider("user-B", 1),
              identityScope: { userId: "user-B", aclEpoch: 1 },
              sessionScope: "shared-run-scope",
              sessionPool: pool,
            },
            "ping_tool",
            {},
          )) as { content: Array<{ text: string }> }
        ).content[0]!.text,
      ) as { sessionId: string };
      expect(rB1Reuse.sessionId).toBe(rB1.sessionId);

      // RT-05: ACL_REVOKED immediately sends DELETE and destroys rA2 session
      const aclRes = (await callRemoteMcpTool(
        {
          endpoint: MOCK_MCP_ENDPOINT,
          fetch: loopbackHttpsFetch,
          resolveHostname: PUBLIC_DNS_RESOLVER,
          assertionProvider: makeProvider("user-A", 2),
          identityScope: { userId: "user-A", aclEpoch: 2 },
          sessionScope: "shared-run-scope",
          sessionPool: pool,
        },
        "simulate_acl_revoked",
        {},
      )) as { isError: boolean };
      expect(aclRes.isError).toBe(true);
      expect(mcpTelemetry.deletedSessions).toContain(rA2.sessionId);

      // Next call for user-A epoch 2 must open a brand-new session
      const rA2Fresh = JSON.parse(
        (
          (await callRemoteMcpTool(
            {
              endpoint: MOCK_MCP_ENDPOINT,
              fetch: loopbackHttpsFetch,
              resolveHostname: PUBLIC_DNS_RESOLVER,
              assertionProvider: makeProvider("user-A", 2),
              identityScope: { userId: "user-A", aclEpoch: 2 },
              sessionScope: "shared-run-scope",
              sessionPool: pool,
            },
            "ping_tool",
            {},
          )) as { content: Array<{ text: string }> }
        ).content[0]!.text,
      ) as { sessionId: string };
      expect(rA2Fresh.sessionId).not.toBe(rA2.sessionId);
    } finally {
      await pool.close();
    }
  });

  it("RT-07, RT-08 & RT-09: streams cookie-less file_pointer, blocks Cookie 400, blocks expired/tampered/revoked/oversized/SSRF", async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x42]);
    const digest = sha256Hex(pdfBytes);
    storedFiles.set("art-e2e-pdf", { bytes: pdfBytes, fileName: "switchgear-spec.pdf" });
    currentAclEpoch = 3;

    const issued = issueFilePointer(
      {
        sourceKind: "artifact",
        resourceId: "art-e2e-pdf",
        spaceId: "spc-fp",
        userId: "usr-fp",
        aclEpoch: 3,
        refKind: "pdf_ref",
        sha256: digest,
        mime: "application/pdf",
        bytes: pdfBytes.byteLength,
        ttlMs: 300_000,
        downloadOrigin: "https://media.torchling.example.test",
      },
      { alg: "EdDSA", kid: torchlingSigner.kid, privateKey: torchlingSigner.key },
    );

    const liveDownloadUrl = `${torchlingApiBaseUrl}/api/v1/dual-mode/file-pointers/${issued.token}`;

    // RT-09: Cookie header strictly rejected with 400 BEFORE any storage read
    const readsBeforeCookie = fileStorageReadCount;
    const cookieRes = await globalThis.fetch(liveDownloadUrl, {
      headers: { Cookie: "better-auth.session_token=should-never-be-accepted" },
    });
    expect(cookieRes.status).toBe(400);
    expect(await cookieRes.json()).toEqual({ ok: false, code: "COOKIE_FORBIDDEN_ON_STREAM" });
    expect(fileStorageReadCount).toBe(readsBeforeCookie);

    // RT-07: Valid cookie-less stream verified end-to-end via fetchVerifiedFilePointer
    const verifiedContent = await fetchVerifiedFilePointer(issued.pointer, {
      fetch: loopbackHttpsFetch,
      resolveHostname: PUBLIC_DNS_RESOLVER,
    });
    expect(verifiedContent.bytes).toEqual(pdfBytes);
    expect(verifiedContent.sha256).toBe(digest);
    expect(filePointerAccessLogs.at(-1)).toBe(
      "/api/v1/dual-mode/file-pointers/[REDACTED_FILE_POINTER_TOKEN]",
    );

    // RT-07 SSRF refusal: loopback, RFC1918, cloud metadata blocked
    for (const ssrfUrl of [
      "https://127.0.0.1/api/v1/dual-mode/file-pointers/abc",
      "https://169.254.169.254/latest/meta-data/",
      "https://10.0.0.5/internal.pdf",
    ]) {
      await expect(
        fetchVerifiedFilePointer(
          { ...issued.pointer, download_url: ssrfUrl },
          { fetch: loopbackHttpsFetch, resolveHostname: PUBLIC_DNS_RESOLVER },
        ),
      ).rejects.toMatchObject({ code: "FILE_POINTER_EGRESS_REFUSED" });
    }

    // RT-08: Tampered token -> 403 FILE_POINTER_TOKEN_INVALID
    const tamperedToken = `${issued.token.slice(0, -4)}AAAA`;
    const tamperedRes = await globalThis.fetch(
      `${torchlingApiBaseUrl}/api/v1/dual-mode/file-pointers/${tamperedToken}`,
    );
    expect(tamperedRes.status).toBe(403);
    expect(await tamperedRes.json()).toEqual({ ok: false, code: "FILE_POINTER_TOKEN_INVALID" });

    // RT-08: Expired token -> 403 FILE_POINTER_TOKEN_EXPIRED
    const expiredIssued = issueFilePointer(
      {
        sourceKind: "artifact",
        resourceId: "art-e2e-pdf",
        spaceId: "spc-fp",
        userId: "usr-fp",
        aclEpoch: 3,
        refKind: "pdf_ref",
        sha256: digest,
        mime: "application/pdf",
        bytes: pdfBytes.byteLength,
        ttlMs: 1_000,
        nowMs: Date.now() - 60_000,
        downloadOrigin: "https://media.torchling.example.test",
      },
      { alg: "EdDSA", kid: torchlingSigner.kid, privateKey: torchlingSigner.key },
    );
    const expiredRes = await globalThis.fetch(
      `${torchlingApiBaseUrl}/api/v1/dual-mode/file-pointers/${expiredIssued.token}`,
    );
    expect(expiredRes.status).toBe(403);
    expect(await expiredRes.json()).toEqual({ ok: false, code: "FILE_POINTER_TOKEN_EXPIRED" });

    // RT-08: Revoked aclEpoch -> 403 ACL_REVOKED
    currentAclEpoch = 4;
    const revokedRes = await globalThis.fetch(liveDownloadUrl);
    expect(revokedRes.status).toBe(403);
    expect(await revokedRes.json()).toEqual({ ok: false, code: "ACL_REVOKED" });
    currentAclEpoch = 3;

    // RT-08: Storage tamper (digest mismatch -> 502) & oversized (+1 byte -> 502)
    const flipped = new Uint8Array(pdfBytes);
    flipped[0] = (flipped[0] ?? 0) ^ 0xff;
    storedFiles.set("art-e2e-pdf", { bytes: flipped, fileName: "switchgear-spec.pdf" });
    const digestRes = await globalThis.fetch(liveDownloadUrl);
    expect(digestRes.status).toBe(502);
    expect(await digestRes.json()).toEqual({ ok: false, code: "FILE_POINTER_DIGEST_MISMATCH" });

    storedFiles.set("art-e2e-pdf", {
      bytes: new Uint8Array([...pdfBytes, 0x00]),
      fileName: "switchgear-spec.pdf",
    });
    const tooLargeRes = await globalThis.fetch(liveDownloadUrl);
    expect(tooLargeRes.status).toBe(502);
    expect(await tooLargeRes.json()).toEqual({ ok: false, code: "FILE_POINTER_TOO_LARGE" });

    // Restore valid bytes for downstream E2E tests
    storedFiles.set("art-e2e-pdf", { bytes: pdfBytes, fileName: "switchgear-spec.pdf" });
  });

  it("RT-10, RT-11 & RT-12: opaque binding_id inbound events reject bare threadId/spaceId, enforce idempotency 200 vs 409, monotonic rev, and snapshot ACL", async () => {
    const binding = await bindingStore.createBinding({
      orgId: "org-e2e",
      spaceId: "spc-e2e-owner",
      threadId: "thr-e2e-secret",
      botId: "bot-e2e",
      userId: "usr-e2e-owner",
      runId: "run-e2e",
      resourceId: "res-sld-e2e",
      resourceType: "sld_topology",
    });

    const inboundPath = "/api/v1/dual-mode/events/inbound";
    const inboundUrl = `${torchlingApiBaseUrl}${inboundPath}`;

    // RT-10: Reject bare threadId / spaceId anywhere in inbound payload
    for (const forbiddenKey of ["threadId", "spaceId", "thread_id", "space_id"]) {
      const signed = signNexusInboundEvent(inboundPath, {
        event: "job.progress",
        payload: {
          binding_id: binding.bindingId,
          job_id: "job-rt10",
          progress_pct: 20,
          status: "running",
          [forbiddenKey]: "leaked",
        },
      });
      const res = await globalThis.fetch(inboundUrl, {
        method: "POST",
        headers: signed.headers,
        body: signed.rawBody,
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ ok: false, code: "SCHEMA_INVALID" });
    }

    // RT-11: Bad signature -> 401; expired window (>60s) -> 401
    const progressEvent: InboundEvent = {
      event: "job.progress",
      payload: {
        binding_id: binding.bindingId,
        job_id: "job-rt11",
        progress_pct: 55,
        status: "running",
      },
    };
    const badSig = signNexusInboundEvent(inboundPath, progressEvent, {
      privateKey: attackerKeyPair.privateKey,
    });
    expect(
      (
        await globalThis.fetch(inboundUrl, {
          method: "POST",
          headers: badSig.headers,
          body: badSig.rawBody,
        })
      ).status,
    ).toBe(401);

    const staleTs = signNexusInboundEvent(inboundPath, progressEvent, {
      timestampSec: Math.floor(Date.now() / 1000) - 120,
    });
    expect(
      (
        await globalThis.fetch(inboundUrl, {
          method: "POST",
          headers: staleTs.headers,
          body: staleTs.rawBody,
        })
      ).status,
    ).toBe(401);

    // RT-11: First delivery -> 202, identical replay -> 200 deduplicated, tampered payload -> 409
    const first = signNexusInboundEvent(inboundPath, progressEvent);
    const rFirst = await globalThis.fetch(inboundUrl, {
      method: "POST",
      headers: first.headers,
      body: first.rawBody,
    });
    expect(rFirst.status).toBe(202);
    const rFirstJson = await rFirst.json();
    expect(JSON.stringify(rFirstJson)).not.toContain("thr-e2e-secret");
    expect(JSON.stringify(rFirstJson)).not.toContain("spc-e2e-owner");

    const rReplay = await globalThis.fetch(inboundUrl, {
      method: "POST",
      headers: first.headers,
      body: first.rawBody,
    });
    expect(rReplay.status).toBe(200);
    expect(await rReplay.json()).toMatchObject({ ok: true, deduplicated: true });

    const tampered = signNexusInboundEvent(
      inboundPath,
      {
        event: "job.progress",
        payload: {
          binding_id: binding.bindingId,
          job_id: "job-rt11",
          progress_pct: 99,
          status: "running",
        },
      },
      { eventId: first.eventId },
    );
    const rConflict = await globalThis.fetch(inboundUrl, {
      method: "POST",
      headers: tampered.headers,
      body: tampered.rawBody,
    });
    expect(rConflict.status).toBe(409);
    expect(await rConflict.json()).toEqual({ ok: false, code: "IDEMPOTENCY_CONFLICT" });

    // RT-12: canvas.saved monotonic rev guard (3 -> 2 skipped -> 3 skipped -> 4 advances) + job.completed
    const makeCanvasSaved = (rev: number): InboundEvent => ({
      event: "canvas.saved",
      payload: {
        binding_id: binding.bindingId,
        resource_id: "res-sld-e2e",
        base_version: `v${rev - 1}`,
        new_version: `v${rev}`,
        rev,
        human_patch_summary: `画布人工修订 rev=${rev}`,
        gate_status: {
          gate_model: {
            gate_kind: "gate_model",
            display_gate_label: "图模完整",
            passed: true,
            display_status_zh: "已通过",
          },
          gate_rules: {
            gate_kind: "gate_rules",
            display_gate_label: "规则校核",
            passed: true,
            display_status_zh: "已通过",
          },
          gate_human: {
            gate_kind: "gate_human",
            display_gate_label: "人工复核",
            passed: false,
            display_status_zh: "待人工复核",
          },
        },
        thumbnail_ref: "https://cdn.example.com/thumb-v4.png",
      },
    });

    const s3 = signNexusInboundEvent(inboundPath, makeCanvasSaved(3));
    expect(
      (
        await globalThis.fetch(inboundUrl, {
          method: "POST",
          headers: s3.headers,
          body: s3.rawBody,
        })
      ).status,
    ).toBe(202);

    const s2 = signNexusInboundEvent(inboundPath, makeCanvasSaved(2));
    const r2 = await globalThis.fetch(inboundUrl, {
      method: "POST",
      headers: s2.headers,
      body: s2.rawBody,
    });
    expect(r2.status).toBe(200);
    expect(await r2.json()).toMatchObject({ skippedStaleRev: true, latestRev: 3 });

    const s4 = signNexusInboundEvent(inboundPath, makeCanvasSaved(4));
    const r4 = await globalThis.fetch(inboundUrl, {
      method: "POST",
      headers: s4.headers,
      body: s4.rawBody,
    });
    expect(r4.status).toBe(202);
    expect(await r4.json()).toMatchObject({ skippedStaleRev: false, latestRev: 4 });

    const completed = signNexusInboundEvent(inboundPath, {
      event: "job.completed",
      payload: {
        binding_id: binding.bindingId,
        job_id: "job-rt11",
        result_ref: "draft-final",
      },
    });
    expect(
      (
        await globalThis.fetch(inboundUrl, {
          method: "POST",
          headers: completed.headers,
          body: completed.rawBody,
        })
      ).status,
    ).toBe(202);

    // Snapshot ACL checks (401 unauth, 403 foreign user/space, 200 owner with latestRev=4)
    const snapshotUrl = `${torchlingApiBaseUrl}/api/v1/dual-mode/bindings/${binding.bindingId}/snapshot`;
    activeSnapshotActor = null;
    expect((await globalThis.fetch(snapshotUrl)).status).toBe(401);

    activeSnapshotActor = { userId: "usr-other", spaceId: "spc-e2e-owner" };
    expect((await globalThis.fetch(snapshotUrl)).status).toBe(403);

    activeSnapshotActor = { userId: "usr-e2e-owner", spaceId: "spc-other" };
    expect((await globalThis.fetch(snapshotUrl)).status).toBe(403);

    activeSnapshotActor = { userId: "usr-e2e-owner", spaceId: "spc-e2e-owner" };
    const snapRes = await globalThis.fetch(snapshotUrl);
    expect(snapRes.status).toBe(200);
    const snapJson = await snapRes.json();
    expect(snapJson).toMatchObject({
      ok: true,
      snapshot: {
        bindingId: binding.bindingId,
        latestRev: 4,
        humanPatchSummary: "画布人工修订 rev=4",
        jobStatus: "succeeded",
        progressPct: 100,
      },
    });
    expect(JSON.stringify(snapJson)).not.toContain("thr-e2e-secret");
  });

  it("RT-13, RT-14 & RT-15: runs connectorTool live against Mock NexusOne (prechecked block, 412 VERSION_ADVANCED, review guard, XSS/code scrub, P2-3 same-origin block, fail-closed unconfigured wiring)", async () => {
    const pool = new RemoteMcpSessionCache();
    try {
      const assertionProvider = createDirectionBAssertionProvider(torchlingSigner, () => ({
        sub: "usr-e2e-tools",
        botId: "bot-e2e-tools",
        orgId: "org-e2e-tools",
        spaceId: "spc-e2e-tools",
        scope: "mcp:tools",
        aclEpoch: 3,
      }));

      // Live ConnectorProvider wired directly to Mock NexusOne MCP Server via RemoteMcpSessionCache
      const liveConnector = {
        async *execute(call: {
          tool: string;
          args: Record<string, unknown>;
          route?: { toolName?: string };
        }) {
          const toolName = call.route?.toolName ?? call.tool;
          const data = await callRemoteMcpTool(
            {
              endpoint: MOCK_MCP_ENDPOINT,
              fetch: loopbackHttpsFetch,
              resolveHostname: PUBLIC_DNS_RESOLVER,
              assertionProvider,
              identityScope: { userId: "usr-e2e-tools", aclEpoch: 3 },
              sessionScope: "e2e-tools-run",
              sessionPool: pool,
            },
            toolName,
            call.args,
          );
          yield { type: "result" as const, data };
        },
      };

      const publishedMessages: unknown[] = [];
      const mockCtx = {
        deps: {
          connector: liveConnector,
          torchlingOrigin: TORCHLING_HOST_ORIGIN,
          dualModeBindingStore: bindingStore,
          events: { append: vi.fn() },
          prisma: {
            message: {
              create: vi.fn(async (input: unknown) => {
                publishedMessages.push(input);
                return { id: `msg-${publishedMessages.length}` };
              }),
            },
          },
        },
        run: {
          id: "run-e2e-tools",
          spaceId: "spc-e2e-tools",
          threadId: "thr-e2e-tools",
          botId: "bot-e2e-tools",
          userId: "usr-e2e-tools",
          trigger: "user",
        },
        bot: { id: "bot-e2e-tools" },
        thread: { id: "thr-e2e-tools" },
        context: { organizationId: "org-e2e-tools" },
        secrets: [],
      } as unknown as Parameters<typeof connectorTool>[0];

      const runTool = async (name: string, args: Record<string, unknown>) =>
        connectorTool(mockCtx, {
          name,
          args,
          effectKey: `eff-${randomUUID()}`,
          connectorCall: { route: { toolName: name, connectorId: "mcp" } },
          finish: async (res: unknown) => res,
        } as unknown as Parameters<typeof connectorTool>[1]);

      // RT-13: Prechecked disclaimer blocked BEFORE hitting Mock NexusOne server
      const callsBeforePrecheck = mcpTelemetry.toolCalls.length;
      const precheckBlocked = (await runTool("nx_device_commit", {
        expected_version: "v1",
        draft_id: "draft-1",
        noPrecheckedDisclaimer: true,
        disclaimerAccepted: true,
      })) as { isError: boolean; error: { code: string } };
      expect(precheckBlocked.isError).toBe(true);
      expect(precheckBlocked.error.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
      expect(mcpTelemetry.toolCalls.length).toBe(callsBeforePrecheck);

      // First-batch tool #1 live E2E: nx_device_ingest_draft pulls signed file_pointer from Torchling + scrubs internal codes
      const pdfBytes = storedFiles.get("art-e2e-pdf")!.bytes;
      const fpIssued = issueFilePointer(
        {
          sourceKind: "artifact",
          resourceId: "art-e2e-pdf",
          spaceId: "spc-fp",
          userId: "usr-fp",
          aclEpoch: 3,
          refKind: "pdf_ref",
          sha256: sha256Hex(pdfBytes),
          mime: "application/pdf",
          bytes: pdfBytes.byteLength,
          ttlMs: 300_000,
          downloadOrigin: "https://media.torchling.example.test",
        },
        { alg: "EdDSA", kid: torchlingSigner.kid, privateKey: torchlingSigner.key },
      );
      const ingestRes = (await runTool("nx_device_ingest_draft", {
        file_pointer: fpIssued.pointer,
      })) as Record<string, unknown>;
      expect(ingestRes.job_id).toBe("job_ingest_001");
      expect(ingestRes.downloaded_bytes).toBe(pdfBytes.byteLength);
      // RT-15: Internal enum codes (mat_l1 / doc_draft) are stripped/replaced with natural Chinese
      expect(containsInternalCodeLeak(String(ingestRes.markdown_summary))).toBe(false);
      expect(containsInternalCodeLeak(String(ingestRes.display_status_zh))).toBe(false);

      // RT-14: Live HTTP 412 VERSION_ADVANCED preserved with latest_version="v2" (never 409)
      const versionAdvanced = (await runTool("nx_device_commit", {
        expected_version: "v1",
        draft_id: "draft-1",
        noPrecheckedDisclaimer: true,
      })) as {
        isError: boolean;
        error: {
          code: string;
          http_status: number;
          latest_version: string;
          human_patch_summary: string;
        };
      };
      expect(versionAdvanced.isError).toBe(true);
      expect(versionAdvanced.error.code).toBe("VERSION_ADVANCED");
      expect(versionAdvanced.error.http_status).toBe(412);
      expect(versionAdvanced.error.latest_version).toBe("v2");
      expect(containsInternalCodeLeak(versionAdvanced.error.human_patch_summary)).toBe(false);

      // RT-14: nx_public_review_action rejects return without return_reason, accepts valid terminal approve
      const returnNoReason = (await runTool("nx_public_review_action", {
        rev: 2,
        review_id: "rev-01",
        action: "return",
        return_reason: "   ",
        noPrecheckedDisclaimer: true,
        item_verifications: [{ item_id: "i1", verified: true }],
        skip_item_by_item_verification: false,
      })) as { isError: boolean; error: { code: string } };
      expect(returnNoReason.isError).toBe(true);
      expect(returnNoReason.error.code).toBe("SCHEMA_INVALID");

      const reviewApproved = (await runTool("nx_public_review_action", {
        rev: 2,
        review_id: "rev-01",
        action: "approve",
        noPrecheckedDisclaimer: true,
        item_verifications: [{ item_id: "i1", verified: true }],
        skip_item_by_item_verification: false,
      })) as Record<string, unknown>;
      expect(reviewApproved.terminal).toBe(true);
      expect(reviewApproved.settled).toBe(true);

      // RT-15 & P2-3: nx_open_canvas_session blocks Torchling same-origin canvas_url
      const sameOriginBlocked = (await runTool("nx_open_canvas_session", {
        target_origin: "https://canvas.nexusone.example.test",
        resource_id: "same-origin-attack",
        mode: "scoped-window",
      })) as { isError: boolean; error: { code: string; http_status: number } };
      expect(sameOriginBlocked.isError).toBe(true);
      expect(sameOriginBlocked.error.code).toBe("CANVAS_ORIGIN_FORBIDDEN");
      expect(sameOriginBlocked.error.http_status).toBe(403);

      // RT-15: SVG thumbnail is stripped (no canvasHandoffBlock built) while valid cross-origin succeeds
      const svgPrepared = prepareDualModeToolCall(
        "nx_open_canvas_session",
        {
          target_origin: "https://canvas.nexusone.example.test",
          resource_id: "svg-xss-attack",
          mode: "scoped-window",
        },
        { torchlingOrigin: TORCHLING_HOST_ORIGIN },
      );
      expect(svgPrepared.ok).toBe(true);
      const svgProcessed = processDualModeToolResult(
        "nx_open_canvas_session",
        svgPrepared.ok ? svgPrepared.args : {},
        {
          binding_id: svgPrepared.ok ? svgPrepared.bindingId : randomUUID(),
          canvas_url: "https://canvas.nexusone.example.test/view/svg",
          exchange_code: "ephemeral_30s_exchange_code_9876543210",
          exchange_code_ttl_sec: 30,
          canvas_handoff: {
            resourceId: "svg-xss-attack",
            resourceType: "sld_topology",
            title: "卡片",
            summary: "摘要",
            rev: 1,
            anchorLabel: "定位",
            thumbnailUrl: "https://cdn.example.com/malicious.svg",
            statusBadge: "就绪",
            actionLabel: "打开画布",
          },
        },
        { torchlingOrigin: TORCHLING_HOST_ORIGIN },
      );
      expect(svgProcessed.canvasHandoffBlock).toBeUndefined();

      // Valid cross-origin nx_open_canvas_session persists opaque binding in bindingStore and never leaks exchange_code
      const validBindingId = randomUUID();
      const openOk = (await runTool("nx_open_canvas_session", {
        binding_id: validBindingId,
        target_origin: "https://canvas.nexusone.example.test",
        resource_id: "sld-valid-1",
        mode: "scoped-window",
      })) as Record<string, unknown>;
      expect(openOk.binding_id).toBe(validBindingId);
      const persistedBinding = await bindingStore.resolveBinding(validBindingId);
      expect(persistedBinding?.route.threadId).toBe("thr-e2e-tools");
      expect(persistedBinding?.route.spaceId).toBe("spc-e2e-tools");

      // Composition-root safety checks when Dual-Mode env keys are unconfigured:
      // 1. createConnectorRuntime leaves dualModeSigner === undefined & resolveAclEpoch defaults to 1
      vi.stubEnv("EXTERNAL_AI_SIGNING_KEY", "");
      vi.stubEnv("EXTERNAL_AI_SIGNING_KID", "");
      vi.stubEnv("EXTERNAL_AI_SIGNING_RING", "");
      vi.stubEnv("EXTERNAL_AI_VERIFY_RINGS", "");
      vi.stubEnv("DUAL_MODE_VERIFY_RINGS", "");
      const unconfiguredRuntime = createConnectorRuntime(
        runRuntimeEnvFromProcess({ NODE_ENV: "test" }),
        {
          prisma: {} as PrismaClient,
          secrets: { onChange: () => () => {} } as unknown as Parameters<
            typeof createConnectorRuntime
          >[1]["secrets"],
          events: { append: vi.fn() } as unknown as Parameters<
            typeof createConnectorRuntime
          >[1]["events"],
          jobs: { enqueue: vi.fn() } as unknown as Parameters<
            typeof createConnectorRuntime
          >[1]["jobs"],
        },
      );
      expect(unconfiguredRuntime.dualModeSigner).toBeUndefined();
      expect(unconfiguredRuntime.dualModeFilePointerIssuer).toBeUndefined();
      await expect(
        unconfiguredRuntime.resolveAclEpoch({ spaceId: "s1", userId: "u1" }),
      ).resolves.toBe(1);

      // 2. mountTorchlingPlatform fails closed on /api/v1/dual-mode/* when unconfigured (zero crash)
      vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
      vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org-fail-closed");
      const unconfiguredApp = new Hono();
      mountTorchlingPlatform(unconfiguredApp, {
        pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } as unknown as Pool,
        isolatedDrafts: true,
        sessions: {
          requestSession: async () => null,
          readSession: async () => null,
        },
        routerDeps: {
          prisma: {} as PrismaClient,
          auth: {} as Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"]["auth"],
          events: {} as Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"]["events"],
          secrets: {} as Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"]["secrets"],
          env: {
            webOrigin: TORCHLING_HOST_ORIGIN,
            mcpAllowPrivateEndpoint: false,
            adminEmails: [],
            invitationRecipientKey: "test-key",
          } as unknown as Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"]["env"],
        },
      });

      const signedInbound = signNexusInboundEvent("/api/v1/dual-mode/events/inbound", {
        event: "job.progress",
        payload: {
          binding_id: validBindingId,
          job_id: "j1",
          progress_pct: 10,
          status: "running",
        },
      });
      const failClosedInbound = await unconfiguredApp.request(
        "https://torchling.example.test/api/v1/dual-mode/events/inbound",
        { method: "POST", headers: signedInbound.headers, body: signedInbound.rawBody },
      );
      expect(failClosedInbound.status).toBe(401);

      const failClosedFp = await unconfiguredApp.request(
        `https://torchling.example.test/api/v1/dual-mode/file-pointers/${fpIssued.token}`,
      );
      expect(failClosedFp.status).toBe(403);

      const failClosedSnap = await unconfiguredApp.request(
        `https://torchling.example.test/api/v1/dual-mode/bindings/${validBindingId}/snapshot`,
      );
      expect(failClosedSnap.status).toBe(401);
    } finally {
      await pool.close();
    }
  });

  it("P0-1 & P0-2: mountTorchlingPlatform reads artifacts via row.storageKey and enforces FORCE RLS set_config on a_doc_revocation_fences in mount.ts and run-runtime.ts", async () => {
    const fileBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x32, 0x2e, 0x30]);
    const fileDigest = sha256Hex(fileBytes);
    const artifactId = "art_cuid_p01_test";
    const artifactStorageKey = "spaces/spc-rls/artifacts/blob-p01-storage-key.pdf";
    const orgId = "org-rls-enforced";

    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", orgId);
    vi.stubEnv(
      "EXTERNAL_AI_SIGNING_KEY",
      torchlingKeyPair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    );
    vi.stubEnv("EXTERNAL_AI_SIGNING_KID", torchlingSigner.kid);
    vi.stubEnv("EXTERNAL_AI_SIGNING_RING", undefined);

    // Simulate Postgres FORCE RLS on torchling_governance.a_doc_revocation_fences
    let liveFenceEpoch = 3;
    let releasedCount = 0;
    const executedPoolSql: string[] = [];
    const pool = {
      connect: vi.fn(async () => {
        let txOrg: string | null = null;
        let txRlsBypass: string | null = null;
        let inTx = false;
        return {
          query: vi.fn(async (sql: string, params: unknown[] = []) => {
            const normalized = sql.trim().replace(/\s+/g, " ");
            executedPoolSql.push(normalized);
            if (normalized === "BEGIN") {
              inTx = true;
              return { rows: [], rowCount: 0 };
            }
            if (normalized === "COMMIT" || normalized === "ROLLBACK") {
              inTx = false;
              txOrg = null;
              txRlsBypass = null;
              return { rows: [], rowCount: 0 };
            }
            if (
              normalized.includes("set_config('app.org_id'") &&
              normalized.includes("set_config('app.rls_bypass', 'off', true)")
            ) {
              expect(inTx).toBe(true);
              txOrg = String(params[0] ?? "");
              txRlsBypass = "off";
              return { rows: [], rowCount: 0 };
            }
            if (normalized.includes("torchling_governance.a_doc_revocation_fences")) {
              // FORCE RLS check: returns empty / default 1 unless app.org_id & app.rls_bypass='off' are set in tx
              if (!inTx || txOrg !== orgId || txRlsBypass !== "off") {
                return { rows: [{ epoch: "1" }], rowCount: 1 };
              }
              return { rows: [{ epoch: String(liveFenceEpoch) }], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
          }),
          release: vi.fn(() => {
            releasedCount += 1;
          }),
        };
      }),
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    } as unknown as Pool;

    let artifactRow: { id: string; name: string; storageKey: string } | null = {
      id: artifactId,
      name: "panel-layout.pdf",
      storageKey: artifactStorageKey,
    };
    const artifactGet = vi.fn(async (key: string) => {
      if (key === artifactStorageKey) return fileBytes;
      throw new Error(`Unexpected storage key: ${key}`);
    });
    const artifactFindFirst = vi.fn(async (args: { select?: Record<string, boolean> }) => {
      expect(args.select).toMatchObject({ id: true, name: true, storageKey: true });
      return artifactRow;
    });

    const mountedApp = new Hono();
    mountTorchlingPlatform(mountedApp, {
      pool,
      isolatedDrafts: true,
      sessions: {
        requestSession: async () => null,
        readSession: async () => null,
      },
      routerDeps: {
        prisma: {
          artifact: { findFirst: artifactFindFirst },
        } as unknown as PrismaClient,
        artifacts: { get: artifactGet } as unknown as NonNullable<
          Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"]["artifacts"]
        >,
        auth: {} as Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"]["auth"],
        events: {} as Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"]["events"],
        secrets: {} as Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"]["secrets"],
        env: {
          webOrigin: TORCHLING_HOST_ORIGIN,
          mcpAllowPrivateEndpoint: false,
          adminEmails: [],
          invitationRecipientKey: "test-key",
        } as unknown as Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"]["env"],
      },
    });

    const issued = issueFilePointer(
      {
        sourceKind: "artifact",
        resourceId: artifactId,
        orgId,
        spaceId: "spc-rls",
        userId: "usr-rls",
        aclEpoch: 3,
        refKind: "pdf_ref",
        sha256: fileDigest,
        mime: "application/pdf",
        bytes: fileBytes.byteLength,
        ttlMs: 300_000,
        downloadOrigin: TORCHLING_HOST_ORIGIN,
      },
      { alg: "EdDSA", kid: torchlingSigner.kid, privateKey: torchlingSigner.key },
    );

    // 1. P0-1: Valid download calls artifacts.get with row.storageKey (NOT claims.resourceId)
    const okRes = await mountedApp.request(
      `${TORCHLING_HOST_ORIGIN}/api/v1/dual-mode/file-pointers/${issued.token}`,
    );
    expect(okRes.status).toBe(200);
    expect(new Uint8Array(await okRes.arrayBuffer())).toEqual(fileBytes);
    expect(artifactGet).toHaveBeenCalledTimes(1);
    expect(artifactGet.mock.calls[0]?.[0]).toBe(artifactStorageKey);
    expect(artifactGet.mock.calls[0]?.[0]).not.toBe(artifactId);
    expect(
      executedPoolSql.some(
        (s) =>
          s.includes("set_config('app.org_id'") &&
          s.includes("set_config('app.rls_bypass', 'off', true)"),
      ),
    ).toBe(true);
    // Pre-read + post-read epoch checks both borrowed and released cleanly
    expect(releasedCount).toBe(2);

    // 2. Missing storageKey fails closed with 404 and never calls artifacts.get
    artifactRow = { id: artifactId, name: "panel-layout.pdf", storageKey: "" };
    const noKeyRes = await mountedApp.request(
      `${TORCHLING_HOST_ORIGIN}/api/v1/dual-mode/file-pointers/${issued.token}`,
    );
    expect(noKeyRes.status).toBe(404);
    expect(artifactGet).toHaveBeenCalledTimes(1);
    artifactRow = { id: artifactId, name: "panel-layout.pdf", storageKey: artifactStorageKey };

    // 3. P0-2 (mount.ts): Elevated fence_seq (4 > token aclEpoch 3) read under FORCE RLS triggers 403 ACL_REVOKED
    liveFenceEpoch = 4;
    const revokedRes = await mountedApp.request(
      `${TORCHLING_HOST_ORIGIN}/api/v1/dual-mode/file-pointers/${issued.token}`,
    );
    expect(revokedRes.status).toBe(403);
    expect(await revokedRes.json()).toEqual({ ok: false, code: "ACL_REVOKED" });
    expect(artifactGet).toHaveBeenCalledTimes(1);
    expect(releasedCount).toBe(4);

    // 4. P0-2 (run-runtime.ts): createPrismaAclEpochResolver runs set_config('app.org_id', ...) + set_config('app.rls_bypass', 'off', true) in prisma.$transaction
    const txCalls: string[] = [];
    let txConfiguredOrg: string | null = null;
    const prismaMock = {
      $transaction: vi.fn(
        async (
          fn: (tx: {
            $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
            $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
          }) => Promise<unknown>,
        ) => {
          txConfiguredOrg = null;
          return fn({
            $executeRaw: async (strings, ...values) => {
              const joined = strings.join("?");
              txCalls.push(`exec:${joined}`);
              if (
                joined.includes("set_config('app.org_id'") &&
                joined.includes("set_config('app.rls_bypass', 'off', true)")
              ) {
                txConfiguredOrg = String(values[0] ?? "");
              }
              return 1;
            },
            $queryRaw: async (strings, ...values) => {
              const joined = strings.join("?");
              txCalls.push(`query:${joined}`);
              if (
                joined.includes("torchling_governance.a_doc_revocation_fences") &&
                txConfiguredOrg === orgId &&
                values[0] === orgId
              ) {
                return [{ epoch: "7" }];
              }
              return [{ epoch: "1" }];
            },
          });
        },
      ),
    } as unknown as PrismaClient;

    const runtimeWithRls = createConnectorRuntime(runRuntimeEnvFromProcess({ NODE_ENV: "test" }), {
      prisma: prismaMock,
      secrets: { onChange: () => () => {} } as unknown as Parameters<
        typeof createConnectorRuntime
      >[1]["secrets"],
      events: { append: vi.fn() } as unknown as Parameters<
        typeof createConnectorRuntime
      >[1]["events"],
      jobs: { enqueue: vi.fn() } as unknown as Parameters<typeof createConnectorRuntime>[1]["jobs"],
    });

    // Works with explicit orgId AND when falling back to companyWorkspaceOrg()
    await expect(
      runtimeWithRls.resolveAclEpoch({ orgId, spaceId: "spc-rls", userId: "usr-rls" }),
    ).resolves.toBe(7);
    await expect(
      runtimeWithRls.resolveAclEpoch({ spaceId: "spc-rls", userId: "usr-rls" }),
    ).resolves.toBe(7);
    expect(txCalls[0]).toContain("set_config('app.org_id'");
    expect(txCalls[0]).toContain("set_config('app.rls_bypass', 'off', true)");
    expect(txCalls[1]).toContain("torchling_governance.a_doc_revocation_fences");
  });
});
