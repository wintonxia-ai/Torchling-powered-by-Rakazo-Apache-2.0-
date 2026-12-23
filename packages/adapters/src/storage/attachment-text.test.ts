import { createHash, randomUUID } from "node:crypto";
import { utils, write } from "@e965/xlsx";
import { expect, it, vi } from "vitest";
import { attachmentText, extractText, pdfPages } from "./attachment-text.js";

it("reads actual UTF-8 lines and quoted CSV fields", async () => {
  expect(await extractText("file.md", Buffer.from("第一行\n稀有词"))).toContain("2 稀有词");
  expect(await extractText("file.csv", Buffer.from('a,"b,c","text\nnewline"'))).toContain(
    '["a","b,c","text\\nnewline"]',
  );
  await expect(extractText("bad.txt", Buffer.from([255]))).rejects.toThrow();
  await expect(extractText("bad.csv", Buffer.from('a,"bad'))).rejects.toThrow();
});
it("reads workbook coordinates and refuses links and broken archives", async () => {
  const book = utils.book_new(),
    sheet = utils.aoa_to_sheet([["header"], [1, "only-in-sheet"]]);
  utils.book_append_sheet(book, sheet, "数据");
  const bytes = () => write(book, { type: "buffer", bookType: "xlsx", compression: true });
  expect(await extractText("a.xlsx", bytes())).toContain("数据!B2 only-in-sheet");
  utils.cell_set_hyperlink(sheet.B2, "https://example.test");
  await expect(extractText("a.xlsx", bytes())).rejects.toThrow();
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
  try {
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
      storageKey: "key",
      size: bytes.length,
      hash: createHash("sha256").update(bytes).digest("hex"),
      name: "draft.txt",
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
    expect(await attachmentText(deps as never, ctx as never, next as never)).toContain(
      "未读取正文",
    );
    expect(get).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllEnvs();
  }
});
