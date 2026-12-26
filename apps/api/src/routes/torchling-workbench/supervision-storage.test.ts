import { exportDocx } from "@rakazo/adapters/doc-engine";
import type { PrismaClient } from "@rakazo/db";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createSupervisionStorageExecutor } from "./supervision-storage.js";

function minimalXlsx(sheetName: string, rows: Array<Array<string | number>>): Buffer {
  const xmlRows = rows
    .map((cells, rIdx) => {
      const cols = cells
        .map((val, cIdx) => {
          const ref = `${String.fromCharCode(65 + cIdx)}${rIdx + 1}`;
          if (typeof val === "number") return `<c r="${ref}"><v>${val}</v></c>`;
          return `<c r="${ref}" t="inlineStr"><is><t>${val}</t></is></c>`;
        })
        .join("");
      return `<row r="${rIdx + 1}">${cols}</row>`;
    })
    .join("");
  return Buffer.from(
    zipSync({
      "[Content_Types].xml": strToU8(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      ),
      "_rels/.rels": strToU8(
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
      "xl/workbook.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows}</sheetData></worksheet>`,
      ),
    }),
  );
}

const DISK_A = "11111111-1111-4111-8111-111111111111";
const DISK_OTHER = "22222222-2222-4222-8222-222222222222";
const ENTRY_DOCX = "33333333-3333-4333-8333-333333333333";
const ENTRY_XLSX = "44444444-4444-4444-8444-444444444444";

function makePrisma(opts: { getDisk: () => string | null; docxBytes: Buffer; xlsxBytes: Buffer }) {
  const tx = {
    $executeRaw: async () => 1,
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?");
      if (sql.includes("document_disk")) {
        return [{ disk: opts.getDisk() }];
      }
      if (sql.includes("'catalog_existing'")) {
        return [
          {
            data: {
              spaces: [
                { id: DISK_A, name: "500kW项目微盘", kind: "project", permission: "access" },
                { id: DISK_OTHER, name: "其他项目微盘", kind: "project", permission: "access" },
              ],
            },
          },
        ];
      }
      if (sql.includes("'list'")) {
        return [
          {
            data: {
              folders: [],
              rows: [
                { id: ENTRY_DOCX, name: "500kW合同.docx", folder: false },
                { id: ENTRY_XLSX, name: "500kW报价.xlsx", folder: false },
              ],
            },
          },
        ];
      }
      if (sql.includes("'read'")) {
        const payload = JSON.parse(String(values[2])) as { id?: string };
        if (payload.id === ENTRY_DOCX) {
          return [
            {
              data: {
                name: "500kW合同.docx",
                media: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                content: opts.docxBytes.toString("base64"),
              },
            },
          ];
        }
        if (payload.id === ENTRY_XLSX) {
          return [
            {
              data: {
                name: "500kW报价.xlsx",
                media: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                content: opts.xlsxBytes.toString("base64"),
              },
            },
          ];
        }
      }
      return [];
    },
  };
  return {
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
  } as unknown as PrismaClient;
}

describe("createSupervisionStorageExecutor", () => {
  const docxBytes = exportDocx(["500kW储能采购合同", "质保期：5年"]);
  const xlsxBytes = minimalXlsx("报价汇总", [
    ["项目", "金额"],
    ["主机", 880000],
  ]);
  const scope = { userId: "u-1", spaceId: "space-500kw", botId: "bot-project" };

  it("mounts read-only space_list and space_read for granted supervision bots and extracts .docx/.xlsx", async () => {
    let liveDisk: string | null = DISK_A;
    const prisma = makePrisma({ getDisk: () => liveDisk, docxBytes, xlsxBytes });
    const handle = await createSupervisionStorageExecutor({
      prisma,
      org: "org-1",
      sessionId: "sess-1",
      scope,
    });
    expect(handle).not.toBeNull();
    expect(handle?.tools.map((t) => t.name)).toEqual(["space_list", "space_read"]);

    // Catalog is strictly pinned to the single verified project disk.
    const cat = (await handle!.executeTool("space_list", {}, "exec-1")) as {
      spaces: { id: string }[];
    };
    expect(cat.spaces.map((s) => s.id)).toEqual([DISK_A]);

    // Read .docx contract and .xlsx quote sheet.
    const docxOut = (await handle!.executeTool(
      "space_read",
      { space: DISK_A, id: ENTRY_DOCX },
      "exec-2",
    )) as { excerpt?: string; untrustedContent?: boolean };
    expect(docxOut.excerpt).toContain("500kW储能采购合同");
    expect(docxOut.excerpt).toContain("质保期：5年");
    expect(docxOut.untrustedContent).toBe(true);

    const xlsxOut = (await handle!.executeTool(
      "space_read",
      { space: DISK_A, id: ENTRY_XLSX },
      "exec-3",
    )) as { excerpt?: string };
    expect(xlsxOut.excerpt).toContain("## Sheet: 报价汇总");
    expect(xlsxOut.excerpt).toContain("主机\t880000");

    // Cross-space access is strictly denied (403).
    expect(await handle!.executeTool("space_list", { space: DISK_OTHER }, "exec-4")).toEqual({
      error: "Storage access denied",
      status: 403,
    });
    expect(
      await handle!.executeTool("space_read", { space: DISK_OTHER, id: ENTRY_DOCX }, "exec-5"),
    ).toEqual({
      error: "Storage access denied",
      status: 403,
    });

    // Write tool and spoofed connector route are strictly denied (403).
    expect(
      await handle!.executeTool("space_write", { space: DISK_A, action: "mkdir" }, "exec-6"),
    ).toEqual({
      error: "Storage access denied",
      status: 403,
    });
    expect(
      await handle!.executeTool("space_list", {}, "exec-7", {
        connectorId: "mcp",
        connectionId: "conn",
        toolName: "space_list",
      }),
    ).toEqual({
      error: "Storage access denied",
      status: 403,
    });

    // Live revocation immediately blocks subsequent reads (403).
    liveDisk = null;
    expect(
      await handle!.executeTool("space_read", { space: DISK_A, id: ENTRY_DOCX }, "exec-8"),
    ).toEqual({
      error: "Storage access denied",
      status: 403,
    });
  });

  it("normalizes empty args, maps project workspace UUID to verified disk, supports space_list({ q }), and returns 400 hints for non-UUID inputs while keeping cross-space 403", async () => {
    const projectSpaceId = "55555555-5555-4555-8555-555555555555";
    const listPayloads: Array<Record<string, unknown>> = [];
    const basePrisma = makePrisma({ getDisk: () => DISK_A, docxBytes, xlsxBytes });
    const prisma = {
      $transaction: async <T>(fn: (client: unknown) => Promise<T>) =>
        basePrisma.$transaction(async (tx) => {
          const wrapped = {
            ...tx,
            $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
              const sql = strings.join("?");
              if (sql.includes("'list'")) {
                listPayloads.push(JSON.parse(String(values[2])) as Record<string, unknown>);
              }
              return tx.$queryRaw(strings, ...values);
            },
          };
          return fn(wrapped);
        }),
    } as unknown as PrismaClient;

    const handle = await createSupervisionStorageExecutor({
      prisma,
      org: "org-1",
      sessionId: "sess-1",
      scope: { userId: "u-1", spaceId: projectSpaceId, botId: "bot-project" },
    });
    expect(handle).not.toBeNull();

    // Empty optional strings normalize to catalog listing instead of failing with 403.
    const emptyCat = (await handle!.executeTool(
      "space_list",
      { space: "", parent: "  ", q: "" },
      "exec-empty",
    )) as { spaces: { id: string }[] };
    expect(emptyCat.spaces.map((s) => s.id)).toEqual([DISK_A]);

    // Passing project workspace UUID (scope.spaceId) maps to verified disk DISK_A.
    const byProjectSpace = (await handle!.executeTool(
      "space_list",
      { space: projectSpaceId, parent: projectSpaceId },
      "exec-space-id",
    )) as { rows: { id: string }[] };
    expect(byProjectSpace.rows.map((r) => r.id)).toEqual([ENTRY_DOCX, ENTRY_XLSX]);
    expect(listPayloads.at(-1)).toEqual({ space: DISK_A });

    // space_list({ q }) without space searches directly in DISK_A.
    const searchDirect = (await handle!.executeTool(
      "space_list",
      { q: "500kW" },
      "exec-search",
    )) as { rows: { id: string }[] };
    expect(searchDirect.rows.map((r) => r.id)).toEqual([ENTRY_DOCX, ENTRY_XLSX]);
    expect(listPayloads.at(-1)).toEqual({ q: "500kW", space: DISK_A });

    // Non-UUID display name or folder path returns clear 400 hint instead of 403.
    expect(
      await handle!.executeTool("space_list", { space: "500kW项目微盘" }, "exec-bad-space"),
    ).toMatchObject({ status: 400 });
    expect(
      await handle!.executeTool("space_list", { space: DISK_A, parent: "L2_合同" }, "exec-bad-dir"),
    ).toMatchObject({ status: 400 });

    // Foreign UUID remains strict 403 Storage access denied.
    expect(await handle!.executeTool("space_list", { space: DISK_OTHER }, "exec-other")).toEqual({
      error: "Storage access denied",
      status: 403,
    });
  });

  it("returns null (mounts zero tools) when supervision bot has no WeDrive grant", async () => {
    const prisma = makePrisma({ getDisk: () => null, docxBytes, xlsxBytes });
    const handle = await createSupervisionStorageExecutor({
      prisma,
      org: "org-1",
      sessionId: "sess-1",
      scope,
    });
    expect(handle).toBeNull();
  });
});

it("rejects a revoked grant before listing even with the native UUID", async () => {
  const scope = {
    userId: "user",
    spaceId: "55555555-5555-4555-8555-555555555555",
    botId: "assistant",
  };
  let active = true;
  const prisma = makePrisma({
    getDisk: () => (active ? DISK_A : null),
    docxBytes: Buffer.alloc(0),
    xlsxBytes: Buffer.alloc(0),
  });
  const handle = await createSupervisionStorageExecutor({
    prisma,
    scope,
    org: "org",
    sessionId: "session",
  });
  expect(await handle!.executeTool("space_list", { space: null }, "empty")).toMatchObject({
    spaces: [{ id: DISK_A }],
  });
  active = false;
  expect(await handle!.executeTool("space_list", { space: scope.spaceId }, "native")).toMatchObject(
    { status: 403 },
  );
});
