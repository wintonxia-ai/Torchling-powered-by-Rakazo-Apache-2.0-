import type { AdapterContext, ConnectorTool } from "@rakazo/adapter-kit";
import type { McpServer, PrismaClient } from "@rakazo/db";
import { catalogToolPrefix } from "../approvals/approval-effect.js";
import {
  catalogEntries,
  catalogPackIndex,
  DIRECT_TOOL_LIMIT,
  lazyCatalogTools,
} from "../tools/lazy-tool-catalog.js";
import { mcpPackControls, UNAVAILABLE_TOOL } from "./mcp-connector.tool-definition.js";

export type McpPack = {
  server: Pick<McpServer, "id" | "slug" | "revision">;
  mode: "always" | "catalog" | "legacy";
  tools: ConnectorTool[];
};

const MAX_CONVERSATIONS = 1024;
const IDLE_MS = 30 * 60_000;

/** Only ids and revisions survive between discoveries. Never cache a grant or a tool schema here. */
export class McpPackMounts {
  private readonly threads = new Map<string, { usedAt: number; revisions: Map<string, number> }>();
  private operations = new WeakMap<AbortSignal, Map<string, Map<string, number>>>();

  constructor(private readonly prisma: PrismaClient) {}

  private async scope(context: AdapterContext) {
    const owner = [context.spaceId, context.userId, context.botId];
    if (!context.runId) {
      const local = this.operations.get(context.signal) ?? new Map<string, Map<string, number>>();
      this.operations.set(context.signal, local);
      const key = JSON.stringify([...owner, context.operationId]);
      const mounts = local.get(key) ?? new Map<string, number>();
      local.set(key, mounts);
      return mounts;
    }
    const run = await this.prisma.run.findFirst({
      where: {
        id: context.runId,
        spaceId: context.spaceId,
        userId: context.userId,
        botId: context.botId,
      },
      select: { threadId: true },
    });
    if (!run) throw new Error("MCP conversation is unavailable");
    const key = JSON.stringify([...owner, run.threadId]);
    const now = Date.now();
    const old = this.threads.get(key);
    const revisions = old && now - old.usedAt < IDLE_MS ? old.revisions : new Map<string, number>();
    this.threads.delete(key);
    this.threads.set(key, { usedAt: now, revisions });
    if (this.threads.size > MAX_CONVERSATIONS)
      this.threads.delete(this.threads.keys().next().value!);
    return revisions;
  }

  async visible(packs: McpPack[], context: AdapterContext): Promise<ConnectorTool[]> {
    const catalog = packs.filter((pack) => pack.mode === "catalog" && pack.tools.length);
    const prefix = catalogToolPrefix("mcp");
    if (!catalog.length) {
      const tools = packs.flatMap((pack) => pack.tools);
      // Pre-policy readers did not return a mode and used the global threshold.
      if (tools.length > DIRECT_TOOL_LIMIT && packs.every((pack) => pack.mode === "legacy"))
        return lazyCatalogTools(prefix, "mcp", "MCP", catalogEntries(tools));
      return tools;
    }
    const mounts = await this.scope(context);
    const mounted = (pack: McpPack) => mounts.get(pack.server.id) === pack.server.revision;
    const direct = packs.flatMap((pack) =>
      pack.mode !== "catalog" || mounted(pack) ? pack.tools : [],
    );
    const index = catalogPackIndex(
      catalog.map((pack) => ({
        slug: pack.server.slug,
        count: pack.tools.length,
        mounted: mounted(pack),
      })),
    );
    return [...direct, ...lazyCatalogTools(prefix, "mcp", "MCP"), ...mcpPackControls(index)];
  }

  async isMounted(context: AdapterContext, server: McpPack["server"]) {
    return (await this.scope(context)).get(server.id) === server.revision;
  }

  async change(context: AdapterContext, packs: McpPack[], slug: unknown, mount: boolean) {
    const matches = packs.filter((pack) => pack.mode === "catalog" && pack.server.slug === slug);
    const pack = matches[0];
    if (
      !pack ||
      matches.length !== 1 ||
      !pack.tools.length ||
      (mount && pack.tools.every((tool) => tool.route?.toolName === UNAVAILABLE_TOOL))
    )
      throw new Error("Unknown or unauthorized MCP pack");
    const mounts = await this.scope(context);
    if (mount) mounts.set(pack.server.id, pack.server.revision);
    else mounts.delete(pack.server.id);
    return {
      serverSlug: pack.server.slug,
      mounted: mount,
      toolCount: mount ? pack.tools.length : 0,
    };
  }

  clear() {
    this.threads.clear();
    this.operations = new WeakMap();
  }
}
