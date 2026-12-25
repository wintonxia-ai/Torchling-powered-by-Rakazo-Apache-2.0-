import type { SecretStore } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { mountFileSpaces } from "./index.js";

const ORIGIN = "https://desk.example";
const DISK_PROJECT = "11111111-1111-4111-8111-111111111111";
const DISK_FOREIGN = "22222222-2222-4222-8222-222222222222";
const DOC_CONTRACT = "33333333-3333-4333-8333-333333333333";
const REV_CONTRACT = "44444444-4444-4444-8444-444444444444";
const LEGACY_ENTRY = "55555555-5555-4555-8555-555555555555";
const FOLDER_ID = "66666666-6666-4666-8666-666666666666";

function buildApp(opts: { hasTarget?: boolean; disk?: string | null; sessionSpaceId?: string }) {
  const { hasTarget = true, disk = DISK_PROJECT, sessionSpaceId = "space-500kw" } = opts;
  const tx = {
    $executeRaw: async () => 1,
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?");
      if (sql.includes("workbench_targets")) {
        return hasTarget
          ? [{ assignment: "assign-500kw", bot: "bot-project", space: sessionSpaceId }]
          : [];
      }
      if (sql.includes("document_disk")) {
        return [{ disk }];
      }
      if (sql.includes("'catalog_existing'")) {
        return [
          {
            result: {
              spaces: [
                {
                  id: DISK_PROJECT,
                  kind: "project",
                  name: "500kW项目微盘",
                  native: "space-500kw",
                },
              ],
            },
          },
        ];
      }
      if (sql.includes("'list'")) {
        return [
          {
            result: {
              folders: [{ id: FOLDER_ID, name: "合同文档" }],
              rows: [{ id: LEGACY_ENTRY, parent: FOLDER_ID, folder: false }],
            },
          },
        ];
      }
      if (sql.includes("a_doc_assets")) {
        const docFilter = values[3] as string | null;
        const revFilter = values[5] as string | null;
        if (docFilter && (docFilter !== DOC_CONTRACT || revFilter !== REV_CONTRACT)) return [];
        return [
          {
            docId: DOC_CONTRACT,
            revisionId: REV_CONTRACT,
            name: "500kW合同.docx",
            legacyRef: LEGACY_ENTRY,
          },
        ];
      }
      return [];
    },
  };
  const prisma = {
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
  } as unknown as PrismaClient;

  const app = new Hono();
  mountFileSpaces(app, "org-1", ORIGIN, prisma, {} as SecretStore, async () => ({
    sessionId: "sess-1",
    actor: {
      userId: "user-1",
      spaceId: sessionSpaceId,
      email: "user@example.com",
      isDeploymentOwner: false,
    },
  }));
  return app;
}

describe("supervision @文档 mention-search and mention-resolve", () => {
  it("lists and resolves readable project WeDrive documents for an authorized supervision assignment", async () => {
    const app = buildApp({});
    const searchRes = await app.request(
      "/api/v1/torchling/file-spaces/mention-search?botId=bot-project&assignmentId=assign-500kw&q=500kW",
      {
        headers: {
          origin: ORIGIN,
          "x-rakazo-space-id": "space-500kw",
        },
      },
    );
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as {
      uid: string;
      hasAccess: boolean;
      rows: Array<{
        disk: string;
        kind: string;
        driveName: string;
        native: string | null;
        docId: string;
        revisionId: string;
        name: string;
        folder: string | null;
      }>;
    };
    expect(searchBody.uid).toBe("user-1");
    expect(searchBody.hasAccess).toBe(true);
    expect(searchBody.rows).toEqual([
      {
        disk: DISK_PROJECT,
        kind: "project",
        driveName: "500kW项目微盘",
        native: "space-500kw",
        docId: DOC_CONTRACT,
        revisionId: REV_CONTRACT,
        name: "500kW合同.docx",
        parent: FOLDER_ID,
        folder: "合同文档",
      },
    ]);

    const resolveRes = await app.request("/api/v1/torchling/file-spaces/mention-resolve", {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": "space-500kw",
      },
      body: JSON.stringify({
        botId: "bot-project",
        assignmentId: "assign-500kw",
        disk: DISK_PROJECT,
        documentId: DOC_CONTRACT,
        revision: REV_CONTRACT,
        nativeSpaceId: "space-500kw",
      }),
    });
    expect(resolveRes.status).toBe(200);
    const resolveBody = (await resolveRes.json()) as { rows: unknown[] };
    expect(resolveBody.rows).toHaveLength(1);
  });

  it("denies cross-space disk/space references and revoked assignments with 403", async () => {
    const app = buildApp({});

    // Cross-space x-rakazo-space-id header mismatch -> 403.
    const wrongHeader = await app.request(
      "/api/v1/torchling/file-spaces/mention-search?botId=bot-project&assignmentId=assign-500kw",
      {
        headers: { origin: ORIGIN, "x-rakazo-space-id": "other-space" },
      },
    );
    expect(wrongHeader.status).toBe(403);

    // Cross-space disk UUID in mention-resolve -> 403.
    const foreignDisk = await app.request("/api/v1/torchling/file-spaces/mention-resolve", {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": "space-500kw",
      },
      body: JSON.stringify({
        botId: "bot-project",
        assignmentId: "assign-500kw",
        disk: DISK_FOREIGN,
        documentId: DOC_CONTRACT,
        revision: REV_CONTRACT,
        nativeSpaceId: "space-500kw",
      }),
    });
    expect(foreignDisk.status).toBe(403);

    // Revoked / unauthorized supervision assignment -> 403.
    const noTargetApp = buildApp({ hasTarget: false });
    const deniedSearch = await noTargetApp.request(
      "/api/v1/torchling/file-spaces/mention-search?botId=bot-project&assignmentId=assign-500kw",
      {
        headers: { origin: ORIGIN, "x-rakazo-space-id": "space-500kw" },
      },
    );
    expect(deniedSearch.status).toBe(403);
  });

  it("returns hasAccess=false on search and 403 on resolve when supervision bot has no WeDrive grant", async () => {
    const app = buildApp({ disk: null });
    const searchRes = await app.request(
      "/api/v1/torchling/file-spaces/mention-search?botId=bot-project&assignmentId=assign-500kw",
      {
        headers: { origin: ORIGIN, "x-rakazo-space-id": "space-500kw" },
      },
    );
    expect(searchRes.status).toBe(200);
    expect(await searchRes.json()).toEqual({ uid: "user-1", rows: [], hasAccess: false });

    const resolveRes = await app.request("/api/v1/torchling/file-spaces/mention-resolve", {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": "space-500kw",
      },
      body: JSON.stringify({
        botId: "bot-project",
        assignmentId: "assign-500kw",
        disk: DISK_PROJECT,
        documentId: DOC_CONTRACT,
        revision: REV_CONTRACT,
        nativeSpaceId: "space-500kw",
      }),
    });
    expect(resolveRes.status).toBe(403);
  });
});
