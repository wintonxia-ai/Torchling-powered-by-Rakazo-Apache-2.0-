import { createHash } from "node:crypto";
import { attachmentComputerPath } from "@rakazo/core";
import type { PrismaClient, Run } from "@rakazo/db";
import { companyWorkspaceOrg, readMessageBlocks } from "@rakazo/db";
import { z } from "zod";
import type { ToolHandler } from "../runs/tools/run-tool-gate.js";
import { extractText, verifyAttachmentTopicAccess } from "./attachment-text.js";
import { storageInput } from "./contracts.js";
import { extractSpaceFileExcerptAsync } from "./extract-space-text.js";
import { extractPdfDocument, formatPdfPages, searchPdfDocument } from "./pdf-extract.js";
import { readSpaceDocument } from "./space-document-reader.js";
import { spaceTools, storageNames } from "./storage.tool-definition.js";
import {
  extractXlsxWorkbook,
  formatXlsxSheetStatsHeader,
  MAX_XLSX_FILE_BYTES,
  readXlsxRows,
  searchXlsxWorkbook,
} from "./xlsx-extract.js";

type Caller = Pick<Run, "id" | "userId" | "botId" | "spaceId" | "trigger"> & {
  threadId?: string;
};

async function shared(
  db: Pick<PrismaClient, "$queryRaw">,
  org: string,
  run: Caller,
  op: string,
  input: object,
) {
  const [row] = await db.$queryRaw<
    { data: unknown }[]
  >`SELECT torchling_governance.files(${org},NULL,${op},${JSON.stringify(input)}::jsonb,${run.botId},${run.id}) AS data`;
  return row?.data;
}

// A raw entry can outlive a document revocation or an edited revision. Bind
// the legacy id to the two live, fenced grants, then compare the stored bytes
// with the current revision. Unprojected entries cannot be verified here.
async function checkedEntry(
  db: PrismaClient,
  org: string,
  run: Caller,
  space: string,
  op: "read" | "list",
  args: { id?: string },
) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.org_id',${org},true),set_config('app.bot_id',${run.botId},true)`;
    const permitted = () => tx.$queryRaw<
      { id: string; sha256: string; name: string; documentId: string; revisionId: string }[]
    >`
    SELECT a.legacy_ref AS id,a.sha256,a.file_name AS name,a.id as "documentId",a.current_revision_id as "revisionId"
    FROM torchling_governance.a_doc_assets a
    JOIN torchling_governance.a_doc_access_grants h ON h.org=a.org AND h.doc_id=a.id AND h.bot_id IS NULL
    JOIN torchling_governance.a_doc_access_grants b ON b.org=a.org AND b.doc_id=a.id AND b.bot_id=${run.botId}
    WHERE a.org=${org} AND h.subject_user_id=${run.userId} AND b.subject_user_id=h.subject_user_id
      AND h.revoked_at IS NULL AND b.revoked_at IS NULL
      AND b.member_id=h.member_id AND h.conversation_id IS NULL AND b.conversation_id IS NULL
      AND a.source_file_space_id=${space} AND a.source_kind='file_space_entry' AND a.legacy_ref IS NOT NULL
      AND (a.space_id IS NULL OR a.space_id=${run.spaceId})
      AND (a.source_project_id IS NULL OR a.source_project_id=${run.spaceId})
      AND ((a.owner_kind='project_disk' AND a.source_project_id=${run.spaceId} AND a.owner_object_id=${run.spaceId})
        OR (a.owner_kind IN ('private_disk','ai_org_disk') AND a.owner_object_id=${space} AND a.source_project_id IS NULL))
      AND a.customer_id IS NULL AND a.bot_id IS NULL AND a.conversation_id IS NULL AND a.source_group_id IS NULL
      AND NOT EXISTS(SELECT FROM torchling_governance.a_doc_revocation_fences f WHERE f.org=a.org AND
        ((f.scope_kind='file_space' AND f.scope_key=a.source_file_space_id AND f.fence_seq>least(h.file_space_fence_seq,b.file_space_fence_seq))
        OR (f.scope_kind='space' AND f.scope_key=a.space_id AND f.fence_seq>least(h.space_fence_seq,b.space_fence_seq))
        OR (f.scope_kind='project' AND f.scope_key=a.source_project_id AND f.fence_seq>least(h.project_fence_seq,b.project_fence_seq))))
      AND (${op}='list' OR a.legacy_ref=${args.id ?? null})`;
    if (op === "read" && !(await permitted()).length) throw Error("Document unavailable");
    const data = await shared(tx, org, run, op, { ...args, space });
    // Recheck after I/O before returning any extracted text or file names.
    const allowed = await permitted();
    const byId = new Map(allowed.map((a) => [a.id, a]));
    const doc = args.id && byId.get(args.id);
    if (op === "list") {
      const entry = z
        .object({ id: z.string(), folder: z.boolean(), name: z.string() })
        .passthrough();
      const page = z.object({ rows: z.array(entry), folders: z.array(entry) }).parse(data);
      return {
        ...page,
        rows: page.rows.filter((r) => r.folder || byId.get(r.id)?.name === r.name),
      };
    }
    const file = z.object({ name: z.string(), content: z.string(), media: z.string() }).parse(data);
    if (doc && file.name === doc.name && file.media === "application/x-torchling-document")
      return { marker: doc };
    if (
      !doc ||
      doc.name !== file.name ||
      createHash("sha256").update(Buffer.from(file.content, "base64")).digest("hex") !== doc.sha256
    )
      throw Error("Document changed");
    return data;
  });
}

const catalog = z.object({
  spaces: z.array(
    z.object({ permission: z.string(), id: z.string(), name: z.string(), kind: z.string() }),
  ),
});

// A file-space UUID is different from its native workspace id. Only the
// authenticated run's live catalog knows both the mapping and the Bot grant.
export async function privateWriteDisk(
  db: Pick<PrismaClient, "$queryRaw">,
  org: string,
  run: Caller,
) {
  if (run.trigger !== "user") return;
  const result = catalog
    .extend({
      org: z.literal(org),
      uid: z.literal(run.userId),
      spaces: z.array(catalog.shape.spaces.element.extend({ native: z.string().nullish() })),
    })
    .safeParse(await shared(db, org, run, "catalog", {}));
  const disks = result.data?.spaces.filter(
    (s) =>
      s.kind === "private" &&
      s.native === run.spaceId &&
      s.permission === "manage" &&
      UUID_RE.test(s.id),
  );
  return disks?.length === 1 ? disks[0]?.id : undefined;
}

async function threadHasAttachments(db: PrismaClient, run: Caller): Promise<boolean> {
  if (typeof db.artifact?.findFirst !== "function") return false;
  try {
    const found = await db.artifact.findFirst({
      where: {
        spaceId: run.spaceId,
        userId: run.userId,
        botId: run.botId,
        groupId: null,
      },
      select: { id: true },
    });
    return Boolean(found);
  } catch {
    return false;
  }
}

export async function selectStorageTools(
  db: PrismaClient,
  run: Caller,
  options?: { hasAttachments?: boolean },
) {
  const org = companyWorkspaceOrg();
  if (!org || run.trigger !== "user" || process.env.AGENT_RUNTIME !== "pi") return [];

  const hasAttachments =
    options?.hasAttachments !== undefined
      ? options.hasAttachments
      : await threadHasAttachments(db, run);

  let spaces: z.infer<typeof catalog>["spaces"] = [];
  try {
    spaces = catalog.parse(await shared(db, org, run, "catalog", {})).spaces;
  } catch {
    // Older schemas and unverified message authors expose no WeDrive space tools,
    // while attachment_read remains available whenever the current thread carries attachments.
    spaces = [];
  }

  return spaceTools.filter((t) => {
    if (t.name === "attachment_read") return hasAttachments;
    return t.readOnly ? spaces.length > 0 : spaces.some((s) => s.permission === "manage");
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function normalizeOptionalStorageArgs(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const next: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  for (const key of ["space", "parent", "q", "sheet", "query"] as const) {
    if (typeof next[key] === "string" && next[key].trim() === "") {
      delete next[key];
    }
  }
  return next;
}

const input = storageInput.omit({ media: true, content: true, view: true }).extend({
  space: z.uuid().optional(),
  offset: z.int().nonnegative().optional(),
  action: z.enum(["rename", "move", "trash", "mkdir", "upload", "edit", "restore"]).optional(),
  text: z.string().max(64000).optional(),
});

const attachmentReadInput = z.strictObject({
  artifactId: z.string().trim().min(1).max(200),
  mode: z.enum(["summary", "pages", "rows", "search"]).optional(),
  pageStart: z.int().min(1).max(5000).optional(),
  pageEnd: z.int().min(1).max(5000).optional(),
  sheet: z.string().trim().min(1).max(200).optional(),
  rowStart: z.int().min(1).max(200000).optional(),
  rowEnd: z.int().min(1).max(200000).optional(),
  query: z.string().trim().min(1).max(200).optional(),
  limit: z.int().min(1).max(100).optional(),
});

async function excerpt(data: unknown, offset = 0, signal?: AbortSignal) {
  const { name, content, media } = z
    .object({ name: z.string(), content: z.string(), media: z.string() })
    .parse(data);
  const bytes = Buffer.from(content, "base64");
  return extractSpaceFileExcerptAsync(name, media, bytes, offset, signal);
}

const MAX_ATTACHMENT_READ_CHARS = 16_000;
const MAX_PDF_PAGES_PER_CALL = 20;

async function executeAttachmentRead(
  ctx: Parameters<ToolHandler>[0],
  org: string,
  rawArgs: Record<string, unknown>,
) {
  const { run, deps } = ctx;
  const denied = { error: "Attachment access denied", status: 403 };
  if (!deps.artifacts || !run.threadId || !run.userId || !run.spaceId || !run.botId) return denied;

  const parsed = attachmentReadInput.safeParse(rawArgs);
  if (!parsed.success) {
    return { error: "Invalid attachment_read arguments", status: 400 };
  }
  const args = parsed.data;
  const scope = {
    spaceId: run.spaceId,
    userId: run.userId,
    botId: run.botId,
    threadId: run.threadId,
  };

  const owner = { userId: run.userId, spaceId: run.spaceId, botId: run.botId, groupId: null };
  const verifyScope = async () => {
    const messages = await deps.prisma.message.findMany({
      where: {
        threadId: run.threadId,
        role: "user",
        OR: [{ authorUserId: run.userId }, { authorUserId: null }],
        thread: {
          userId: run.userId,
          spaceId: run.spaceId,
          botId: run.botId,
          groupId: null,
          helperBotId: null,
          externalConversationId: null,
          bot: { archivedAt: null, userId: run.userId },
          space: {
            organizationId: org,
            pausedAt: null,
            deletingAt: null,
            memberships: { some: { organizationId: org, userId: run.userId } },
          },
        },
      },
      orderBy: { seq: "desc" },
      select: { id: true, seq: true, blocks: true },
    });
    // The newest occurrence of an ID determines its topic. Aliases never query outside this set.
    const files = new Map<string, number>();
    for (const message of messages) {
      const { blocks, intact } = readMessageBlocks(message);
      if (!intact) return;
      for (const block of blocks) {
        if (block.kind !== "file") continue;
        if (typeof block.artifactId !== "string" || !block.artifactId) return;
        if (!files.has(block.artifactId)) files.set(block.artifactId, message.seq);
      }
    }
    if (!files.size) return;
    const ref = args.artifactId;
    let id = ref;
    if (!files.has(ref)) {
      const candidates = await deps.prisma.artifact.findMany({
        where: { ...owner, id: { in: [...files.keys()] } },
        select: { id: true, storageKey: true, name: true, mimeType: true },
      });
      const matches = candidates.filter(
        (file) =>
          file.storageKey === ref ||
          attachmentComputerPath(file.id, file.mimeType) === ref ||
          (!/[\\/]/.test(ref) && file.name === ref),
      );
      if (matches.length !== 1) return;
      id = matches[0]!.id;
    }
    const seq = files.get(id);
    if (seq === undefined || !(await verifyAttachmentTopicAccess(deps.prisma, org, scope, seq)))
      return;
    return id;
  };

  const id = await verifyScope();
  if (!id) return denied;
  const row = await deps.prisma.artifact.findFirst({ where: { ...owner, id } });
  if (!row || row.id !== id || row.size > MAX_XLSX_FILE_BYTES) return denied;

  const bytes = await deps.artifacts.get(row.storageKey, ctx.context);
  if (
    bytes.byteLength !== row.size ||
    createHash("sha256").update(bytes).digest("hex") !== row.hash
  ) {
    return denied;
  }

  // Recheck scope after I/O before returning any extracted text.
  if ((await verifyScope()) !== id) return denied;

  const isPDF = /\.pdf$/i.test(row.name) || row.mimeType === "application/pdf";
  const isXlsx =
    /\.xlsx$/i.test(row.name) ||
    row.mimeType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  if (isPDF) {
    const mode =
      args.mode ??
      (args.query
        ? "search"
        : args.pageStart !== undefined || args.pageEnd !== undefined
          ? "pages"
          : "summary");

    if (mode === "search") {
      if (!args.query) return { error: "mode='search' requires query", status: 400 };
      const doc = await extractPdfDocument(bytes, {
        maxBytes: MAX_XLSX_FILE_BYTES,
        signal: ctx.context.signal,
      });
      const found = searchPdfDocument(doc, args.query, args.limit ?? 20);
      return {
        artifactId: row.id,
        name: row.name,
        kind: "pdf",
        totalPages: doc.totalPages,
        query: args.query,
        ...found,
        untrustedContent: true,
      };
    }

    const pageStart = Math.max(1, args.pageStart ?? 1);
    const defaultSpan = mode === "summary" ? 3 : 5;
    const requestedEnd = args.pageEnd ?? pageStart + defaultSpan - 1;
    const boundedEnd = Math.min(requestedEnd, pageStart + MAX_PDF_PAGES_PER_CALL - 1);
    const doc = await extractPdfDocument(bytes, {
      pageStart,
      pageEnd: boundedEnd,
      maxBytes: MAX_XLSX_FILE_BYTES,
      signal: ctx.context.signal,
    });
    const fullText = formatPdfPages(doc);
    const content = fullText.slice(0, MAX_ATTACHMENT_READ_CHARS);
    const actualStart = doc.pages[0]?.page ?? pageStart;
    const actualEnd = doc.pages[doc.pages.length - 1]?.page ?? actualStart;
    const truncated =
      content.length < fullText.length || actualEnd < doc.totalPages || doc.truncatedByPageLimit;

    return {
      artifactId: row.id,
      name: row.name,
      kind: "pdf",
      totalPages: doc.totalPages,
      readRange: { pageStart: actualStart, pageEnd: actualEnd, totalPages: doc.totalPages },
      pages: doc.pages,
      ...(doc.ocrRequiredPages.length ? { ocrRequiredPages: doc.ocrRequiredPages } : {}),
      content,
      truncated,
      untrustedContent: true,
    };
  }

  if (isXlsx) {
    const workbook = extractXlsxWorkbook(bytes);
    const stats = workbook.sheets.map((sheet) => sheet.stats);
    const preEvaluatedSummary = {
      totalRows: stats.reduce((rows, sheet) => rows + sheet.totalRows, 0),
      sheets: stats.map(
        ({ name, totalRows, numericColumns, summaryRows, unresolvedFormulaCount }) => ({
          name,
          totalRows,
          unresolvedFormulaCount,
          numericColumns: numericColumns.map(({ column, header, numericCount, sum }) => ({
            column,
            header,
            numericCount,
            sum,
          })),
          summaryRows: summaryRows.map(({ row, cells }) => ({ row, cells })),
        }),
      ),
    };
    const note = stats.some((sheet) => sheet.unresolvedFormulaCount)
      ? "部分公式未求值，数值列统计仅包含已解析值，不能视为完整总价。无需调用 Shell 或 Python。"
      : "各工作表总计已按全量行预求值，请直接引用，无需调用 Shell 或 Python 复算。";
    const summary = {
      preEvaluatedSummary,
      note,
      totalSheets: workbook.totalSheets,
      sheetNames: workbook.sheetNames,
      stats,
    };
    const mode =
      args.mode ??
      (args.query
        ? "search"
        : args.rowStart !== undefined || args.rowEnd !== undefined
          ? "rows"
          : "summary");

    if (mode === "search") {
      if (!args.query) return { error: "mode='search' requires query", status: 400 };
      const found = searchXlsxWorkbook(workbook, args.query, {
        sheet: args.sheet,
        limit: args.limit ?? 30,
      });
      return {
        artifactId: row.id,
        name: row.name,
        kind: "xlsx",
        ...summary,
        query: args.query,
        ...found,
        untrustedContent: true,
      };
    }

    const slice = readXlsxRows(workbook, {
      sheet: args.sheet,
      rowStart: args.rowStart ?? 1,
      rowEnd: args.rowEnd ?? (mode === "summary" ? 40 : (args.rowStart ?? 1) + 99),
      maxChars: MAX_ATTACHMENT_READ_CHARS,
    });
    const targetSheet = workbook.sheets.find((s) => s.name === slice.sheet)!;
    return {
      artifactId: row.id,
      name: row.name,
      kind: "xlsx",
      ...summary,
      sheet: slice.sheet,
      totalRows: slice.stats.totalRows,
      readRange: slice.readRange,
      content: `${formatXlsxSheetStatsHeader(targetSheet)}\n${slice.content}`,
      truncated: slice.truncated,
      untrustedContent: true,
    };
  }

  // Plain text / CSV / Markdown
  const text = await extractText(row.name, bytes);
  const lines = text.split("\n");
  const mode =
    args.mode ??
    (args.query
      ? "search"
      : args.rowStart !== undefined || args.rowEnd !== undefined
        ? "rows"
        : "summary");

  if (mode === "search") {
    if (!args.query) return { error: "mode='search' requires query", status: 400 };
    const needle = args.query.toLowerCase();
    const cap = Math.max(1, Math.min(100, args.limit ?? 30));
    const matches: { row: number; text: string }[] = [];
    let matchCount = 0;
    for (let idx = 0; idx < lines.length; idx++) {
      if (lines[idx]!.toLowerCase().includes(needle)) {
        matchCount++;
        if (matches.length < cap) matches.push({ row: idx + 1, text: lines[idx]! });
      }
    }
    return {
      artifactId: row.id,
      name: row.name,
      kind: "text",
      totalRows: lines.length,
      query: args.query,
      matchCount,
      matches,
      truncated: matchCount > matches.length,
      untrustedContent: true,
    };
  }

  const rowStart = Math.max(1, Math.min(lines.length, args.rowStart ?? 1));
  const rowEnd = Math.max(
    rowStart,
    Math.min(lines.length, args.rowEnd ?? rowStart + (mode === "summary" ? 59 : 199)),
  );
  const selected = lines.slice(rowStart - 1, rowEnd).join("\n");
  const content = selected.slice(0, MAX_ATTACHMENT_READ_CHARS);
  return {
    artifactId: row.id,
    name: row.name,
    kind: "text",
    totalRows: lines.length,
    readRange: { rowStart, rowEnd, totalRows: lines.length },
    content,
    truncated: content.length < selected.length || rowEnd < lines.length,
    untrustedContent: true,
  };
}

export const executeStorageTool: ToolHandler = async (ctx, call) => {
  const { run, deps, bot } = ctx;
  const org = companyWorkspaceOrg();
  const denied = { error: "Storage access denied", status: 403 };
  const perform = async () => {
    if (
      !org ||
      run.botId !== bot.id ||
      run.trigger !== "user" ||
      !storageNames.has(call.name) ||
      !ctx.tools.offered.some((t) => !t.route && t.name === call.name)
    )
      return denied;
    const normalized = normalizeOptionalStorageArgs(call.args);
    if (call.name === "attachment_read") {
      const result = await executeAttachmentRead(ctx, org, normalized);
      return "error" in result ? result : { status: 200, ...result };
    }
    if (typeof normalized.space === "string" && !UUID_RE.test(normalized.space)) {
      return {
        error:
          "Invalid space id: call space_list() with no arguments to get the authorized space UUID",
        status: 400,
      };
    }
    if (typeof normalized.parent === "string" && !UUID_RE.test(normalized.parent)) {
      return {
        error:
          "Invalid parent folder id: pass a folder UUID returned by space_list, or omit parent and use q to search by filename",
        status: 400,
      };
    }
    if (typeof normalized.space === "string" && normalized.parent === normalized.space) {
      delete normalized.parent;
    }
    const { space, text, action, offset, ...fields } = input.parse(normalized);
    const args = {
      ...fields,
      ...(text !== undefined
        ? { content: Buffer.from(text).toString("base64"), media: "text/plain" }
        : {}),
    };
    if (call.name === "space_list" && !space)
      return catalog.parse(await shared(deps.prisma, org, run, "catalog", {}));
    const op = call.name === "space_list" ? "list" : call.name === "space_read" ? "read" : action;
    if (!space || !op) return denied;
    if (op !== "read" && op !== "list")
      return shared(deps.prisma, org, run, op, { ...args, space });
    // Only the caller's live catalog can select a disk policy. files()
    // rechecks the run and both grants, including the HybridOrg root filter.
    const { spaces } = catalog.parse(await shared(deps.prisma, org, run, "catalog", {}));
    const kind = spaces.find((s) => s.id === space)?.kind;
    if (kind === "public-bot" || kind === "company") {
      const file = await shared(deps.prisma, org, run, op, { ...args, space });
      return op === "read" ? excerpt(file, offset, ctx.context.signal) : file;
    }
    if (kind !== "project" && kind !== "private" && kind !== "ai-org") return denied;
    const data = await checkedEntry(deps.prisma, org, run, space, op, args);
    if (op === "read" && args.id) {
      const ref = z
        .object({
          marker: z.object({ name: z.string(), documentId: z.uuid(), revisionId: z.uuid() }),
        })
        .safeParse(data);
      if (ref.success) {
        const { marker } = ref.data;
        const result = await readSpaceDocument(ctx, {
          ...marker,
          space,
          entry: args.id,
          offset: offset ?? 0,
        });
        return {
          ...marker,
          ...result,
          truncated: result.nextOffset !== undefined,
          untrustedContent: true,
        };
      }
    }
    return op === "read" ? excerpt(data, offset, ctx.context.signal) : data;
  };
  let result: unknown;
  try {
    result = await perform();
  } catch {
    result = denied;
  }
  return call.finish(result);
};
