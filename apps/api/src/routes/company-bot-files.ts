import { randomUUID } from "node:crypto";
import { publishThenCommit } from "@rakazo/adapters/doc-engine";
import type { Pool } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import { registerAsset, removeBotDocument } from "@rakazo/db/doc-engine";
import type { Context } from "hono";
import { identifyUpload, serveFile } from "./governance/rich-file-preview.js";
import { authorizeBotFileAccess } from "./torchling-bot-access/index.js";
import type { BotFileAccessKind, BotFileDecision } from "./torchling-bot-access/model.js";
import { fileId, searchTerm } from "./torchling-bot-access/model.js";
import { safeName } from "./torchling-dialogues/files.js";
import { configured, identify } from "./torchling-documents/acl-and-tickets.js";
import { publicBotEntries } from "./torchling-documents/revisions-and-stream.js";
import { fenceRemovedFile, referenced } from "./torchling-documents/revocation-sync.js";

function requestedKind(c: Context): BotFileAccessKind {
  if (!c.req.param("file")) {
    const view = c.req.query("view");
    if (c.req.query("q") !== undefined) return "search";
    if (view === "config") return "config";
    if (view === "shared") return "sharedSpace";
    return "list";
  }
  return c.req.query("legacy") === "1" ? "legacyLink" : "read";
}

function refusal(
  c: Context,
  kind: BotFileAccessKind,
  reason?: BotFileDecision["reason"],
): Response {
  if (kind === "read" || kind === "legacyLink") return c.json({ error: "文件不可用" }, 403);
  return c.json({ error: "无权访问该 Bot 的文件" }, reason === "bot-unavailable" ? 404 : 403);
}

export async function handleBotFileEntry(
  c: Context,
  tx: Pick<Pool, "query">,
  bot: string,
  uid: string,
  kind: BotFileAccessKind,
  scope: {
    sessionId?: string;
    publisher?: boolean;
    reviewConversation?: string;
    fileId?: string | null;
    query?: string | null;
  } = {},
): Promise<Response> {
  const org = companyWorkspaceOrg();
  const decision = org
    ? await authorizeBotFileAccess(tx, {
        org,
        userId: uid,
        botId: bot,
        reviewConversation: scope.reviewConversation,
        kind,
        fileId: scope.fileId ?? null,
        projectId: null,
        query: kind === "search" ? (scope.query ?? null) : null,
      })
    : null;

  const docs = org ? configured(org) : undefined;
  const native =
    docs &&
    scope.sessionId &&
    !scope.reviewConversation &&
    (decision?.allowed || decision?.reason === "file-not-granted")
      ? await publicBotEntries(
          docs,
          await identify(docs, uid, scope.sessionId, bot),
          bot,
          scope.fileId,
          scope.query,
        )
      : [];
  const item = native[0];
  if (item && scope.fileId)
    return serveFile(c, { name: item.name, mime: item.mime, size: item.bytes }, item.read);
  if (!decision?.allowed && !item) {
    if (
      scope.publisher &&
      decision?.reason === "file-not-granted" &&
      (kind === "list" || kind === "sharedSpace")
    )
      c.header("X-Torchling-Can-Publish", "1");
    return refusal(c, kind, decision?.reason);
  }
  if (kind === "read" || kind === "legacyLink") {
    if (!decision || decision.content === null || decision.contentName === null) {
      return refusal(c, kind, "file-not-granted");
    }

    const bytes = Buffer.from(decision.content);
    return serveFile(
      c,
      {
        name: decision.contentName,
        mime: identifyUpload(decision.contentName, bytes) ?? "application/octet-stream",
        size: bytes.length,
      },
      async (offset, len) => bytes.subarray(offset, offset + len),
    );
  }
  return c.json({
    files: [
      ...native.map(({ id, name, bytes, createdAt }) => ({ id, name, bytes, createdAt })),
      ...(decision?.files ?? []),
    ],
    ...(scope.reviewConversation ? { readOnly: true, canSend: false } : {}),
  });
}

export async function handleSharedFiles(
  c: Context,
  tx: Pick<Pool, "query">,
  bot: string,
  uid: string,
  canEdit: boolean,
  reviewConversation?: string,
  sessionId?: string,
): Promise<Response> {
  if (c.req.method === "POST") {
    if (!canEdit) return c.json({ error: "仅岗位负责人或企业管理员可发布文件" }, 403);
    const name = safeName(c.req.header("x-file-name"));
    if (!name) return c.json({ error: "文件名无效" }, 400);
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if (!identifyUpload(name, bytes)) return c.json({ error: "文件类型或大小不支持" }, 400);

    const org = companyWorkspaceOrg();
    if (!org || !sessionId) return refusal(c, "read");

    const d = configured(org);
    if (!d) return c.json({ code: "DOC_ENGINE_UNAVAILABLE" }, 503);
    const actor = await identify(d, uid, sessionId, bot),
      docId = randomUUID(),
      id = docId;
    await publishThenCommit(
      d.store,
      { org, docId, namespace: "torchling-knowledge", name, bytes },
      (p) =>
        registerAsset(
          d.pool,
          actor,
          {
            id: docId,
            name,
            namespace: "torchling-knowledge",
            ownerKind: "bot_knowledge",
            ownerId: bot,
            sourceKind: "public_bot_file",
            legacyRef: id,
          },
          p,
          async () => ({ layer: "bot_post_explicit", perm: "read" }),
        ),
      (key) => referenced(d, key),
    );
    return c.json({ id }, 201);
  }
  const raw = c.req.param("file");
  if (!raw) {
    const kind = requestedKind(c);
    if (kind !== "search")
      return handleBotFileEntry(c, tx, bot, uid, kind, {
        sessionId,
        reviewConversation,
        publisher: canEdit,
      });
    const term = searchTerm.safeParse(c.req.query("q"));
    if (!term.success) return c.json({ error: "检索词无效" }, 400);
    return handleBotFileEntry(c, tx, bot, uid, kind, {
      sessionId,
      reviewConversation,
      query: term.data,
    });
  }
  const file = fileId.safeParse(raw);
  if (!file.success) return c.json({ error: "未找到文件" }, 404);
  if (c.req.method === "DELETE") {
    if (!canEdit) return c.json({ error: "无权撤下文件" }, 403);

    const company = companyWorkspaceOrg(),
      d = company ? configured(company) : undefined;
    if (
      d &&
      sessionId &&
      (await removeBotDocument(d.pool, await identify(d, uid, sessionId, bot), bot, file.data))
    )
      return c.json({ ok: true });
    const removed = await tx.query(
      "DELETE FROM torchling_governance.public_bot_files WHERE bot=$1 AND id=$2 RETURNING publisher",
      [bot, file.data],
    );

    if (removed.rowCount && company)
      await fenceRemovedFile(tx, company, file.data, uid, removed.rows[0]?.publisher);
    return removed.rowCount ? c.json({ ok: true }) : c.json({ error: "文件已撤下" }, 404);
  }
  return handleBotFileEntry(c, tx, bot, uid, requestedKind(c), {
    reviewConversation,
    sessionId,
    fileId: file.data,
  });
}
