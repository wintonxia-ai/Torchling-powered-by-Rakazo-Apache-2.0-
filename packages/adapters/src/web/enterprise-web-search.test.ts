import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { AdapterContext } from "@rakazo/adapter-kit";
import { WebProviderBusyError } from "@rakazo/adapter-kit";
import { runAsTenant } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeylessHttpWebProvider } from "../providers/web/keyless-http/keyless-http-web.js";
import {
  ENTERPRISE_WEB_SEARCH_UNAVAILABLE,
  enterpriseDomesticWebProvider,
  loadEnterpriseDomesticSearchCredentials,
  shouldUseEnterpriseDomesticSearch,
  webSearchProviderForRun,
} from "./enterprise-web-search.js";
import { createWebProvider } from "./web-provider-factory.js";
import {
  MAX_WEB_SEARCH_CALLS_PER_RUN,
  resetWebSearchTracking,
  WEB_SEARCH_LIMIT_MESSAGE,
} from "./web-search-limit.js";
import { assertSafeWebUrl } from "./web-ssrf.js";
import { webSearchFromTool } from "./web-tools.js";

const ARK_KEY = "ark-enterprise-secret-key";
const DASHSCOPE_KEY = "dashscope-enterprise-secret-key";
const OTHER_ORG_KEY = "other-org-secret-key";

const context: AdapterContext = {
  operationId: "operation",
  traceId: "trace",
  spaceId: "space-1",
  userId: "user-1",
  botId: "bot-1",
  runId: "run-enterprise-web",
  signal: new AbortController().signal,
};

afterEach(() => {
  vi.unstubAllEnvs();
  resetWebSearchTracking();
});

function enableCompanyMode(org = "org-1") {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
}

function arkPayload() {
  return {
    output: [
      {
        annotations: [{ type: "url_citation", title: "公示", url: "https://www.gsxt.gov.cn" }],
      },
    ],
  };
}

function dashscopePayload() {
  return {
    search_info: {
      search_results: [{ title: "新闻", url: "https://example.test/news", snippet: "摘要" }],
    },
  };
}

async function listenSearx(): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/search") {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        results: [{ title: "本机", url: "https://example.test/local", content: "ok" }],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

function routeAccessQuery(
  sql: string,
  values: unknown[],
  options: {
    botAccessSpace?: string | null;
    visibleSpace?: string | null;
    rows: Array<Record<string, unknown>>;
  },
) {
  if (sql.includes("bot_access_workspace")) {
    const space = options.botAccessSpace === undefined ? "space-1" : options.botAccessSpace;
    return space ? [{ space }] : [];
  }
  if (sql.includes("visible_workspaces")) {
    const space =
      options.visibleSpace === undefined ? String(values.at(-1) ?? "") : options.visibleSpace;
    return space ? [{ space }] : [];
  }
  const excludePersonal =
    sql.includes('c."torchlingCredentialId" IS NULL') &&
    sql.includes('c."torchlingMemberId" IS NULL');
  return options.rows.filter((row) => {
    if (!excludePersonal) return true;
    return row.torchlingCredentialId == null && row.torchlingMemberId == null;
  });
}

function authorizedPrisma(options: {
  deactivatedUsers?: string[];
  spaceMembers?: string[];
  membershipSpaceId?: string;
  botAccessSpace?: string | null;
  rows: Array<Record<string, unknown>>;
}) {
  const spaceMembers = new Set(options.spaceMembers ?? ["user-1"]);
  const deactivated = new Set(options.deactivatedUsers ?? []);
  const membershipSpaceId = options.membershipSpaceId ?? "space-1";
  return {
    $connect: vi.fn(),
    $disconnect: vi.fn(),
    $transaction: vi.fn(),
    member: {
      findUnique: vi.fn(async ({ where }) => {
        if (where.organizationId_userId.organizationId !== "org-1") return null;
        const userId = where.organizationId_userId.userId as string;
        if (userId === "guest-1") return { role: "guest" };
        if (!spaceMembers.has(userId) && userId !== "user-9") return { role: "member" };
        if (userId === "user-9") return { role: "member" };
        return { role: "member" };
      }),
    },
    user: {
      findUnique: vi.fn(async ({ where }) => ({
        deactivatedAt: deactivated.has(where.id) ? new Date("2026-01-01T00:00:00.000Z") : null,
      })),
    },
    spaceMember: {
      findFirst: vi.fn(async ({ where }) =>
        where.organizationId === "org-1" &&
        where.spaceId === membershipSpaceId &&
        spaceMembers.has(where.userId)
          ? { id: `space-member-${where.userId}` }
          : null,
      ),
    },
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) =>
      routeAccessQuery(strings.join("?"), values, options),
    ),
  };
}

describe("enterprise domestic web search", () => {
  it("uses in-memory Ark credentials when default keyless-http is active", async () => {
    enableCompanyMode();
    const calls: string[] = [];
    const fetchMock: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      calls.push(request.url);
      expect(request.headers.get("authorization")).toBe(`Bearer ${ARK_KEY}`);
      expect(JSON.stringify(process.env)).not.toContain(ARK_KEY);
      return Response.json(arkPayload());
    };
    const provider = enterpriseDomesticWebProvider(
      new KeylessHttpWebProvider({ fetch: fetchMock }),
      {
        prisma: {} as never,
        secretStore: { load: async () => "" },
        context,
        fetch: fetchMock,
        loadCredentials: async () => [
          { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
          { family: "dashscope", apiKey: DASHSCOPE_KEY, model: "qwen-plus" },
        ],
      },
    );
    const found = await runAsTenant({ userId: context.userId, spaceId: context.spaceId }, () =>
      webSearchFromTool(provider, context, { query: "企查查" }),
    );
    expect(found).toEqual({
      results: [{ title: "公示", url: "https://www.gsxt.gov.cn/", snippet: "" }],
    });
    expect(calls[0]).toContain("volces.com");
    expect(provider.describe().id).toBe("volcengine-ark");
  });

  it("falls back to DashScope when Ark returns 500 or 429", async () => {
    enableCompanyMode();
    for (const status of [500, 429]) {
      const calls: string[] = [];
      const fetchMock: typeof fetch = async (input, init) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("volces.com")) return new Response("busy", { status });
        expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${DASHSCOPE_KEY}`);
        return Response.json(dashscopePayload());
      };
      const provider = enterpriseDomesticWebProvider(
        new KeylessHttpWebProvider({ fetch: fetchMock }),
        {
          prisma: {} as never,
          secretStore: { load: async () => "" },
          context,
          fetch: fetchMock,
          loadCredentials: async () => [
            { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
            { family: "dashscope", apiKey: DASHSCOPE_KEY, model: "qwen-plus" },
          ],
        },
      );
      const hits = await provider.search({ query: "新闻" }, context);
      expect(hits[0]?.url).toBe("https://example.test/news");
      expect(calls.some((url) => url.includes("volces.com"))).toBe(true);
      expect(calls.some((url) => url.includes("dashscope.aliyuncs.com"))).toBe(true);
    }
  });

  it("falls back to loopback SearXNG when both domestic providers are unavailable", async () => {
    enableCompanyMode();
    const peer = await listenSearx();
    try {
      vi.stubEnv("WEB_SEARCH_URL", `${peer.origin}/search`);
      const fetchMock: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes("volces.com") || url.includes("dashscope.aliyuncs.com"))
          return new Response("down", { status: 503 });
        throw new Error(`unexpected ${url}`);
      };
      const provider = enterpriseDomesticWebProvider(new KeylessHttpWebProvider(), {
        prisma: {} as never,
        secretStore: { load: async () => "" },
        context,
        fetch: fetchMock,
        loadCredentials: async () => [
          { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
          { family: "dashscope", apiKey: DASHSCOPE_KEY, model: "qwen-plus" },
        ],
      });
      const hits = await provider.search({ query: "本机" }, context);
      expect(hits).toEqual([{ title: "本机", url: "https://example.test/local", snippet: "ok" }]);
      expect(provider.describe().id).toBe("searxng");
    } finally {
      await peer.close();
    }
  });

  it("bounds a timed-out Ark request and an empty DashScope reply before loopback", async () => {
    enableCompanyMode();
    const peer = await listenSearx();
    try {
      vi.stubEnv("WEB_SEARCH_URL", `${peer.origin}/search`);
      const timeouts = vi.spyOn(AbortSignal, "timeout");
      const info = vi.spyOn(getLogger(), "info");
      const requests: string[] = [];
      const provider = enterpriseDomesticWebProvider(new KeylessHttpWebProvider(), {
        prisma: {} as never,
        secretStore: { load: async () => "" },
        context,
        loadCredentials: async () => [
          { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
          { family: "dashscope", apiKey: DASHSCOPE_KEY, model: "qwen-plus" },
        ],
        fetch: async (input, init) => {
          requests.push(new URL(String(input)).hostname);
          if (requests.length === 1) throw new DOMException("deadline", "TimeoutError");
          expect(init?.signal?.aborted).toBe(false);
          return Response.json({ search_info: { search_results: [] } });
        },
      });
      const hits = await provider.search({ query: "fallback" }, context);
      expect(hits[0]?.url).toBe("https://example.test/local");
      expect(requests).toEqual(["ark.cn-beijing.volces.com", "dashscope.aliyuncs.com"]);
      expect(timeouts.mock.calls.slice(0, 3)).toEqual([[8000], [8000], [4000]]);
      expect(
        info.mock.calls
          .filter(([label]) => label === "web.search.diagnostic")
          .map(([, fields]) => fields?.outcome),
      ).toEqual(["timeout", "empty", "ok"]);
    } finally {
      await peer.close();
    }
  });

  it("skips empty enterprise credentials and only queries configured SearXNG", async () => {
    enableCompanyMode();
    const peer = await listenSearx();
    try {
      vi.stubEnv("WEB_SEARCH_URL", `${peer.origin}/search`);
      vi.stubEnv("WEB_SEARCH_API_KEY", "unrelated");
      const remote = vi.fn(async () => Response.json(arkPayload()));
      const provider = enterpriseDomesticWebProvider(new KeylessHttpWebProvider(), {
        prisma: {} as never,
        secretStore: { load: async () => "" },
        context,
        fetch: remote,
        loadCredentials: async () => [
          { family: "volcengine-ark", apiKey: " ", model: "ep-search" },
        ],
      });
      const hits = await provider.search({ query: "local" }, context);
      expect(hits[0]?.url).toBe("https://example.test/local");
      expect(remote).not.toHaveBeenCalled();
    } finally {
      await peer.close();
    }
  });

  it("respects an explicit WEB_PROVIDER and environment key", async () => {
    enableCompanyMode();
    vi.stubEnv("WEB_PROVIDER", "dashscope");
    vi.stubEnv("WEB_SEARCH_DASHSCOPE_API_KEY", "env-dashscope-key");
    const fetchMock: typeof fetch = async (_input, init) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer env-dashscope-key");
      return Response.json(dashscopePayload());
    };
    const base = createWebProvider("dashscope", { fetch: fetchMock });
    expect(shouldUseEnterpriseDomesticSearch(base)).toBe(false);
    const provider = await webSearchProviderForRun(base, {
      prisma: {} as never,
      secretStore: { load: async () => DASHSCOPE_KEY },
      context,
      fetch: fetchMock,
      loadCredentials: async () => [
        { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
      ],
    });
    expect(provider).toBe(base);
    await provider.search({ query: "新闻" }, context);
  });

  it("never reads another organization's or inactive credentials", async () => {
    enableCompanyMode("org-1");
    const seenOrgs: string[] = [];
    const prisma = {
      $connect: vi.fn(),
      $disconnect: vi.fn(),
      $transaction: vi.fn(),
      member: {
        findUnique: vi.fn(async ({ where }) => {
          if (where.organizationId_userId.organizationId !== "org-1") return null;
          if (where.organizationId_userId.userId === "guest-1") return { role: "guest" };
          if (where.organizationId_userId.userId !== "user-1") return null;
          return { role: "member" };
        }),
      },
      user: {
        findUnique: vi.fn(async ({ where }) => (where.id ? { deactivatedAt: null } : null)),
      },
      spaceMember: {
        findFirst: vi.fn(async ({ where }) =>
          where.organizationId === "org-1" &&
          where.spaceId === "space-1" &&
          where.userId === "user-1"
            ? { id: "space-member-1" }
            : null,
        ),
      },
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?");
        if (sql.includes("bot_access_workspace") || sql.includes("visible_workspaces")) {
          return [{ space: "space-1" }];
        }
        seenOrgs.push(String(values[0] ?? ""));
        expect(sql).toContain("p.org");
        expect(sql).toContain('c."torchlingCredentialId" IS NULL');
        expect(sql).toContain('c."torchlingMemberId" IS NULL');
        expect(sql).toContain(`c."secretId" <> ''`);
        expect(sql).toContain("c.ciphertext <> ''");
        expect(values).toContain("org-1");
        expect(values).not.toContain("org-2");
        return [
          {
            id: "conn-ark",
            organizationId: "org-1",
            provider: "volcengine-ark",
            modelId: "ep-search",
            ciphertext: "cipher-ark",
            secretId: "secret-ark",
            enabled: true,
          },
          {
            id: "conn-off",
            organizationId: "org-1",
            provider: "dashscope",
            modelId: "qwen-plus",
            ciphertext: "cipher-off",
            secretId: "secret-off",
            enabled: false,
          },
          {
            id: "conn-other",
            organizationId: "org-2",
            provider: "dashscope",
            modelId: "qwen-plus",
            ciphertext: "cipher-other",
            secretId: "secret-other",
            enabled: true,
          },
        ];
      }),
      organizationModelConnection: { findMany: vi.fn() },
    };
    const loaded: string[] = [];
    const secretStore = {
      load: vi.fn(async (_cipher: string, secretId: string) => {
        loaded.push(secretId);
        if (secretId === "secret-ark") return JSON.stringify({ kind: "api_key", key: ARK_KEY });
        if (secretId === "secret-other")
          return JSON.stringify({ kind: "api_key", key: OTHER_ORG_KEY });
        return JSON.stringify({ kind: "api_key", key: "inactive-secret-key" });
      }),
    };
    const credentials = await runAsTenant({ userId: "user-1", spaceId: "space-1" }, () =>
      loadEnterpriseDomesticSearchCredentials({
        prisma: prisma as never,
        secretStore,
        context,
      }),
    );
    expect(credentials).toEqual([
      { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
    ]);
    expect(loaded).toEqual(["secret-ark"]);
    expect(seenOrgs).toEqual(["org-1"]);

    const denied = await runAsTenant({ userId: "user-2", spaceId: "space-1" }, () =>
      loadEnterpriseDomesticSearchCredentials({
        prisma: prisma as never,
        secretStore,
        context: { ...context, userId: "user-2" },
      }),
    );
    expect(denied).toEqual([]);
    const guest = await runAsTenant({ userId: "guest-1", spaceId: "space-1" }, () =>
      loadEnterpriseDomesticSearchCredentials({
        prisma: prisma as never,
        secretStore,
        context: { ...context, userId: "guest-1" },
      }),
    );
    expect(guest).toEqual([]);
  });

  it("denies deactivated users, non-space members, personal-bound rows, and media models without mediaKind", async () => {
    enableCompanyMode("org-1");
    const prisma = authorizedPrisma({
      deactivatedUsers: ["off-1"],
      spaceMembers: ["user-1", "off-1"],
      rows: [
        {
          id: "conn-personal",
          organizationId: "org-1",
          provider: "volcengine-ark",
          modelId: "ep-search",
          ciphertext: "cipher-personal",
          secretId: "secret-personal",
          enabled: true,
          torchlingCredentialId: "cred-personal",
          torchlingMemberId: "member-personal",
        },
        {
          id: "conn-media",
          organizationId: "org-1",
          provider: "volcengine-ark",
          modelId: "doubao-seedream-5-0-flash-260915",
          ciphertext: "cipher-media",
          secretId: "secret-media",
          enabled: true,
        },
        {
          id: "conn-ark",
          organizationId: "org-1",
          provider: "volcengine-ark",
          modelId: "ep-search",
          ciphertext: "cipher-ark",
          secretId: "secret-ark",
          enabled: true,
        },
      ],
    });
    const secretStore = {
      load: vi.fn(async (_cipher: string, secretId: string) => {
        if (secretId === "secret-personal")
          return JSON.stringify({ kind: "api_key", key: "personal-account-secret-key" });
        if (secretId === "secret-media")
          return JSON.stringify({ kind: "api_key", key: "media-model-secret-key" });
        return JSON.stringify({ kind: "api_key", key: ARK_KEY });
      }),
    };

    const allowed = await runAsTenant({ userId: "user-1", spaceId: "space-1" }, () =>
      loadEnterpriseDomesticSearchCredentials({
        prisma: prisma as never,
        secretStore,
        context,
      }),
    );
    expect(allowed).toEqual([{ family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" }]);
    expect(secretStore.load).not.toHaveBeenCalledWith("cipher-personal", "secret-personal");

    const deactivated = await runAsTenant({ userId: "off-1", spaceId: "space-1" }, () =>
      loadEnterpriseDomesticSearchCredentials({
        prisma: prisma as never,
        secretStore,
        context: { ...context, userId: "off-1" },
      }),
    );
    expect(deactivated).toEqual([]);

    const outsider = await runAsTenant({ userId: "user-9", spaceId: "space-1" }, () =>
      loadEnterpriseDomesticSearchCredentials({
        prisma: prisma as never,
        secretStore,
        context: { ...context, userId: "user-9" },
      }),
    );
    expect(outsider).toEqual([]);
  });

  it("reads enterprise keys for a public bot whose catalog space the employee belongs to", async () => {
    enableCompanyMode("org-1");
    const publicContext = { ...context, spaceId: "bot-store-1", botId: "bot-public" };
    const prisma = authorizedPrisma({
      spaceMembers: ["user-1"],
      membershipSpaceId: "catalog-space",
      botAccessSpace: "catalog-space",
      rows: [
        {
          id: "conn-ark",
          organizationId: "org-1",
          provider: "volcengine-ark",
          modelId: "ep-search",
          ciphertext: "cipher-ark",
          secretId: "secret-ark",
          enabled: true,
        },
      ],
    });
    const credentials = await runAsTenant({ userId: "user-1", spaceId: "bot-store-1" }, () =>
      loadEnterpriseDomesticSearchCredentials({
        prisma: prisma as never,
        secretStore: {
          load: async () => JSON.stringify({ kind: "api_key", key: ARK_KEY }),
        },
        context: publicContext,
      }),
    );
    expect(credentials).toEqual([
      { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
    ]);
    expect(prisma.spaceMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ spaceId: "catalog-space", userId: "user-1" }),
      }),
    );
  });

  it("returns no enterprise keys when bot_access_workspace denies the public bot", async () => {
    enableCompanyMode("org-1");
    const prisma = authorizedPrisma({
      botAccessSpace: null,
      rows: [
        {
          id: "conn-ark",
          organizationId: "org-1",
          provider: "volcengine-ark",
          modelId: "ep-search",
          ciphertext: "cipher-ark",
          secretId: "secret-ark",
          enabled: true,
        },
      ],
    });
    const secretStore = {
      load: vi.fn(async () => JSON.stringify({ kind: "api_key", key: ARK_KEY })),
    };
    const credentials = await runAsTenant({ userId: "user-1", spaceId: "space-1" }, () =>
      loadEnterpriseDomesticSearchCredentials({
        prisma: prisma as never,
        secretStore,
        context,
      }),
    );
    expect(credentials).toEqual([]);
    expect(secretStore.load).not.toHaveBeenCalled();
  });

  it("registers every decrypted enterprise key, including discarded candidates", async () => {
    enableCompanyMode("org-1");
    const registered: string[] = [];
    const prisma = authorizedPrisma({
      rows: [
        {
          id: "conn-heavy",
          organizationId: "org-1",
          provider: "volcengine-ark",
          modelId: "ep-heavy",
          ciphertext: "cipher-heavy",
          secretId: "secret-heavy",
          enabled: true,
        },
        {
          id: "conn-light",
          organizationId: "org-1",
          provider: "volcengine-ark",
          modelId: "ep-flash",
          ciphertext: "cipher-light",
          secretId: "secret-light",
          enabled: true,
        },
      ],
    });
    const credentials = await runAsTenant({ userId: "user-1", spaceId: "space-1" }, () =>
      loadEnterpriseDomesticSearchCredentials({
        prisma: prisma as never,
        secretStore: {
          load: async (_cipher: string, secretId: string) =>
            JSON.stringify({
              kind: "api_key",
              key: secretId === "secret-light" ? ARK_KEY : "ark-discarded-candidate-key",
            }),
        },
        context,
        registerSecrets: (values) => {
          registered.push(...values);
        },
      }),
    );
    expect(credentials).toEqual([{ family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-flash" }]);
    expect(registered).toEqual(expect.arrayContaining([ARK_KEY, "ark-discarded-candidate-key"]));
  });

  it("falls back to DashScope and SearXNG after Ark 400, 403, fetch failure, or invalid JSON", async () => {
    enableCompanyMode();
    const failures: Array<() => Promise<Response>> = [
      async () => new Response("bad", { status: 400 }),
      async () => new Response("no", { status: 403 }),
      async () => {
        throw new TypeError("fetch failed");
      },
      async () => new Response("not-json", { headers: { "content-type": "application/json" } }),
    ];
    for (const failArk of failures) {
      const calls: string[] = [];
      const fetchMock: typeof fetch = async (input) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("volces.com")) return failArk();
        return Response.json(dashscopePayload());
      };
      const provider = enterpriseDomesticWebProvider(
        new KeylessHttpWebProvider({ fetch: fetchMock }),
        {
          prisma: {} as never,
          secretStore: { load: async () => "" },
          context,
          fetch: fetchMock,
          loadCredentials: async () => [
            { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
            { family: "dashscope", apiKey: DASHSCOPE_KEY, model: "qwen-plus" },
          ],
        },
      );
      const hits = await provider.search({ query: "新闻" }, context);
      expect(hits[0]?.url).toBe("https://example.test/news");
      expect(calls.some((url) => url.includes("volces.com"))).toBe(true);
      expect(provider.describe().id).toBe("dashscope");
    }

    const peer = await listenSearx();
    try {
      vi.stubEnv("WEB_SEARCH_URL", `${peer.origin}/search`);
      for (const failArk of failures) {
        const fetchMock: typeof fetch = async (input) => {
          const url = String(input);
          if (url.includes("volces.com")) return failArk();
          if (url.includes("dashscope.aliyuncs.com")) return new Response("down", { status: 503 });
          throw new Error(`unexpected ${url}`);
        };
        const provider = enterpriseDomesticWebProvider(new KeylessHttpWebProvider(), {
          prisma: {} as never,
          secretStore: { load: async () => "" },
          context,
          fetch: fetchMock,
          loadCredentials: async () => [
            { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
            { family: "dashscope", apiKey: DASHSCOPE_KEY, model: "qwen-plus" },
          ],
        });
        const hits = await provider.search({ query: "本机" }, context);
        expect(hits).toEqual([{ title: "本机", url: "https://example.test/local", snippet: "ok" }]);
        expect(provider.describe().id).toBe("searxng");
      }
    } finally {
      await peer.close();
    }
  });

  it("keeps secrets out of errors, audit fields, and the five-call limit", async () => {
    enableCompanyMode();
    const info = vi.spyOn(getLogger(), "info");
    const fetchMock: typeof fetch = async () => {
      throw new WebProviderBusyError(`upstream failed ${ARK_KEY}`);
    };
    const provider = enterpriseDomesticWebProvider(new KeylessHttpWebProvider(), {
      prisma: {} as never,
      secretStore: { load: async () => "" },
      context,
      fetch: fetchMock,
      loadCredentials: async () => [
        { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
      ],
    });
    const failed = await webSearchFromTool(provider, context, { query: "秘密" });
    expect(failed).toEqual({ error: ENTERPRISE_WEB_SEARCH_UNAVAILABLE });
    expect(JSON.stringify(failed)).not.toContain(ARK_KEY);

    resetWebSearchTracking();
    const okFetch: typeof fetch = async () => Response.json(arkPayload());
    const okProvider = enterpriseDomesticWebProvider(new KeylessHttpWebProvider(), {
      prisma: {} as never,
      secretStore: { load: async () => "" },
      context,
      fetch: okFetch,
      loadCredentials: async () => [
        { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
      ],
    });
    for (let i = 0; i < MAX_WEB_SEARCH_CALLS_PER_RUN; i += 1) {
      const result = await webSearchFromTool(okProvider, context, { query: `q${i}` });
      expect(result).toMatchObject({ results: expect.any(Array) });
      expect(JSON.stringify(result)).not.toContain(ARK_KEY);
    }
    expect(await webSearchFromTool(okProvider, context, { query: "again" })).toEqual({
      error: WEB_SEARCH_LIMIT_MESSAGE,
    });

    const resolve = async () => [{ address: "203.0.113.10", family: 4 as const }];
    await expect(assertSafeWebUrl("https://127.0.0.1/x", resolve)).rejects.toThrow();
    await expect(assertSafeWebUrl("http://10.0.0.1/x", resolve)).rejects.toThrow();
    await expect(
      assertSafeWebUrl("http://169.254.169.254/latest/meta-data", resolve),
    ).rejects.toThrow();
    expect(JSON.stringify(info.mock.calls)).not.toContain(ARK_KEY);
    expect(JSON.stringify(info.mock.calls)).not.toContain(DASHSCOPE_KEY);
    info.mockRestore();
  });

  it("falls back when the first provider returns 200 with no usable hits", async () => {
    enableCompanyMode();
    const calls: string[] = [];
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("volces.com")) return Response.json({ output: [] });
      return Response.json(dashscopePayload());
    };
    const provider = enterpriseDomesticWebProvider(
      new KeylessHttpWebProvider({ fetch: fetchMock }),
      {
        prisma: {} as never,
        secretStore: { load: async () => "" },
        context,
        fetch: fetchMock,
        loadCredentials: async () => [
          { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
          { family: "dashscope", apiKey: DASHSCOPE_KEY, model: "qwen-plus" },
        ],
      },
    );
    const hits = await provider.search({ query: "新闻" }, context);
    expect(hits[0]?.url).toBe("https://example.test/news");
    expect(calls.some((url) => url.includes("volces.com"))).toBe(true);
    expect(calls.some((url) => url.includes("dashscope.aliyuncs.com"))).toBe(true);
    expect(provider.describe().id).toBe("dashscope");
  });

  it.each(["dashscope.aliyuncs.com", "workspace.cn-beijing.maas.aliyuncs.com"])(
    "uses the mapped origin and native indexed sources after Ark fails (%s)",
    async (host) => {
      enableCompanyMode();
      const query = "南京焱盛是什么公司";
      const prisma = authorizedPrisma({
        rows: ["doubao-seed-evolving", "qwen4-35b-a3b"].map((modelId, i) => ({
          id: "connection-" + i,
          organizationId: "org-1",
          provider: "openai-compatible",
          modelId,
          ciphertext: modelId,
          secretId: "fixture",
          enabled: true,
        })),
      });
      const fetchMock: typeof fetch = async (url, init) => {
        const body = JSON.parse(String(init?.body));
        if (String(url).includes("volces.com")) {
          expect(String(url)).toBe("https://ark.cn-beijing.volces.com/api/v3/responses");
          expect(body).toMatchObject({
            model: "doubao-seed-evolving",
            tool_choice: { type: "web_search" },
          });
          return new Response(null, { status: 429 });
        }
        expect(String(url)).toBe(
          "https://" + host + "/api/v1/services/aigc/multimodal-generation/generation",
        );
        expect(body).toMatchObject({
          model: "qwen4-35b-a3b",
          input: { messages: [{ role: "user", content: [{ text: query }] }] },
          parameters: {
            enable_search: true,
            search_options: { enable_source: true, forced_search: true, search_strategy: "turbo" },
          },
        });
        return Response.json({
          output: {
            search_info: {
              search_results: [
                { index: 1, title: "企业信息", url: "https://example.org/company" },
                { index: 2, title: "invalid", url: "http://127.0.0.1/private" },
              ],
            },
            choices: [{ message: { content: [{ text: "公开登记资料[ref_1]" }] } }],
          },
        });
      };
      const calls = vi.fn(fetchMock);
      const provider = enterpriseDomesticWebProvider(new KeylessHttpWebProvider(), {
        prisma: prisma as never,
        context,
        fetch: calls,
        secretStore: {
          load: async (model) =>
            JSON.stringify({
              kind: "openai_compatible",
              apiKey: "fixture",
              baseUrl:
                model === "doubao-seed-evolving"
                  ? "https://ark.cn-beijing.volces.com/api/v3"
                  : "https://" + host + "/compatible-mode/v1",
            }),
        },
      });
      const result = await runAsTenant({ userId: context.userId!, spaceId: context.spaceId! }, () =>
        webSearchFromTool(provider, context, { query }),
      );
      expect(result).toEqual({
        results: [
          { url: "https://example.org/company", title: "企业信息", snippet: "公开登记资料" },
        ],
      });
      expect(calls).toHaveBeenCalledTimes(2);
      await expect(
        assertSafeWebUrl("https://example.org/company", async () => [
          { address: "93.184.216.34", family: 4 as const },
        ]),
      ).resolves.toBeDefined();
    },
  );

  it("keeps an Ark citation and its referenced text, not unrelated links in the input", async () => {
    const query = "南京焱盛是什么公司";
    const fetchMock: typeof fetch = async () =>
      Response.json({
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: "公开登记资料。",
                annotations: [
                  {
                    type: "url_citation",
                    url: "https://example.org/company",
                    title: "企业信息",
                    start_index: 0,
                    end_index: 6,
                  },
                ],
              },
            ],
          },
        ],
      });
    const provider = enterpriseDomesticWebProvider(new KeylessHttpWebProvider(), {
      context,
      prisma: {} as never,
      secretStore: { load: async () => "" },
      fetch: fetchMock,
      loadCredentials: async () => [
        { family: "volcengine-ark", model: "doubao-seed-evolving", apiKey: ARK_KEY },
      ],
    });
    expect(await webSearchFromTool(provider, context, { query })).toEqual({
      results: [{ url: "https://example.org/company", title: "企业信息", snippet: "公开登记资料" }],
    });
  });

  it.each([true, false])(
    "does not hide a provider error behind an empty answer (initial error %s)",
    async (first) => {
      const fetchMock: typeof fetch = async (url) =>
        String(url).includes("volces.com") === first
          ? new Response(null, { status: 503 })
          : Response.json({ output: [], search_info: {} });
      const provider = enterpriseDomesticWebProvider(new KeylessHttpWebProvider(), {
        context,
        prisma: {} as never,
        secretStore: { load: async () => "" },
        fetch: fetchMock,
        loadCredentials: async () => [
          { family: "volcengine-ark", model: "doubao-seed-evolving", apiKey: ARK_KEY },
          { family: "dashscope", model: "qwen4-35b-a3b", apiKey: DASHSCOPE_KEY },
        ],
      });
      await expect(provider.search({ query: "南京" }, context)).rejects.toThrow(
        ENTERPRISE_WEB_SEARCH_UNAVAILABLE,
      );
    },
  );

  it("returns zero hits after every configured provider answers empty", async () => {
    enableCompanyMode();
    const info = vi.spyOn(getLogger(), "info");
    const fetchMock: typeof fetch = async () => Response.json({ output: [], search_info: {} });
    const provider = enterpriseDomesticWebProvider(
      new KeylessHttpWebProvider({ fetch: fetchMock }),
      {
        prisma: {} as never,
        secretStore: { load: async () => "" },
        context,
        fetch: fetchMock,
        loadCredentials: async () => [
          { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
          { family: "dashscope", apiKey: DASHSCOPE_KEY, model: "qwen-plus" },
        ],
      },
    );
    await expect(provider.search({ query: "无结果查询" }, context)).resolves.toEqual([]);
    const logged = JSON.stringify(info.mock.calls);
    expect(logged).toContain("zero_hits");
    expect(logged).not.toContain("无结果查询");
    expect(logged).not.toContain(ARK_KEY);
    expect(logged).not.toContain("volces.com");
    info.mockRestore();
  });

  it("distinguishes missing providers from total provider failure", async () => {
    enableCompanyMode();
    const info = vi.spyOn(getLogger(), "info");
    const missing = enterpriseDomesticWebProvider(new KeylessHttpWebProvider(), {
      prisma: {} as never,
      secretStore: { load: async () => "" },
      context,
      loadCredentials: async () => [],
    });
    await expect(missing.search({ query: "新闻" }, context)).rejects.toThrow(
      "当前企业未配置可用的国内联网搜索",
    );
    expect(JSON.stringify(info.mock.calls)).toContain("no_provider");

    const failing = enterpriseDomesticWebProvider(new KeylessHttpWebProvider(), {
      prisma: {} as never,
      secretStore: { load: async () => "" },
      context,
      fetch: async () => new Response("down", { status: 503 }),
      loadCredentials: async () => [
        { family: "volcengine-ark", apiKey: ARK_KEY, model: "ep-search" },
        { family: "dashscope", apiKey: DASHSCOPE_KEY, model: "qwen-plus" },
      ],
    });
    await expect(failing.search({ query: "新闻" }, context)).rejects.toThrow(
      ENTERPRISE_WEB_SEARCH_UNAVAILABLE,
    );
    const logged = JSON.stringify(info.mock.calls);
    expect(logged).toContain("all_failed");
    expect(logged).not.toContain("新闻");
    expect(logged).not.toContain(ARK_KEY);
    info.mockRestore();
  });
});
