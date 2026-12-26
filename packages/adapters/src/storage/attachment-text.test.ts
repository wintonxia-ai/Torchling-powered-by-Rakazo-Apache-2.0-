import { createHash, randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import * as XLSX from "@e965/xlsx";
import { utils, write } from "@e965/xlsx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import { attachmentText, extractText, pdfPages } from "./attachment-text.js";
import { executeStorageTool, selectStorageTools } from "./run-storage.js";
import { spaceTools } from "./storage.tool-definition.js";
import { currentTurnFilesInstruction } from "./thread-artifacts.prompt.js";

function buildSyntheticPdf(pageTexts: readonly string[]): Buffer {
  const objects: Buffer[] = [];
  const pageCount = pageTexts.length;
  const kidsRefs = Array.from({ length: pageCount }, (_, i) => `${4 + i * 2} 0 R`);
  objects.push(Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "latin1"));
  objects.push(
    Buffer.from(
      `2 0 obj\n<< /Type /Pages /Kids [${kidsRefs.join(" ")}] /Count ${pageCount} >>\nendobj\n`,
      "latin1",
    ),
  );
  objects.push(
    Buffer.from(
      "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
      "latin1",
    ),
  );
  for (let i = 0; i < pageCount; i++) {
    const pageObjNum = 4 + i * 2;
    const contentObjNum = 5 + i * 2;
    objects.push(
      Buffer.from(
        `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>\nendobj\n`,
        "latin1",
      ),
    );
    const lines = pageTexts[i]!.split("\n").filter((l) => l.length > 0);
    const ops: string[] = [];
    if (lines.length > 0) {
      ops.push("BT", "/F1 11 Tf", "50 740 Td", "14 TL");
      lines.forEach((line, idx) => {
        const escaped = line.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
        ops.push(idx === 0 ? `(${escaped}) Tj` : `T* (${escaped}) Tj`);
      });
      ops.push("ET");
    }
    const compressed = deflateSync(Buffer.from(ops.join("\n"), "latin1"));
    objects.push(
      Buffer.concat([
        Buffer.from(
          `${contentObjNum} 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`,
          "latin1",
        ),
        compressed,
        Buffer.from("\nendstream\nendobj\n", "latin1"),
      ]),
    );
  }
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")];
  const offsets: number[] = [0];
  let cursor = chunks[0]!.length;
  for (const obj of objects) {
    offsets.push(cursor);
    chunks.push(obj);
    cursor += obj.length;
  }
  const xrefOffset = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]!).padStart(10, "0")} 00000 n \n`);
  }
  chunks.push(
    Buffer.from(
      `${xrefLines.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
      "latin1",
    ),
  );
  return Buffer.concat(chunks);
}

function build200RowFormulaWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const ws: XLSX.WorkSheet = {};
  ws.A1 = { t: "s", v: "储能分项报价" };
  ["序号", "物料编码", "数量", "单价", "小计", "备注"].forEach((h, idx) => {
    ws[`${XLSX.utils.encode_col(idx)}2`] = { t: "s", v: h };
  });
  for (let i = 1; i <= 200; i++) {
    const row = i + 2;
    ws[`A${row}`] = { t: "n", v: i };
    ws[`B${row}`] = {
      t: "s",
      v: row === 187 ? "PCS-DEEP-187" : `SKU-${String(i).padStart(4, "0")}`,
    };
    ws[`C${row}`] = { t: "n", v: row >= 201 ? 2 : 1 };
    ws[`D${row}`] = { t: "n", v: row >= 201 ? 17.0 : 1.5 };
    ws[`E${row}`] = { t: "n", f: `C${row}*D${row}` };
    ws[`F${row}`] = { t: "s", v: `标准采购明细条目说明-${String(i).padStart(4, "0")}` };
  }
  ws.B203 = { t: "s", v: "含税总计（万元）" };
  ws.C203 = { t: "n", f: "SUM(C3:C202)" };
  ws.E203 = { t: "n", f: "IFERROR(ROUND(SUM(E3:E202),2),0)" };
  ws["!ref"] = "A1:F203";
  XLSX.utils.book_append_sheet(wb, ws, "采购清单");
  const raw = XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true });
  const entries = unzipSync(new Uint8Array(raw));
  const sheetKey = "xl/worksheets/sheet1.xml";
  if (entries[sheetKey]) {
    entries[sheetKey] = strToU8(
      strFromU8(entries[sheetKey]!).replace(/(<f\b[^>]*>[^<]*<\/f>)<v>[^<]*<\/v>/g, "$1"),
    );
  }
  return Buffer.from(zipSync(entries));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("reads actual UTF-8 lines and quoted CSV fields", async () => {
  expect(await extractText("file.md", Buffer.from("第一行\n稀有词"))).toContain("2 稀有词");
  expect(await extractText("file.csv", Buffer.from('a,"b,c","text\nnewline"'))).toContain(
    '["a","b,c","text\\nnewline"]',
  );
  await expect(extractText("bad.txt", Buffer.from([255]))).rejects.toThrow();
  await expect(extractText("bad.csv", Buffer.from('a,"bad'))).rejects.toThrow();
});

it("reads workbook compact rows, strips benign hyperlink targets, and refuses dangerous formulas and broken archives", async () => {
  const book = utils.book_new(),
    sheet = utils.aoa_to_sheet([["header"], [1, "only-in-sheet"]]);
  utils.book_append_sheet(book, sheet, "数据");
  const bytes = () => write(book, { type: "buffer", bookType: "xlsx", compression: true });
  const extracted = await extractText("a.xlsx", bytes());
  expect(extracted).toContain("## Sheet: 数据");
  expect(extracted).toContain("R2: 1\tonly-in-sheet");

  utils.cell_set_hyperlink(sheet.B2, "https://example.test");
  const withLink = await extractText("a.xlsx", bytes());
  expect(withLink).toContain("only-in-sheet");
  expect(withLink).not.toContain("https://example.test");

  const ddeBook = utils.book_new();
  utils.book_append_sheet(
    ddeBook,
    { A1: { t: "s", f: 'WEBSERVICE("https://evil.test")' }, "!ref": "A1:A1" },
    "危险",
  );
  await expect(
    extractText(
      "evil.xlsx",
      write(ddeBook, { type: "buffer", bookType: "xlsx", compression: true }),
    ),
  ).rejects.toThrow();
  await expect(extractText("a.xlsx", Buffer.from("invalid"))).rejects.toThrow();
});

it("probes a PDF reader and marks pages without OCR", async () => {
  const sandbox = {
    async *execute(_: unknown, { argv }: { argv: string[] }) {
      if (argv[1] !== "-v") yield { type: "stdout", data: "第一页\f另一页" };
      yield { type: "exit", code: 0 };
    },
  };
  expect(await pdfPages(sandbox as never, {} as never, {} as never, "safe")).toContain(
    "第2页 另一页",
  );
});

it("scopes file handles to a verified message, user, bot and active topic", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  const secret = randomUUID(),
    bytes = Buffer.from(`${secret + "x".repeat(20000)}tail`);
  const blocks = [{ kind: "file", artifactId: "own", name: "draft.txt" }];
  const ctx = {
    userId: "owner",
    spaceId: "home",
    botId: "bot",
    threadId: "thread",
    messageId: "m",
    signal: new AbortController().signal,
  };
  const row = {
    id: "own",
    storageKey: "key",
    size: bytes.length,
    hash: createHash("sha256").update(bytes).digest("hex"),
    name: "draft.txt",
    mimeType: "text/plain",
  };
  let start = 0;
  const get = vi.fn(async () => bytes);
  const deps = {
    prisma: {
      message: { findFirst: async () => ({ seq: 1, id: "m", blocks }) },
      artifact: { findFirst: async () => row },
      $queryRaw: async () => [{ start_seq: start }],
    },
    artifacts: { get },
  };
  const result = await attachmentText(deps as never, ctx as never, blocks as never);
  expect(result).toContain(secret);
  expect(result).not.toContain("tail");
  const next = [{ kind: "text", text: JSON.parse(result.split("\n")[1]!)[0].next }];
  expect(
    await attachmentText(deps as never, { ...ctx, userId: "other" } as never, next as never),
  ).toContain("失效");
  expect(get).toHaveBeenCalledTimes(1);
  expect(await attachmentText(deps as never, ctx as never, next as never)).toContain("tail");
  start = 2;
  expect(await attachmentText(deps as never, ctx as never, next as never)).toContain("未读取正文");
  expect(get).toHaveBeenCalledTimes(2);
});

it("R1-C-01: parses 30-page PDF in-process without cloud computer and reads page 28 DEEP-P28-9941 via attachment_read", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  vi.stubEnv("AGENT_RUNTIME", "pi");

  const pages = Array.from({ length: 30 }, (_, idx) => {
    const p = idx + 1;
    const lines = Array.from(
      { length: 20 },
      (_, lineNo) =>
        `Annual Audit Report page ${p} line ${lineNo + 1} detailed compliance evidence payload`,
    );
    if (p === 28) lines.push("DARK_MARKER=DEEP-P28-9941");
    return lines.join("\n");
  });
  const pdfBytes = buildSyntheticPdf(pages);
  const artifactId = "art-pdf-30p";
  const blocks = [{ kind: "file", artifactId, name: "audit-30p.pdf" }];
  const row = {
    id: artifactId,
    storageKey: "store-pdf-30p",
    size: pdfBytes.byteLength,
    hash: createHash("sha256").update(pdfBytes).digest("hex"),
    name: "audit-30p.pdf",
    mimeType: "application/pdf",
  };
  const deps = {
    prisma: {
      message: {
        findFirst: async () => ({ seq: 3, id: "m-pdf", blocks }),
        findMany: async () => [{ seq: 3, id: "m-pdf", blocks }],
      },
      artifact: { findFirst: async () => row },
      $queryRaw: async (strings: TemplateStringsArray) => {
        const sql = strings.join("?");
        if (sql.includes("composer_topic")) return [{ start_seq: 0 }];
        return [];
      },
    },
    artifacts: { get: vi.fn(async () => pdfBytes) },
  };
  const scope = {
    userId: "owner",
    spaceId: "home",
    botId: "bot-1",
    threadId: "thread-1",
    messageId: "m-pdf",
    signal: new AbortController().signal,
  };

  // 1. Initial attachmentText injects in-process PDF excerpt with artifactId & totalPages=30 (no pdf sandbox callback!)
  const promptText = await attachmentText(deps as never, scope as never, blocks as never);
  const parsed = JSON.parse(promptText.split("\n")[1]!) as Array<Record<string, unknown>>;
  expect(parsed[0]).toMatchObject({
    artifactId,
    name: "audit-30p.pdf",
    kind: "pdf",
    totalPages: 30,
    truncated: true,
  });
  expect(String(parsed[0]?.readToolHint)).toContain("attachment_read");

  // 2. selectStorageTools mounts attachment_read even when WeDrive catalog returns 0 spaces
  const selected = await selectStorageTools(
    deps.prisma as never,
    { id: "run-1", userId: "owner", botId: "bot-1", spaceId: "home", trigger: "user" },
    { hasAttachments: true },
  );
  expect(selected.map((t) => t.name)).toEqual(["attachment_read"]);

  // 3. executeStorageTool("attachment_read") reads exact page 28 with DEEP-P28-9941
  const finish = vi.fn(async (res: unknown) => res);
  const toolCtx = {
    run: {
      id: "run-1",
      userId: "owner",
      botId: "bot-1",
      spaceId: "home",
      threadId: "thread-1",
      trigger: "user",
    },
    bot: { id: "bot-1" },
    deps,
    tools: { offered: spaceTools },
    context: { signal: new AbortController().signal },
  };

  const page28Result = (await executeStorageTool(
    toolCtx as never,
    {
      name: "attachment_read",
      args: { artifactId, mode: "pages", pageStart: 28, pageEnd: 28 },
      finish,
    } as never,
  )) as Record<string, unknown>;
  expect(page28Result).toMatchObject({
    artifactId,
    kind: "pdf",
    totalPages: 30,
    readRange: { pageStart: 28, pageEnd: 28, totalPages: 30 },
    untrustedContent: true,
  });
  expect(String(page28Result.content)).toContain("DEEP-P28-9941");

  const searchResult = (await executeStorageTool(
    toolCtx as never,
    {
      name: "attachment_read",
      args: { artifactId, mode: "search", query: "DEEP-P28-9941" },
      finish,
    } as never,
  )) as { matchCount: number; matches: Array<{ page: number; snippet: string }> };
  expect(searchResult.matchCount).toBe(1);
  expect(searchResult.matches[0]?.page).toBe(28);
  expect(searchResult.matches[0]?.snippet).toContain("DEEP-P28-9941");
});

it("R1-C-02: parses 200-row uncached formula Excel with exact 365.00 sum and reads row 187 PCS-DEEP-187 via attachment_read", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");

  const xlsxBytes = build200RowFormulaWorkbook();
  const artifactId = "art-xlsx-200r";
  const blocks = [{ kind: "file", artifactId, name: "pricing-200.xlsx" }];
  const row = {
    id: artifactId,
    storageKey: "store-xlsx-200r",
    size: xlsxBytes.byteLength,
    hash: createHash("sha256").update(xlsxBytes).digest("hex"),
    name: "pricing-200.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
  const deps = {
    prisma: {
      message: {
        findFirst: async () => ({ seq: 4, id: "m-xlsx", blocks }),
        findMany: async () => [{ seq: 4, id: "m-xlsx", blocks }],
      },
      artifact: { findFirst: async () => row },
      $queryRaw: async () => [{ start_seq: 0 }],
    },
    artifacts: { get: vi.fn(async () => xlsxBytes) },
  };
  const scope = {
    userId: "owner",
    spaceId: "home",
    botId: "bot-1",
    threadId: "thread-1",
    messageId: "m-xlsx",
    signal: new AbortController().signal,
  };

  const promptText = await attachmentText(deps as never, scope as never, blocks as never);
  expect(promptText).toContain("严禁基于截断内容估算总数或总价");
  const parsed = JSON.parse(promptText.split("\n")[1]!) as Array<{
    artifactId: string;
    totalRows: number;
    stats: Array<{
      numericColumns: Array<{ column: string; sum: number }>;
      summaryRows: Array<{ row: number; cells: Record<string, { value: number }> }>;
    }>;
  }>;
  expect(parsed[0]?.artifactId).toBe(artifactId);
  expect(parsed[0]?.totalRows).toBe(203);
  expect(parsed[0]?.stats[0]?.numericColumns.find((c) => c.column === "E")?.sum).toBe(365);
  expect(parsed[0]?.stats[0]?.summaryRows[0]?.cells.E203?.value).toBe(365);

  const finish = vi.fn(async (res: unknown) => res);
  const toolCtx = {
    run: {
      id: "run-2",
      userId: "owner",
      botId: "bot-1",
      spaceId: "home",
      threadId: "thread-1",
      trigger: "user",
    },
    bot: { id: "bot-1" },
    deps,
    tools: { offered: spaceTools },
    context: { signal: new AbortController().signal },
  };

  const rows187 = (await executeStorageTool(
    toolCtx as never,
    {
      name: "attachment_read",
      args: { artifactId, mode: "rows", rowStart: 185, rowEnd: 190 },
      finish,
    } as never,
  )) as Record<string, unknown>;
  expect(rows187).toMatchObject({
    artifactId,
    kind: "xlsx",
    totalRows: 203,
    preEvaluatedSummary: {
      totalRows: 203,
      sheets: [
        {
          name: "采购清单",
          totalRows: 203,
          unresolvedFormulaCount: 0,
          numericColumns: expect.arrayContaining([
            expect.objectContaining({ column: "E", header: "小计", sum: 365, numericCount: 200 }),
          ]),
          summaryRows: [{ row: 203, cells: { E203: { value: 365 } } }],
        },
      ],
    },
    note: expect.stringContaining("直接引用"),
    readRange: { rowStart: 185, rowEnd: 190, totalRows: 203 },
    untrustedContent: true,
  });
  expect(String(rows187.content)).toContain("R187: 185\tPCS-DEEP-187\t1\t1.5\t1.5");
});

it("allows attachmentText and attachment_read in AI organization spaces where composer_topic returns 0 rows, while still failing closed on unauthorized spaces", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");

  const bytes = Buffer.from("AI 组织附件正文\n关键条款 OK");
  const artifactId = "art-ai-org";
  const blocks = [{ kind: "file", artifactId, name: "brief.md" }];
  const row = {
    id: artifactId,
    storageKey: "store-ai-org",
    size: bytes.byteLength,
    hash: createHash("sha256").update(bytes).digest("hex"),
    name: "brief.md",
    mimeType: "text/markdown",
  };

  let aiOrgAuthorized = true;
  const deps = {
    prisma: {
      message: {
        findFirst: async () => ({ seq: 1, id: "m-ai", blocks }),
        findMany: async () => [{ seq: 1, id: "m-ai", blocks }],
      },
      artifact: { findFirst: async () => row },
      $queryRaw: async (strings: TemplateStringsArray) => {
        const sql = strings.join("?");
        if (sql.includes("composer_topic")) return []; // AI org has no personal_workspaces row
        if (sql.includes("ai_organizations")) return aiOrgAuthorized ? [{ ok: true }] : [];
        return [];
      },
    },
    artifacts: { get: vi.fn(async () => bytes) },
  };
  const scope = {
    userId: "owner",
    spaceId: "ai-org-space",
    botId: "ai-org-bot",
    threadId: "ai-org-thread",
    messageId: "m-ai",
    signal: new AbortController().signal,
  };

  const okPrompt = await attachmentText(deps as never, scope as never, blocks as never);
  expect(okPrompt).toContain("关键条款 OK");

  const finish = vi.fn(async (res: unknown) => res);
  const toolCtx = {
    run: {
      id: "run-ai",
      userId: "owner",
      botId: "ai-org-bot",
      spaceId: "ai-org-space",
      threadId: "ai-org-thread",
      trigger: "user",
    },
    bot: { id: "ai-org-bot" },
    deps,
    tools: { offered: spaceTools },
    context: { signal: new AbortController().signal },
  };
  const toolOut = (await executeStorageTool(
    toolCtx as never,
    {
      name: "attachment_read",
      args: { artifactId, mode: "rows", rowStart: 1, rowEnd: 5 },
      finish,
    } as never,
  )) as Record<string, unknown>;
  expect(String(toolOut.content)).toContain("关键条款 OK");

  // Unauthorized space (not personal workspace and not active AI organization member) must still fail closed
  aiOrgAuthorized = false;
  const deniedPrompt = await attachmentText(deps as never, scope as never, blocks as never);
  expect(deniedPrompt).toContain("未读取正文");
  const deniedTool = (await executeStorageTool(
    toolCtx as never,
    {
      name: "attachment_read",
      args: { artifactId, mode: "rows", rowStart: 1, rowEnd: 5 },
      finish,
    } as never,
  )) as Record<string, unknown>;
  expect(deniedTool).toMatchObject({ status: 403 });

  // Prompt instruction for PDF/XLSX never tells the model to wake the computer or use shell
  const filesPrompt = currentTurnFilesInstruction([
    {
      name: "audit-30p.pdf",
      mimeType: "application/pdf",
      size: 1024,
      path: "attachments/art-pdf-30p.pdf",
    },
  ]);
  expect(filesPrompt).toContain("attachment_read");
  expect(filesPrompt).toContain("Do NOT call `shell`");
});

function followup(access = { threadId: "thread", spaceId: "home", org: "org" }) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  const bytes = Buffer.from("只读资料");
  const row = {
    id: "allowed",
    name: "报价.txt",
    mimeType: "text/plain",
    storageKey: "store/allowed",
    size: bytes.length,
    hash: createHash("sha256").update(bytes).digest("hex"),
  };
  const files = [row];
  const run = {
    id: "second",
    userId: "owner",
    botId: "bot",
    spaceId: "home",
    threadId: "thread",
    trigger: "user",
  };
  const topic = vi.fn(async () => [{ start_seq: 1 }]);
  const get = vi.fn(async () => bytes);
  const owner = { userId: run.userId, botId: run.botId, spaceId: run.spaceId, groupId: null };
  const message = vi.fn(async ({ where }) => {
    expect(where).toMatchObject({
      threadId: run.threadId,
      role: "user",
      OR: [{ authorUserId: run.userId }, { authorUserId: null }],
      thread: {
        ...owner,
        helperBotId: null,
        externalConversationId: null,
        space: {
          organizationId: "org",
          memberships: { some: { organizationId: "org", userId: run.userId } },
        },
      },
    });
    if (
      where.threadId !== access.threadId ||
      where.thread.spaceId !== access.spaceId ||
      where.thread.space.organizationId !== access.org
    )
      return [];
    return [
      { id: "round-two", seq: 2, blocks: [{ kind: "text", text: "上一份资料" }] },
      {
        id: "round-one",
        seq: 1,
        blocks: files.map((f) => ({
          kind: "file",
          artifactId: f.id,
          name: f.name,
          mimeType: f.mimeType,
          size: f.size,
        })),
      },
    ];
  });
  const findFirst = vi.fn(async ({ where }) => {
    expect(where).toEqual({ ...owner, id: row.id });
    return row;
  });
  const findMany = vi.fn(async ({ where }) => {
    expect(where).toEqual({ ...owner, id: { in: files.map((f) => f.id) } });
    return files;
  });
  const ctx = {
    run,
    bot: { id: "bot" },
    tools: { offered: spaceTools },
    context: { signal: new AbortController().signal },
    deps: {
      prisma: {
        message: { findMany: message },
        artifact: { findFirst, findMany },
        $queryRaw: topic,
      },
      artifacts: { get },
    },
  };
  const read = (artifactId: string) =>
    executeStorageTool(
      ctx as never,
      {
        name: "attachment_read",
        args: { artifactId },
        finish: async (value: unknown) => value,
      } as never,
    );
  return { read, get, row, files, topic, message, findFirst };
}
const attachmentDenied = { status: 403, error: "Attachment access denied" };
it.each(["allowed", "attachments/allowed.txt", "报价.txt", "store/allowed"])(
  "resolves %s from the previous turn and rechecks the same thread",
  async (ref) => {
    const f = followup();
    expect(await f.read(ref)).toMatchObject({
      status: 200,
      artifactId: "allowed",
      content: expect.stringContaining("只读资料"),
    });
    expect(f.message).toHaveBeenCalledTimes(2);
    expect(f.get).toHaveBeenCalledWith(f.row.storageKey, expect.anything());
  },
);
it.each([
  { threadId: "other-thread", spaceId: "home", org: "org" },
  { threadId: "thread", spaceId: "other-space", org: "org" },
  { threadId: "thread", spaceId: "home", org: "other-org" },
])(
  "rejects references to a file outside the thread scope %# before fetching bytes",
  async (access) => {
    const f = followup(access);
    for (const ref of [f.row.id, "attachments/allowed.txt", f.row.name, f.row.storageKey]) {
      expect(await f.read(ref)).toEqual(attachmentDenied);
    }
    expect(f.get).not.toHaveBeenCalled();
    expect(f.findFirst).not.toHaveBeenCalled();
  },
);
it("refuses unknown references and paths with traversal or wrong extensions", async () => {
  const f = followup();
  for (const ref of [
    "foreign",
    "attachments/foreign.txt",
    "foreign.txt",
    "store/foreign",
    "../报价.txt",
    "attachments/allowed.pdf",
  ]) {
    expect(await f.read(ref)).toEqual(attachmentDenied);
  }
  expect(f.get).not.toHaveBeenCalled();
  expect(f.findFirst).not.toHaveBeenCalled();
});
it("rejects ambiguous aliases, revoked topics, changed IDs during I/O and damaged bytes", async () => {
  const f = followup();
  f.files.push({ ...f.row, id: "second" });
  expect(await f.read(f.row.name)).toEqual(attachmentDenied);
  expect(await f.read(f.row.storageKey)).toEqual(attachmentDenied);
  f.files.pop();
  f.topic.mockResolvedValueOnce([{ start_seq: 2 }]);
  expect(await f.read(f.row.name)).toEqual(attachmentDenied);
  expect(f.get).not.toHaveBeenCalled();
  f.get.mockImplementationOnce(async () => {
    f.files[0] = { ...f.row, id: "switched" };
    return Buffer.from("只读资料");
  });
  expect(await f.read(f.row.name)).toEqual(attachmentDenied);
  f.files[0] = f.row;
  f.row.hash = "0".repeat(64);
  expect(await f.read("attachments/allowed.txt")).toEqual(attachmentDenied);
});
