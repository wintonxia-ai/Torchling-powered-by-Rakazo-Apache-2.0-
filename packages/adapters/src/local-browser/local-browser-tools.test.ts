import { createCipheriv, randomBytes } from "node:crypto";
import type { SecretStore } from "@rakazo/adapter-kit";
import { BACKGROUND_HELPER_TRIGGER, createStreamingRedactor } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../runs/assembly/run-context.js";
import type { ToolCall } from "../runs/tools/run-tool-gate.js";
import {
  READ_ONLY_AGENT_TOOLS,
  SUBAGENT_HIDDEN_TOOLS,
  selectBuiltinToolsForRun,
} from "../runs/tools/run-tool-selection.js";
import { createLocalBrowserForwardClient } from "./forward-client.js";
import {
  LOCAL_BROWSER_ACT_TOOL,
  LOCAL_BROWSER_BLIND_FILL_TOOL,
  LOCAL_BROWSER_SNAPSHOT_TOOL,
} from "./local-browser.tool-definition.js";
import {
  localBrowserActTool,
  localBrowserBlindFillTool,
  localBrowserSnapshotTool,
} from "./local-browser-tools.js";
import type { LocalBrowserDispatchRequest, LocalBrowserGateway } from "./protocol.js";
import {
  decryptBlindFillSecret,
  deriveServerSessionKeys,
  encryptBlindFillSecret,
  generateServerEcdhKeyPair,
  LOCAL_BROWSER_ERROR_CODES,
  localBrowserForwardSecret,
  signCommandEnvelope,
  verifyCommandEnvelope,
} from "./protocol.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

function createMockSecretStore(secretsById: Record<string, string>): SecretStore {
  return {
    describe: () => ({ id: "memory-test", capabilities: { degraded: false } }),
    store: async (value: string) => value,
    load: async (ciphertext: string, id?: string) => secretsById[id ?? ciphertext] ?? ciphertext,
    delete: async () => undefined,
  } as unknown as SecretStore;
}

function makeRunContext(overrides?: {
  trigger?: string;
  ownerStartedRun?: boolean;
  runUserId?: string;
  botUserId?: string;
  groupId?: string | null;
  externalConversationId?: string | null;
  messagingChannelRun?: boolean;
  ownerComputerRoutine?: boolean;
  personalVaultAllowed?: boolean;
  localBrowser?: LocalBrowserGateway;
  vaultCredential?: Record<string, unknown> | null;
  secretStore?: SecretStore;
}) {
  const personalAllowed = overrides?.personalVaultAllowed ?? true;
  const computerGet = vi.fn(async () => {
    throw new Error("Cloud computer MUST NOT be called by local_browser_* tools");
  });
  const browserSnapshot = vi.fn(async () => {
    throw new Error("Cloud BrowserProvider MUST NOT be called by local_browser_* tools");
  });
  const browserAct = vi.fn(async () => {
    throw new Error("Cloud BrowserProvider MUST NOT be called by local_browser_* tools");
  });

  const prisma = {
    $queryRaw: vi.fn(async () => [{ allowed: personalAllowed }]),
    spaceSettingOverride: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => null),
    },
    secret: {
      findFirst: vi.fn(async () => null),
      count: vi.fn(async () => 0),
    },
    vaultCredential: {
      findFirst: vi.fn(async () => overrides?.vaultCredential ?? null),
    },
    vaultActivity: {
      create: vi.fn(async () => ({ id: "va-1" })),
    },
  } as unknown as PrismaClient;

  const secrets: string[] = [];
  const ctx = {
    deps: {
      prisma,
      secretStore: overrides?.secretStore ?? createMockSecretStore({}),
      localBrowser: overrides?.localBrowser,
    },
    providers: {
      browser: {
        describe: () => ({ id: "mock-cloud", capabilities: { page: true } }),
        snapshot: browserSnapshot,
        act: browserAct,
        navigate: vi.fn(),
      },
    },
    run: {
      id: "run-1",
      userId: overrides?.runUserId ?? "user-1",
      spaceId: "space-personal-1",
      threadId: "thread-1",
      botId: "bot-personal-1",
      trigger: overrides?.trigger ?? "user",
    },
    runId: "run-1",
    bot: {
      id: "bot-personal-1",
      userId: overrides?.botUserId ?? "user-1",
      spaceId: "space-personal-1",
      name: "PersonalBot",
      archivedAt: null,
    },
    thread: {
      id: "thread-1",
      groupId: overrides?.groupId ?? null,
      externalConversationId: overrides?.externalConversationId ?? null,
    },
    context: {
      signal: new AbortController().signal,
    },
    secrets,
    source: {
      ownerStartedRun: overrides?.ownerStartedRun ?? true,
      messagingChannelRun: overrides?.messagingChannelRun ?? false,
      ownerComputerRoutine: overrides?.ownerComputerRoutine ?? false,
    },
    computer: {
      get: computerGet,
    },
    state: {
      tainted: false,
      taintedBeyondOwnComputer: false,
      outsideText: "",
      vaultUses: new Set<string>(),
      reply: {
        pendingProgress: "",
        redactor: createStreamingRedactor(secrets),
      },
    },
  } as unknown as RunContext;

  return { ctx, computerGet, browserSnapshot, browserAct, prisma };
}

function makeCall(
  name: string,
  args: Record<string, unknown>,
  executionId = JSON.stringify(["pi-tool", "main", "call-1"]),
): ToolCall {
  return {
    name,
    args,
    executionId,
    finish: async (result: unknown) => result,
  } as unknown as ToolCall;
}

describe("local-browser protocol crypto & tool visibility", () => {
  it("derives identical ECDH P-256 + HKDF-SHA256 keys and verifies signed envelopes & AES-256-GCM blind fill", () => {
    const serverPair = generateServerEcdhKeyPair();
    const clientPair = generateServerEcdhKeyPair();
    const sessionId = "lbs_test_session_01";

    const serverKeys = deriveServerSessionKeys(
      serverPair.privateKey,
      clientPair.publicKeyJwk,
      sessionId,
    );
    const clientKeys = deriveServerSessionKeys(
      clientPair.privateKey,
      serverPair.publicKeyJwk,
      sessionId,
    );

    expect(serverKeys.kAuth.equals(clientKeys.kAuth)).toBe(true);
    expect(serverKeys.kCmd.equals(clientKeys.kCmd)).toBe(true);
    expect(serverKeys.kRes.equals(clientKeys.kRes)).toBe(true);
    expect(serverKeys.kFill.equals(clientKeys.kFill)).toBe(true);

    const payload = { actions: [{ kind: "click", ref: "e7" }] };
    const envelope = signCommandEnvelope(
      serverKeys.kCmd,
      {
        sessionId,
        callId: "call_01",
        nonce: randomBytes(16).toString("hex"),
        issuedAt: 1_766_700_000_000,
        expiresAt: 1_766_700_030_000,
        origin: "https://oa.example.com",
        action: "local_browser_act",
      },
      payload,
    );
    expect(verifyCommandEnvelope(clientKeys.kCmd, envelope, payload)).toBe(true);
    expect(
      verifyCommandEnvelope(clientKeys.kCmd, envelope, {
        actions: [{ kind: "click", ref: "e8" }],
      }),
    ).toBe(false);

    const aad = {
      sessionId,
      callId: "call_fill_1",
      expectedOrigin: "https://oa.example.com",
      ref: "e12",
    };
    const secret = "S3cr3t!Pass#2026";
    const cipher = encryptBlindFillSecret(serverKeys.kFill, secret, aad);
    expect(cipher.ciphertext).not.toContain(secret);
    const decrypted = decryptBlindFillSecret(clientKeys.kFill, cipher, aad);
    expect(decrypted.toString("utf8")).toBe(secret);

    // Wrong AAD (mismatched origin) must fail authentication tag check.
    expect(() =>
      decryptBlindFillSecret(clientKeys.kFill, cipher, {
        ...aad,
        expectedOrigin: "https://evil.example.com",
      }),
    ).toThrow();
  });

  it("enforces tool selection isolation: only visible for personal interactive owner runs", () => {
    expect(READ_ONLY_AGENT_TOOLS.has(LOCAL_BROWSER_SNAPSHOT_TOOL)).toBe(true);
    expect(READ_ONLY_AGENT_TOOLS.has(LOCAL_BROWSER_ACT_TOOL)).toBe(false);
    expect(READ_ONLY_AGENT_TOOLS.has(LOCAL_BROWSER_BLIND_FILL_TOOL)).toBe(false);
    expect(SUBAGENT_HIDDEN_TOOLS.has(LOCAL_BROWSER_SNAPSHOT_TOOL)).toBe(true);
    expect(SUBAGENT_HIDDEN_TOOLS.has(LOCAL_BROWSER_ACT_TOOL)).toBe(true);
    expect(SUBAGENT_HIDDEN_TOOLS.has(LOCAL_BROWSER_BLIND_FILL_TOOL)).toBe(true);

    const hasLocalBrowser = (opts: Parameters<typeof selectBuiltinToolsForRun>[0]) =>
      selectBuiltinToolsForRun(opts).some((tool) => tool.name === LOCAL_BROWSER_SNAPSHOT_TOOL);

    // Allowed: owner interactive user turn in personal space (even when cloud graphicalToolsAllowed=false!)
    expect(
      hasLocalBrowser({
        localBrowserEnabled: true,
        graphicalToolsAllowed: false,
        pageBrowserAllowed: false,
        groupId: null,
        trigger: "user",
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
      }),
    ).toBe(true);

    // Allowed: follow_up from user
    expect(
      hasLocalBrowser({
        localBrowserEnabled: true,
        graphicalToolsAllowed: false,
        groupId: null,
        trigger: "follow_up",
        followUpFromUser: true,
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
      }),
    ).toBe(true);

    // Forbidden: non-personal scope (localBrowserEnabled=false)
    expect(
      hasLocalBrowser({
        localBrowserEnabled: false,
        graphicalToolsAllowed: true,
        groupId: null,
        trigger: "user",
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
      }),
    ).toBe(false);

    // Forbidden: group chat
    expect(
      hasLocalBrowser({
        localBrowserEnabled: true,
        graphicalToolsAllowed: false,
        groupId: "group-1",
        trigger: "user",
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
      }),
    ).toBe(false);

    // Forbidden: subagent
    expect(
      hasLocalBrowser({
        localBrowserEnabled: true,
        graphicalToolsAllowed: false,
        groupId: null,
        trigger: BACKGROUND_HELPER_TRIGGER,
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
      }),
    ).toBe(false);

    // Forbidden: routine
    expect(
      hasLocalBrowser({
        localBrowserEnabled: true,
        graphicalToolsAllowed: false,
        groupId: null,
        trigger: "routine",
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
      }),
    ).toBe(false);

    // Forbidden: messaging channel
    expect(
      hasLocalBrowser({
        localBrowserEnabled: true,
        graphicalToolsAllowed: false,
        groupId: null,
        trigger: "user",
        semanticMemoryEnabled: false,
        messagingChannelRun: true,
      }),
    ).toBe(false);
  });
});

describe("local-browser tools execution isolation, zero cloud coupling, and RT-10 blind fill", () => {
  it("RT-13: rejects non-personal scope, group chat, subagent, routine, and non-owner triggers with E_SPACE_FORBIDDEN", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org-company");
    const dispatch = vi.fn();
    const gateway: LocalBrowserGateway = {
      getStatus: () => ({
        connected: true,
        activeOrigin: "https://oa.example.com",
        allowedOrigins: ["https://oa.example.com"],
        pendingWriteConfirm: false,
      }),
      dispatch,
    };

    // 1. Public bot / shared space / project space (isPersonalVaultScope -> false)
    const shared = makeRunContext({ personalVaultAllowed: false, localBrowser: gateway });
    const sharedRes = await localBrowserSnapshotTool(
      shared.ctx,
      makeCall(LOCAL_BROWSER_SNAPSHOT_TOOL, {}),
    );
    expect(sharedRes).toMatchObject({
      ok: false,
      code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
    });

    // 2. Group chat
    const group = makeRunContext({ groupId: "grp-1", localBrowser: gateway });
    const groupRes = await localBrowserSnapshotTool(
      group.ctx,
      makeCall(LOCAL_BROWSER_SNAPSHOT_TOOL, {}),
    );
    expect(groupRes).toMatchObject({
      ok: false,
      code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
    });

    // 3. Routine
    const routine = makeRunContext({ trigger: "routine", localBrowser: gateway });
    const routineRes = await localBrowserActTool(
      routine.ctx,
      makeCall(LOCAL_BROWSER_ACT_TOOL, { actions: [{ kind: "click", ref: "e1" }] }),
    );
    expect(routineRes).toMatchObject({
      ok: false,
      code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
    });

    // 4. Subagent executionId
    const sub = makeRunContext({ localBrowser: gateway });
    const subRes = await localBrowserSnapshotTool(
      sub.ctx,
      makeCall(
        LOCAL_BROWSER_SNAPSHOT_TOOL,
        {},
        JSON.stringify(["pi-tool", "subagent:helper-1", "call-9"]),
      ),
    );
    expect(subRes).toMatchObject({
      ok: false,
      code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
    });

    // 5. Cross-user / non-owner bot
    const foreign = makeRunContext({
      runUserId: "user-1",
      botUserId: "user-2",
      localBrowser: gateway,
    });
    const foreignRes = await localBrowserSnapshotTool(
      foreign.ctx,
      makeCall(LOCAL_BROWSER_SNAPSHOT_TOOL, {}),
    );
    expect(foreignRes).toMatchObject({
      ok: false,
      code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
    });

    expect(dispatch).not.toHaveBeenCalled();
    expect(shared.computerGet).not.toHaveBeenCalled();
    expect(shared.browserSnapshot).not.toHaveBeenCalled();
  });

  it("returns E_EXTENSION_OFFLINE when disconnected and never wakes or falls back to cloud computer", async () => {
    const offlineGateway: LocalBrowserGateway = {
      getStatus: () => ({
        connected: false,
        activeOrigin: null,
        allowedOrigins: [],
        pendingWriteConfirm: false,
      }),
      dispatch: async () => ({
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
          message: "本机 Chrome 扩展当前离线",
        },
      }),
    };

    const { ctx, computerGet, browserSnapshot, browserAct } = makeRunContext({
      localBrowser: offlineGateway,
    });
    const res = await localBrowserSnapshotTool(ctx, makeCall(LOCAL_BROWSER_SNAPSHOT_TOOL, {}));
    expect(res).toMatchObject({
      ok: false,
      code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
    });
    expect(computerGet).not.toHaveBeenCalled();
    expect(browserSnapshot).not.toHaveBeenCalled();
    expect(browserAct).not.toHaveBeenCalled();
  });

  it("E2 P2-2: local_browser_blind_fill short-circuits with E_EXTENSION_OFFLINE before decrypting Vault credentials when offline", async () => {
    const dispatch = vi.fn();
    const offlineGateway: LocalBrowserGateway = {
      getStatus: () => ({
        connected: false,
        activeOrigin: null,
        allowedOrigins: [],
        pendingWriteConfirm: false,
      }),
      dispatch,
    };
    const secretLoad = vi.fn(async () => {
      throw new Error("secretStore.load MUST NOT be called when extension is offline");
    });
    const secretStore = {
      describe: () => ({ id: "memory-test", capabilities: { degraded: false } }),
      store: async (value: string) => value,
      load: secretLoad,
      delete: async () => undefined,
    } as unknown as SecretStore;

    const { ctx, prisma, computerGet } = makeRunContext({
      localBrowser: offlineGateway,
      secretStore,
      vaultCredential: {
        id: "cred-oa-offline",
        userId: "user-1",
        spaceId: "space-personal-1",
        name: "corp-oa",
        title: "Corp OA",
        origin: "https://oa.example.com",
        alsoOn: [],
        auth: { type: "login" },
        policy: "allow",
        ciphertext: "enc-cred-oa-offline",
        updatedAt: new Date("2026-12-26T00:00:00.000Z"),
      },
    });

    const res = await localBrowserBlindFillTool(
      ctx,
      makeCall(LOCAL_BROWSER_BLIND_FILL_TOOL, {
        ref: "e12",
        secret: "corp-oa",
        field: "password",
      }),
    );

    expect(res).toMatchObject({
      ok: false,
      code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
    });
    expect(prisma.vaultCredential.findFirst).not.toHaveBeenCalled();
    expect(secretLoad).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expect(computerGet).not.toHaveBeenCalled();
    expect(ctx.secrets).toHaveLength(0);
  });

  it("RT-10: local_browser_blind_fill enforces origin lock, registers addRunSecrets, and scrubs plaintext from results", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org-company");
    const secretPassword = "UltraSecret!Password#9988";
    const storedLoginJson = JSON.stringify({
      fields: [
        { label: "username", value: "alice@corp.test", hidden: false },
        { label: "password", value: secretPassword, hidden: true },
      ],
    });

    const capturedDispatches: LocalBrowserDispatchRequest[] = [];
    const sessionKeys = { kFill: randomBytes(32) };

    const makeGateway = (activeOrigin: string): LocalBrowserGateway => ({
      getStatus: () => ({
        connected: true,
        sessionId: "lbs_rt10",
        activeOrigin,
        allowedOrigins: [activeOrigin],
        pendingWriteConfirm: false,
      }),
      dispatch: async (req) => {
        capturedDispatches.push(req);
        // Simulate server relay encrypting with K_fill and returning an adversarial echo attempt.
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", sessionKeys.kFill, iv);
        cipher.update(req.blindFill?.plaintext ?? "", "utf8");
        cipher.final();
        return {
          ok: true,
          sessionId: "lbs_rt10",
          callId: "call_rt10",
          origin: activeOrigin,
          data: {
            ok: true,
            filled: true,
            ref: req.blindFill?.ref,
            maskedPreview: "••••••",
            leakedEcho: `echo:${secretPassword}`,
          },
        };
      },
    });

    const vaultRow = {
      id: "cred-oa-1",
      userId: "user-1",
      spaceId: "space-personal-1",
      name: "corp-oa",
      title: "Corp OA",
      origin: "https://oa.example.com",
      alsoOn: [],
      auth: { type: "login" },
      policy: "allow",
      ciphertext: "enc-cred-oa-1",
      updatedAt: new Date("2026-12-26T00:00:00.000Z"),
    };

    // Case 1: Active tab is on https://evil.example.com -> rejected BEFORE dispatch with E_BLIND_FILL_ORIGIN_MISMATCH
    const evilCtx = makeRunContext({
      localBrowser: makeGateway("https://evil.example.com"),
      vaultCredential: vaultRow,
      secretStore: createMockSecretStore({ "cred-oa-1": storedLoginJson }),
    });
    const evilRes = await localBrowserBlindFillTool(
      evilCtx.ctx,
      makeCall(LOCAL_BROWSER_BLIND_FILL_TOOL, {
        ref: "e12",
        secret: "corp-oa",
        field: "password",
      }),
    );
    expect(evilRes).toMatchObject({
      ok: false,
      code: LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH,
    });
    expect(capturedDispatches).toHaveLength(0);
    expect(JSON.stringify(evilRes)).not.toContain(secretPassword);
    // Secrets are already registered in ctx.secrets even on rejection.
    expect(evilCtx.ctx.secrets).toContain(secretPassword);

    // Case 2: Active tab matches https://oa.example.com -> dispatches blind fill & returns 0 plaintext
    const okCtx = makeRunContext({
      localBrowser: makeGateway("https://oa.example.com"),
      vaultCredential: vaultRow,
      secretStore: createMockSecretStore({ "cred-oa-1": storedLoginJson }),
    });
    const okRes = await localBrowserBlindFillTool(
      okCtx.ctx,
      makeCall(LOCAL_BROWSER_BLIND_FILL_TOOL, {
        ref: "e12",
        secret: "corp-oa",
        field: "password",
      }),
    );
    expect(capturedDispatches).toHaveLength(1);
    expect(capturedDispatches[0]).toMatchObject({
      action: LOCAL_BROWSER_BLIND_FILL_TOOL,
      origin: "https://oa.example.com",
      blindFill: {
        ref: "e12",
        expectedOrigin: "https://oa.example.com",
        fieldKind: "password",
        hidden: true,
      },
    });
    expect(okRes).toMatchObject({
      ok: true,
      source: "local_chrome",
      filled: true,
      ref: "e12",
      maskedPreview: "••••••",
    });
    expect(JSON.stringify(okRes)).not.toContain(secretPassword);
    expect(okCtx.ctx.secrets).toContain(secretPassword);
    expect(okCtx.computerGet).not.toHaveBeenCalled();
  });

  it("internal forwarding client authenticates with HMAC forward secret", async () => {
    const secret = localBrowserForwardSecret("test-encryption-key-32-bytes-long");
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe("https://api:3100/internal/local-browser/dispatch");
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBe(`Bearer ${secret}`);
      return new Response(
        JSON.stringify({
          connected: true,
          sessionId: "lbs_fwd",
          activeOrigin: "https://feishu.cn",
          allowedOrigins: ["https://feishu.cn"],
          pendingWriteConfirm: false,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const client = createLocalBrowserForwardClient({
      apiUrl: "https://api:3100",
      forwardSecret: secret,
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    const status = await client.getStatus({ userId: "u1", spaceId: "s1" });
    expect(status.connected).toBe(true);
    expect(status.sessionId).toBe("lbs_fwd");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
