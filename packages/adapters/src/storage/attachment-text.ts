import { createHash, randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import type {
  AdapterContext,
  ArtifactStore,
  ComputerRef,
  SandboxProvider,
} from "@rakazo/adapter-kit";
import type { MessageBlock } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, storedMessageBlocks } from "@rakazo/db";
import { attachmentData } from "./thread-artifacts.prompt.js";

const maxFile = 8 * 1024 * 1024;
const maxExpanded = 16 * 1024 * 1024;
const decode = (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(b);
function reject(): never {
  throw Error("格式不支持、含外部引用或超出解析上限");
}

// Check the central directory and bound actual decompression before invoking the workbook parser.
function inspectWorkbook(bytes: Uint8Array) {
  const b = Buffer.from(bytes);
  const end = b.length - 22;
  if (
    end < 0 ||
    b.readUInt32LE(end) !== 0x06054b50 ||
    b.readUInt16LE(end + 4) ||
    b.readUInt16LE(end + 6)
  )
    reject();
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16),
    remaining = maxExpanded;
  if (!count || count > 512 || at + b.readUInt32LE(end + 12) !== end) reject();
  const names = new Set<string>();
  for (let i = 0; i < count; i++) {
    if (b.readUInt32LE(at) !== 0x02014b50) reject();
    const offset = b.readUInt32LE(at + 42),
      method = b.readUInt16LE(at + 10),
      size = b.readUInt32LE(at + 20),
      expected = b.readUInt32LE(at + 24);
    const name = decode(b.subarray(at + 46, at + 46 + b.readUInt16LE(at + 28)));
    if (
      names.has(name) ||
      /vba|macro|externalLinks|embeddings|connections\.xml|\.bin$|\.\./i.test(name) ||
      b.readUInt16LE(at + 8) & 1 ||
      b.readUInt32LE(offset) !== 0x04034b50 ||
      method !== b.readUInt16LE(offset + 8) ||
      decode(b.subarray(offset + 30, offset + 30 + b.readUInt16LE(offset + 26))) !== name ||
      (b.readUInt16LE(offset + 6) & 1) !== 0 ||
      (!(b.readUInt16LE(offset + 6) & 8) &&
        (b.readUInt32LE(offset + 18) !== size || b.readUInt32LE(offset + 22) !== expected)) ||
      expected > remaining ||
      ![0, 8].includes(method)
    )
      reject();
    names.add(name);
    const first = offset + 30 + b.readUInt16LE(offset + 26) + b.readUInt16LE(offset + 28);
    if (first + size > b.readUInt32LE(end + 16)) reject();
    const slice = b.subarray(first, first + size);
    const value =
      method === 0 ? slice : inflateRawSync(slice, { maxOutputLength: Math.max(1, expected) });
    if (value.length !== expected) reject();
    remaining -= value.length;
    if (
      /\.(?:xml|rels)$/i.test(name) &&
      /<!DOCTYPE|<!ENTITY|TargetMode\s*=\s*["']External|<Override[^>]*macroEnabled|<f\b[^>]*>[^<]*(?:\[|HYPERLINK|WEBSERVICE|DDE)/i.test(
        decode(value),
      )
    )
      reject();
    at += 46 + b.readUInt16LE(at + 28) + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  if (at !== end || !names.has("xl/workbook.xml")) reject();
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
    const xlsx = await import("@e965/xlsx");
    const book = xlsx.read(bytes, {
      type: "array",
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
      bookVBA: false,
      sheetRows: 20001,
    });
    const result: string[] = [];
    let chars = 0;
    for (const sheet of book.SheetNames) {
      const tab = book.Sheets[sheet];
      if (!tab || tab["!fullref"]) reject();
      for (const id of Object.keys(tab)) {
        if (id.startsWith("!")) continue;
        const cell = tab[id];
        if (cell?.l || cell?.f) reject();
        if (cell?.v === undefined || !String(cell.v).trim()) continue;
        const line = `${sheet}!${id} ${String(cell.v)}`;
        chars += line.length;
        if (result.length > 100000 || chars > maxExpanded) reject();
        result.push(line);
      }
    }
    return result.join("\n");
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
type Segment = {
  key: string;
  expires: number;
  artifact: string;
  messageId: string;
  hash: string;
  length: number;
};
const handles = new Map<string, Segment>();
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
        const [topic] = await deps.prisma.$queryRaw<
          { start_seq: number }[]
        >`SELECT start_seq FROM torchling_governance.composer_topic(${org},${ctx.spaceId},${ctx.userId},${ctx.threadId})`;
        if (!topic || message.seq < topic.start_seq) reject();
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
      const text = isPDF ? await pdf?.(id) : await extractText(row.name, bytes);
      if (!text?.trim()) reject();
      await authorized();
      const part = previous ? Number(match?.[2]) : 1;
      const start = (part - 1) * length;
      if (start >= text.length) reject();
      const handle = match?.[1] ?? randomUUID();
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
      result.push({
        name: row.name,
        part,
        total: Math.ceil(text.length / length),
        range: [start + 1, Math.min(start + length, text.length)],
        body: text.slice(start, start + length),
        limit: isPDF ? "仅前 64 页可提取的文字，未进行 OCR" : undefined,
        next: start + length < text.length ? `读取附件分段 ${handle} ${part + 1}` : undefined,
      });
    } catch {
      ctx.signal.throwIfAborted();
      result.push({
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
