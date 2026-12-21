import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import type { Context, Hono } from "hono";
import { Hono as HonoApp } from "hono";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import type { BotAccessDb, BotFileAccessKind, BotFileDecision, SessionFor } from "./model.js";
import { BotAccessError, conversationEntry, fileId, identifier, searchTerm } from "./model.js";
import type { BotAccessStore } from "./store.js";
import {
  accessibleBot,
  authorizeBotFileAccess,
  ensureMemberBotConversation,
  findProjectBot,
  listProjectBots,
  poolBotAccessStore,
} from "./store.js";

/** Mounted by `mount.ts` through the standard Torchling route helper. */
export const botAccessPath = "/api/v1/torchling/bot-access";
const bodyLimit = 16_384;

export type BotAccessRoutesDeps = {
  /** The one enterprise this deployment serves. Never read from a request. */
  org: string;
  /** `env.webOrigin`: a write request must match its origin. */
  origin: string;
  store: BotAccessStore;
  sessionFor: SessionFor;
};

function noStore(c: Context) {
  c.header("Cache-Control", "private, no-store");
  c.header("Vary", "Cookie");
}

/** A write must come from the deployment's own origin and carry JSON, as the sibling routes do. */
function writeGuard(c: Context, origin: string): Response | null {
  if (c.req.header("origin") !== new URL(origin).origin) {
    return c.json({ error: "请求来源无效", code: "INVALID_ORIGIN" }, 403);
  }
  if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json") {
    return c.json({ error: "需要 JSON 请求", code: "JSON_REQUIRED" }, 415);
  }
  return null;
}

async function currentSession(c: Context, deps: BotAccessRoutesDeps): Promise<Actor> {
  const session = await deps.sessionFor(c.req.raw);
  if (!session) throw new BotAccessError(401);
  return session.actor;
}

/** A malformed body is the caller's 400; every other failure keeps propagating. */
async function readEntry(c: Context) {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch (failure) {
    if (failure instanceof SyntaxError) throw new BotAccessError(400);
    throw failure;
  }
  const parsed = conversationEntry.safeParse(raw);
  if (!parsed.success) throw new BotAccessError(400);
  return parsed.data;
}

function pathIdentifier(c: Context, name: string): string {
  const parsed = identifier.safeParse(c.req.param(name));
  if (!parsed.success) throw new BotAccessError(400);
  return parsed.data;
}

/** The project a file route is looking through; absent means the Bot-wide scope. */
function optionalProject(c: Context): string | null {
  const raw = c.req.query("project");
  if (!raw) return null;
  const parsed = identifier.safeParse(raw);
  if (!parsed.success) throw new BotAccessError(400);
  return parsed.data;
}

function reviewConversation(c: Context): string | undefined {
  const values = c.req.queries("conversation");
  if (!values) return undefined;
  const id = fileId.safeParse(values[0]);
  if (!id.success || values.length !== 1 || c.req.query("project") !== undefined)
    throw new BotAccessError(404);
  return id.data;
}

function optionalQuery(c: Context): string | null {
  const raw = c.req.query("q");
  if (raw === undefined) return null;
  const parsed = searchTerm.safeParse(raw);
  if (!parsed.success) throw new BotAccessError(400);
  return parsed.data;
}

function denyFor(kind: BotFileAccessKind, reason: BotFileDecision["reason"]): BotAccessError {
  if (kind === "read" || kind === "legacyLink") return new BotAccessError(404);
  return new BotAccessError(reason === "bot-unavailable" ? 404 : 403);
}

function attachment(name: string): string {
  return (
    "attachment; filename*=UTF-8''" +
    encodeURIComponent(name).replace(
      /['()*]/g,
      (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    )
  );
}

async function fileAccess(
  deps: BotAccessRoutesDeps,
  request: {
    org: string;
    userId: string;
    botId: string;
    kind: BotFileAccessKind;
    reviewConversation?: string;
    fileId?: string | null;
    projectId?: string | null;
    query?: string | null;
  },
): Promise<BotFileDecision> {
  return deps.store.transaction((db: BotAccessDb) => authorizeBotFileAccess(db, request));
}

async function answer(c: Context, run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (failure) {
    if (failure instanceof BotAccessError) {
      return c.json({ error: failure.message, code: failure.code }, failure.status);
    }
    throw failure;
  }
}

/**
 * The Bot access routes. A caller can only mount them through `mountTorchlingBotAccess`; the
 * tests call this directly with an in-memory store.
 */
export function createBotAccessRoutes(deps: BotAccessRoutesDeps): Hono {
  const api = new HonoApp();

  // The approved-project projection. A member sees only Bots in the approved project Space they
  // belong to; a non-member receives the same empty list as an empty project, so existence is
  // not disclosed.
  api.get("/projects/:project/bots", (c) =>
    answer(c, async () => {
      noStore(c);
      const actor = await currentSession(c, deps);
      const projectId = pathIdentifier(c, "project");
      const bots = await deps.store.transaction((db) =>
        listProjectBots(db, { org: deps.org, userId: actor.userId, projectId }),
      );
      return c.json({ projectId, bots });
    }),
  );

  api.get("/projects/:project/bots/:bot", (c) =>
    answer(c, async () => {
      noStore(c);
      const actor = await currentSession(c, deps);
      const projectId = pathIdentifier(c, "project");
      const botId = pathIdentifier(c, "bot");
      const bot = await deps.store.transaction((db) =>
        findProjectBot(db, { org: deps.org, userId: actor.userId, projectId, botId }),
      );
      if (!bot) throw new BotAccessError(404);
      return c.json({ bot });
    }),
  );

  // Member-initiated first send. Both entry points claim the same member × Bot key.
  api.post("/projects/:project/bots/:bot/conversation", requestBodyLimit(bodyLimit), (c) =>
    answer(c, async () => {
      noStore(c);
      const guard = writeGuard(c, deps.origin);
      if (guard) return guard;
      const actor = await currentSession(c, deps);
      const projectId = pathIdentifier(c, "project");
      const botId = pathIdentifier(c, "bot");
      const { entry } = await readEntry(c);
      // The project check and the claim share one transaction, so a revocation committed before
      // the lock is observed by the claim and an old conversation is never handed back.
      const claimed = await deps.store.transaction(async (db) => {
        const bot = await findProjectBot(db, {
          org: deps.org,
          userId: actor.userId,
          projectId,
          botId,
        });
        if (!bot) return null;
        return ensureMemberBotConversation(db, {
          org: deps.org,
          botId,
          memberId: actor.userId,
        });
      });
      if (!claimed) throw new BotAccessError(404);
      return c.json({ conversationId: claimed.id, created: claimed.created, entry });
    }),
  );

  // Bot-push or management entry point. It resolves the same conversation for the same member.
  api.post("/bots/:bot/conversation", requestBodyLimit(bodyLimit), (c) =>
    answer(c, async () => {
      noStore(c);
      const guard = writeGuard(c, deps.origin);
      if (guard) return guard;
      const actor = await currentSession(c, deps);
      const botId = pathIdentifier(c, "bot");
      const { entry } = await readEntry(c);
      const claimed = await deps.store.transaction(async (db) => {
        const bot = await accessibleBot(db, { org: deps.org, userId: actor.userId, botId });
        if (!bot) return null;
        return ensureMemberBotConversation(db, { org: deps.org, botId, memberId: actor.userId });
      });
      if (!claimed) throw new BotAccessError(404);
      return c.json({ conversationId: claimed.id, created: claimed.created, entry });
    }),
  );

  const fileList = (kind: BotFileAccessKind) => async (c: Context) => {
    noStore(c);
    const actor = await currentSession(c, deps);
    const botId = pathIdentifier(c, "bot");
    const decision = await fileAccess(deps, {
      org: deps.org,
      userId: actor.userId,
      botId,
      kind,
      reviewConversation: reviewConversation(c),
      projectId: optionalProject(c),
      query: kind === "search" ? optionalQuery(c) : null,
    });
    if (!decision.allowed) throw denyFor(kind, decision.reason);
    return c.json({
      botId,
      files: decision.files,
      ...(c.req.query("conversation") !== undefined ? { readOnly: true, canSend: false } : {}),
    });
  };

  // File entries. The guard runs before every one; a member who can open the conversation but
  // holds no file grant receives no name, metadata or bytes from any of them.
  api.get("/bots/:bot/files", (c) => answer(c, () => fileList("list")(c)));
  api.get("/bots/:bot/files/search", (c) => answer(c, () => fileList("search")(c)));
  api.get("/bots/:bot/file-config", (c) => answer(c, () => fileList("config")(c)));
  api.get("/bots/:bot/shared-files", (c) => answer(c, () => fileList("sharedSpace")(c)));

  const readFile = (kind: "read" | "legacyLink") => async (c: Context) => {
    noStore(c);
    const actor = await currentSession(c, deps);
    const botId = pathIdentifier(c, "bot");
    const file = fileId.safeParse(c.req.param("file"));
    if (!file.success) throw new BotAccessError(404);
    const decision = await fileAccess(deps, {
      org: deps.org,
      userId: actor.userId,
      botId,
      kind,
      fileId: file.data,
      reviewConversation: reviewConversation(c),
      projectId: optionalProject(c),
    });
    if (!decision.allowed || decision.content === null) {
      // A revoked grant, a wrong account and a never-granted file answer identically.
      throw denyFor(kind, decision.reason);
    }
    c.header("Content-Type", "application/octet-stream");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Content-Disposition", attachment(decision.contentName ?? file.data));
    return c.body(new Uint8Array(decision.content));
  };

  api.get("/bots/:bot/files/:file", (c) => answer(c, () => readFile("read")(c)));
  // An old or shared link is the same read: it re-checks the current grant and cannot be replayed
  // from a cached answer.
  api.get("/bots/:bot/files/:file/legacy", (c) => answer(c, () => readFile("legacyLink")(c)));

  return api;
}

/**
 * Register the Bot access routes on the API. The project manager adds this call beside the other
 * `mountTorchling*` calls once the migration is applied; the module never mounts itself and never
 * touches global state. `store` is injectable for tests and defaults to the pool transaction.
 */
export function mountTorchlingBotAccess(
  app: Hono,
  jobPool: Pool,
  origin: string,
  prisma: PrismaClient,
  sessionFor: SessionFor,
  store: BotAccessStore = poolBotAccessStore(jobPool),
) {
  void prisma;
  const org = companyWorkspaceOrg();
  if (!org) return;
  app.route(botAccessPath, createBotAccessRoutes({ org, origin, store, sessionFor }));
}
