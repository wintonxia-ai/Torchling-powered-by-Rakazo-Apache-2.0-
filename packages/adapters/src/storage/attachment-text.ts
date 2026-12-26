import { createHash, randomUUID } from "node:crypto";
import type {
  AdapterContext,
  ArtifactStore,
  ComputerRef,
  SandboxProvider,
} from "@rakazo/adapter-kit";
import type { MessageBlock } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, storedMessageBlocks } from "@rakazo/db";
import { extractPdfDocument, formatPdfPages } from "./pdf-extract.js";
import { attachmentData } from "./thread-artifacts.prompt.js";
import {
  extractXlsxWorkbook,
  formatXlsxCompactText,
  inspectWorkbook,
  MAX_XLSX_FILE_BYTES,
} from "./xlsx-extract.js";

const maxFile = MAX_XLSX_FILE_BYTES;
const decode = (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(b);
function reject(): never {
  throw Error("格式不支持、含外部引用或超出解析上限");
}

function csv(text: string) {
  const rows: string[] = [];
  let fields: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (!c) reject();
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === "," || c === "\n" || c === undefined) {
      fields.push(field);
      field = "";
      closed = false;
      if (fields.length > 1024 || rows.length > 50000) reject();
      if (c !== ",") {
        if (fields.some((v) => v.trim()))
          rows.push(`${String(rows.length + 1)} ${JSON.stringify(fields)}`);
        fields = [];
      }
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (c === '"' || closed) reject();
    else field += c;
  }
  return rows.join("\n");
}

export async function extractText(name: string, bytes: Uint8Array) {
  if (!bytes.length || bytes.length > maxFile) reject();
  if (/\.xlsx$/i.test(name)) {
    inspectWorkbook(bytes);
    const workbook = extractXlsxWorkbook(bytes);
    return formatXlsxCompactText(workbook);
  }
  if (/\.pdf$/i.test(name)) {
    const doc = await extractPdfDocument(bytes, { maxBytes: maxFile });
    return formatPdfPages(doc);
  }
  if (!/\.(md|txt|csv)$/i.test(name)) reject();
  const text = decode(bytes).replace(/\r\n?/g, "\n");
  if (text.includes("\0") || (text.match(/\n/g)?.length ?? 0) > 100000) reject();
  if (name.toLowerCase().endsWith(".csv")) return csv(text);
  if (!text.trim()) return "";
  return text
    .split("\n")
    .map((line, i) => `${String(i + 1)} ${line}`)
    .join("\n");
}

export async function pdfPages(
  sandbox: SandboxProvider,
  computer: ComputerRef,
  ctx: AdapterContext,
  path: string,
) {
  const execute = async (argv: string[]) => {
    let text = "",
      ok = false;
    for await (const e of sandbox.execute(computer, { argv, timeoutMs: 8000 }, ctx)) {
      if (e.type === "exit") ok = e.code === 0;
      if (e.type === "stdout") text += e.data;
      if (text.length > maxFile) reject();
    }
    if (!ok) reject();
    return text;
  };
  await execute(["pdftotext", "-v"]);
  const pages = await execute(["pdftotext", "-enc", "UTF-8", "-f", "1", "-l", "64", path, "-"]);
  return pages
    .split("\f")
    .map((p, i) => (p.trim() ? `第${i + 1}页 ${p.trim()}` : ""))
    .filter(Boolean)
    .join("\n");
}

type Scope = AdapterContext & { botId: string; threadId: string; messageId?: string };

/**
 * Verifies attachment topic/space authorization without modifying SQL:
 * - In personal workspaces, enforces torchling_governance.composer_topic() start_seq boundary.
 * - In AI organizations (which have no personal_workspaces row), verifies active membership in
 *   torchling_governance.ai_organizations + ai_org_members directly.
 */
export async function verifyAttachmentTopicAccess(
  prisma: Pick<PrismaClient, "$queryRaw">,
  org: string,
  scope: { spaceId: string; userId: string; botId: string; threadId: string },
  messageSeq: number,
): Promise<boolean> {
  const [topic] = await prisma.$queryRaw<
    { start_seq: number }[]
  >`SELECT start_seq FROM torchling_governance.composer_topic(${org},${scope.spaceId},${scope.userId},${scope.threadId})`;
  if (topic) {
    return messageSeq >= topic.start_seq;
  }
  const [aiOrg] = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT TRUE AS ok
    FROM torchling_governance.ai_organizations a
    JOIN torchling_governance.ai_org_members m ON m.ai_org = a.id
    WHERE a.org = ${org}
      AND a.owner_id = ${scope.userId}
      AND a.space_id = ${scope.spaceId}
      AND m.bot = ${scope.botId}
      AND a.paused_at IS NULL
      AND a.archived_at IS NULL
    LIMIT 1`;
  return aiOrg?.ok === true;
}

type Segment = {
  key: string;
  expires: number;
  artifact: string;
  messageId: string;
  hash: string;
  length: number;
};
const handles = new Map<string, Segment>();

function detectPageRangeFromSlice(slice: string, totalPages: number) {
  const matches = Array.from(slice.matchAll(/(?:^|\n)第(\d+)页\b/g), (m) => Number(m[1]));
  if (!matches.length) return { pageStart: 1, pageEnd: Math.min(1, totalPages), totalPages };
  return {
    pageStart: matches[0]!,
    pageEnd: matches[matches.length - 1]!,
    totalPages,
  };
}

function detectRowRangeFromSlice(slice: string, totalRows: number, sheet?: string) {
  const matches = Array.from(slice.matchAll(/(?:^|\n)R(\d+):/g), (m) => Number(m[1]));
  if (!matches.length) {
    return {
      ...(sheet ? { sheet } : {}),
      rowStart: 1,
      rowEnd: Math.min(1, totalRows),
      totalRows,
    };
  }
  return {
    ...(sheet ? { sheet } : {}),
    rowStart: matches[0]!,
    rowEnd: matches[matches.length - 1]!,
    totalRows,
  };
}

export async function attachmentText(
  deps: { prisma: PrismaClient; artifacts?: ArtifactStore },
  ctx: Scope,
  blocks: MessageBlock[] | undefined,
  pdf?: (id: string) => Promise<string>,
) {
  const org = companyWorkspaceOrg();
  const files = blocks?.filter((b) => b.kind === "file") ?? [];
  const next = blocks?.find((b) => b.kind === "text" && b.text.startsWith("读取附件分段 "));
  if (org && blocks?.some((b) => b.kind === "text" && b.text.includes("[@文档 ")))
    await recheckDocuments(deps.prisma, ctx, org);
  if (!files.length && !next) return "";
  const key = JSON.stringify([org, ctx.userId, ctx.spaceId, ctx.botId, ctx.threadId]);
  for (const [id, h] of handles) if (h.expires < Date.now()) handles.delete(id);
  const match =
    next?.kind === "text"
      ? /^读取附件分段 ([0-9a-f-]{36}) ([1-9]\d{0,4})$/i.exec(next.text.trim())
      : null;
  const previous = match ? handles.get(match[1]!) : null;
  if (next && (!previous || previous.key !== key))
    return attachmentData([{ error: "未读取正文，分段句柄失效，请重新上传" }]);
  const ids = previous ? [previous.artifact] : files.map((f) => f.artifactId);
  const length = previous?.length ?? Math.max(1024, Math.floor(18000 / Math.max(1, ids.length)));
  const result: object[] = [];
  const messageId = previous?.messageId ?? ctx.messageId;
  for (const id of ids) {
    const name = files.find((f) => f.artifactId === id)?.name;
    try {
      ctx.signal.throwIfAborted();
      if (!deps.artifacts || !messageId || !org) reject();
      const authorized = async () => {
        const message = await deps.prisma.message.findFirst({
          where: {
            id: messageId,
            threadId: ctx.threadId,
            role: "user",
            OR: [{ authorUserId: ctx.userId }, { authorUserId: null }],
            thread: {
              userId: ctx.userId,
              spaceId: ctx.spaceId,
              botId: ctx.botId,
              groupId: null,
              helperBotId: null,
              externalConversationId: null,
              bot: { archivedAt: null, userId: ctx.userId },
              space: {
                organizationId: org,
                pausedAt: null,
                deletingAt: null,
                memberships: { some: { organizationId: org, userId: ctx.userId } },
              },
            },
          },
          select: { blocks: true, id: true, seq: true },
        });
        if (
          !message ||
          !storedMessageBlocks(message).some((b) => b.kind === "file" && b.artifactId === id)
        )
          reject();
        const ok = await verifyAttachmentTopicAccess(deps.prisma, org, ctx, message.seq);
        if (!ok) reject();
      };
      await authorized();
      const row = await deps.prisma.artifact.findFirst({
        where: { id, userId: ctx.userId, spaceId: ctx.spaceId, botId: ctx.botId, groupId: null },
      });
      if (!row || row.size > maxFile || (previous && previous.hash !== row.hash)) reject();
      const bytes = await deps.artifacts.get(row.storageKey, ctx);
      if (
        bytes.byteLength !== row.size ||
        createHash("sha256").update(bytes).digest("hex") !== row.hash
      )
        reject();
      const isPDF = /\.pdf$/i.test(row.name);
      const isXlsx = /\.xlsx$/i.test(row.name);

      let text = "";
      let pdfMeta: Awaited<ReturnType<typeof extractPdfDocument>> | undefined;
      let xlsxMeta: ReturnType<typeof extractXlsxWorkbook> | undefined;

      if (isPDF) {
        if (pdf) {
          text = await pdf(id);
        } else {
          pdfMeta = await extractPdfDocument(bytes, { maxBytes: maxFile, signal: ctx.signal });
          text = formatPdfPages(pdfMeta);
        }
      } else if (isXlsx) {
        xlsxMeta = extractXlsxWorkbook(bytes);
        text = formatXlsxCompactText(xlsxMeta);
      } else {
        text = await extractText(row.name, bytes);
      }
      if (!text?.trim()) reject();
      await authorized();
      const part = previous ? Number(match?.[2]) : 1;
      const start = (part - 1) * length;
      if (start >= text.length) reject();
      const handle = match?.[1] ?? randomUUID();
      const truncated = start + length < text.length;
      if (text.length > length) {
        if (handles.size >= 512) handles.delete(handles.keys().next().value!);
        handles.set(handle, {
          key,
          messageId,
          artifact: id,
          hash: row.hash,
          expires: previous?.expires ?? Date.now() + 600000,
          length,
        });
      }
      const body = text.slice(start, start + length);
      const primarySheet = xlsxMeta?.sheets[0];

      result.push({
        artifactId: id,
        name: row.name,
        kind: isPDF ? "pdf" : isXlsx ? "xlsx" : "text",
        ...(pdfMeta
          ? {
              totalPages: pdfMeta.totalPages,
              extractedPages: pdfMeta.extractedPages,
              ...(pdfMeta.ocrRequiredPages.length
                ? { ocrRequiredPages: pdfMeta.ocrRequiredPages }
                : {}),
              readRange: detectPageRangeFromSlice(body, pdfMeta.totalPages),
            }
          : {}),
        ...(xlsxMeta
          ? {
              totalSheets: xlsxMeta.totalSheets,
              sheetNames: xlsxMeta.sheetNames,
              totalRows: primarySheet?.stats.totalRows ?? 0,
              stats: xlsxMeta.sheets.map((s) => s.stats),
              readRange: detectRowRangeFromSlice(
                body,
                primarySheet?.stats.totalRows ?? 0,
                primarySheet?.name,
              ),
            }
          : {}),
        part,
        total: Math.ceil(text.length / length),
        range: [start + 1, Math.min(start + length, text.length)],
        truncated,
        body,
        limit: isPDF
          ? pdfMeta?.ocrRequiredPages.length
            ? `共 ${pdfMeta.totalPages} 页（进程内逐页提取）；第 ${pdfMeta.ocrRequiredPages.join(",")} 页未检测到文本层（需 OCR）`
            : pdfMeta
              ? `共 ${pdfMeta.totalPages} 页（进程内逐页提取，未进行 OCR）`
              : "仅可提取的文字，未进行 OCR"
          : undefined,
        readToolHint: truncated
          ? isPDF
            ? `正文已截断。如需读取未注入页码或全文检索，请调用只读工具 attachment_read({ artifactId: "${id}", mode: "pages" | "search", ... })，严禁调用 shell 或唤醒云电脑。`
            : isXlsx
              ? `正文已截断。stats 已基于 100% 全量行精确计算，严禁基于截断行估算总价；如需查看未展示行或检索特定记录，请调用只读工具 attachment_read({ artifactId: "${id}", mode: "rows" | "search", ... })，严禁调用 shell 或唤醒云电脑。`
              : `正文已截断。如需读取更多行或检索全文，请调用只读工具 attachment_read({ artifactId: "${id}", mode: "rows" | "search", ... })。`
          : undefined,
        next: truncated ? `读取附件分段 ${handle} ${part + 1}` : undefined,
      });
    } catch {
      ctx.signal.throwIfAborted();
      result.push({
        artifactId: id,
        name,
        error:
          "未读取正文。权限、文件格式、大小或解析器不可用，请改传 UTF-8 文本或较小的无宏工作簿。",
      });
    }
  }
  return attachmentData(result);
}

// The interactive preflight may precede the worker by minutes. Bind the second check to the
// committed message, including topic and revision. A link itself never authorizes a document.
async function recheckDocuments(db: PrismaClient, ctx: Scope, org: string) {
  const { messageId, threadId, spaceId, botId, userId } = ctx;
  function stale(): never {
    throw Error("文档权限、版本或会话已变化，请重新选择文档。");
  }
  if (!messageId) stale();
  await db.$transaction(async (tx) => {
    const message = await tx.message.findFirst({
      where: {
        id: messageId,
        threadId,
        role: "user",
        OR: [{ authorUserId: userId }, { authorUserId: null }],
        thread: {
          userId,
          spaceId,
          botId,
          groupId: null,
          helperBotId: null,
          externalConversationId: null,
        },
      },
      select: { id: true, blocks: true, seq: true },
    });
    if (!message) stale();
    const text = storedMessageBlocks(message)
      .map((b) => (b.kind === "text" ? b.text : ""))
      .join("\n");
    const urls = Array.from(
      text.matchAll(/\[@文档 [^\]\n]*\]\((\/w\/space\/(?:private|company|project)\?[^)\s]+)\)/gu),
      (m) => m[1]!,
    );
    if (!urls.length || urls.length > 10 || urls.length !== text.split("[@文档 ").length - 1)
      stale();
    await tx.$queryRaw`SELECT set_config('app.org_id',${org},true),set_config('app.composer_source',${messageId},true)`;
    for (const url of urls) {
      const parsed = new URL(url, "https://workspace.invalid"),
        params = parsed.searchParams;
      const [disk, doc, rev] = ["disk", "documentId", "revision"].map((key) => params.get(key));
      if (
        params.get("spaceId") !== spaceId ||
        ![disk, doc, rev].every(
          (id) => id && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id),
        )
      )
        stale();
      const [found] = await tx.$queryRaw<
        { kind: string; native: string | null }[]
      >`SELECT d.kind,d.native FROM torchling_governance.composer_mentions(${org},NULL,${botId},'',${disk}::uuid,${doc}::uuid,${rev}::uuid,0) d CROSS JOIN torchling_governance.composer_topic(${org},${spaceId},${userId},${threadId}) t WHERE t.start_seq<=${message.seq}`;
      const native = params.has("nativeSpaceId") ? params.get("nativeSpaceId") || null : spaceId;
      if (!found || found.native !== native || !parsed.pathname.endsWith(`/${found.kind}`)) stale();
    }
  });
}
