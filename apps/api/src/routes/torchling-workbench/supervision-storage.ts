import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { extractSpaceFileExcerpt, readOnlySpaceTools, storageInput } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import { authorize, DocError, engineTx, lockDocument, readRevision } from "@rakazo/db/doc-engine";
import { z } from "zod";
import { configured, identify } from "../torchling-documents/acl-and-tickets.js";
import {
  fileSpaceAsset,
  syncFileSpaceAssetProjection,
} from "../torchling-documents/resumable-uploads.js";
import { readBytes } from "../torchling-documents/revisions-and-stream.js";

const diskTools = readOnlySpaceTools.filter(
  (t) => t.name === "space_list" || t.name === "space_read",
);
const STORAGE_MARKER = "application/x-torchling-document";
const DENIED = { error: "Storage access denied", status: 403 } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeOptionalStorageArgs(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const next: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  if (next.space === null) delete next.space;
  for (const key of ["space", "parent", "q"] as const) {
    if (typeof next[key] === "string" && next[key].trim() === "") {
      delete next[key];
    }
  }
  return next;
}

const toolInput = storageInput.omit({ media: true, content: true, view: true }).extend({
  space: z.uuid().optional(),
  offset: z.int().nonnegative().optional(),
});

const catalogSchema = z.object({
  spaces: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      kind: z.string(),
      permission: z.string(),
      native: z.string().nullable().optional(),
    }),
  ),
});

const fileEntrySchema = z.object({
  name: z.string(),
  content: z.string().nullable().optional(),
  media: z.string(),
});

export type StorageStage =
  | "disk-scope"
  | "disk-recheck"
  | "disk-list"
  | "disk-read"
  | "doc-lookup"
  | "doc-sync"
  | "doc-authorize"
  | "doc-revision"
  | "doc-blob"
  | "disk-extract";

// Only project-tools holds the live project audience and session locks through the read.
type ProjectRead = { mark: (stage: StorageStage) => void };

export type SupervisionStorageScope = {
  userId: string;
  spaceId: string;
  botId: string;
};

export type SupervisionStorageHandle = {
  disk: string;
  tools: typeof readOnlySpaceTools;
  executeTool: NonNullable<AgentRunRequest["executeTool"]>;
};

/**
 * Resolves the live WeDrive file-space UUID granted to both the supervising user
 * and the supervised Bot inside `scope.spaceId`. Returns `null` if the user is not
 * a member of `scope.spaceId`, the Bot does not belong to it, or the Bot lacks a
 * live WeDrive read-only grant.
 */
export async function resolveSupervisionDisk(
  prisma: Pick<PrismaClient, "$transaction">,
  org: string,
  sessionId: string,
  scope: SupervisionStorageScope,
): Promise<string | null> {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.org_id',${org},true),set_config('app.user_id',${scope.userId},true),set_config('app.space_id',${scope.spaceId},true),set_config('app.rls_bypass','off',true)`;
      const [row] = await tx.$queryRaw<
        { disk: string | null }[]
      >`SELECT torchling_governance.document_disk(${org},${sessionId},${scope.spaceId},${scope.botId},NULL) AS disk`;
      return row?.disk ?? null;
    });
  } catch {
    return null;
  }
}

async function readProjectedDocumentBytes(
  org: string,
  sessionId: string,
  scope: SupervisionStorageScope,
  disk: string,
  entryId: string,
  project?: ProjectRead,
): Promise<{ name: string; media: string; bytes: Buffer } | null> {
  project?.mark("doc-lookup");
  const docs = configured(org);
  if (!docs) return null;
  const actor = await identify(docs, scope.userId, sessionId);
  const id = await fileSpaceAsset(docs, actor, disk, entryId);
  if (!id) return null;
  if (project) {
    project.mark("doc-sync");
    // Revalidate source rights and refresh the member's grant before taking read locks.
    await syncFileSpaceAssetProjection(docs, actor, disk, id);
    project.mark("doc-authorize");
  }
  const loaded = await engineTx(docs.pool, org, async (tx) => {
    const locked = await lockDocument(tx, actor, id);
    if (locked.asset.source_file_space_id !== disk) return null;
    await authorize(locked, "read");
    project?.mark("doc-revision");
    const rev = await readRevision(locked, locked.asset.current_revision_id);
    return {
      name: locked.asset.file_name,
      media: locked.asset.detected_mime,
      rev,
    };
  });
  if (!loaded) return null;
  project?.mark("doc-blob");
  const bytes = await readBytes(docs, loaded.rev, 0, Number(loaded.rev.size_bytes));
  return { name: loaded.name, media: loaded.media, bytes };
}

/**
 * Builds a read-only WeDrive tool executor strictly pinned to the single file space
 * verified for `(org, sessionId, scope)`. Returns `null` when the Bot has no live
 * WeDrive grant so callers mount zero storage tools (fail-closed).
 */
export async function createSupervisionStorageExecutor({
  prisma,
  org,
  sessionId,
  scope,
  project,
}: {
  project?: ProjectRead;
  prisma: PrismaClient;
  org: string;
  sessionId: string;
  scope: SupervisionStorageScope;
}): Promise<SupervisionStorageHandle | null> {
  const mark = project?.mark;
  const disk = await resolveSupervisionDisk(prisma, org, sessionId, scope);
  if (!disk) return null;

  const executeTool: NonNullable<AgentRunRequest["executeTool"]> = async (
    name,
    rawArgs,
    _executionId,
    route,
  ) => {
    mark?.("disk-scope");
    if (route || !diskTools.some((t) => t.name === name)) return DENIED;
    const normalized = normalizeOptionalStorageArgs(rawArgs);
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
    // Both entry points use the same live grant. Never resolve a caller-supplied disk.
    if (typeof normalized.space === "string") {
      const requested = normalized.space.toLowerCase();
      if (requested !== scope.spaceId.toLowerCase() && requested !== disk.toLowerCase())
        return DENIED;
      normalized.space = disk;
    }
    if (normalized.parent === disk || normalized.parent === scope.spaceId) {
      delete normalized.parent;
    }
    const parsed = toolInput.safeParse(normalized);
    if (!parsed.success) return DENIED;
    const { space, offset, ...fields } = parsed.data;

    let file: { name: string; media: string; bytes: Buffer; marker?: false };
    mark?.("disk-recheck");
    try {
      const result = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.org_id',${org},true),set_config('app.user_id',${scope.userId},true),set_config('app.space_id',${scope.spaceId},true),set_config('app.rls_bypass','off',true)`;
        const [live] = await tx.$queryRaw<
          { disk: string | null }[]
        >`SELECT torchling_governance.document_disk(${org},${sessionId},${scope.spaceId},${scope.botId},NULL) AS disk`;
        if (!live?.disk || live.disk !== disk) return DENIED;

        mark?.(name === "space_list" ? "disk-list" : "disk-read");
        let catalog: z.infer<typeof catalogSchema> | undefined;
        if (name === "space_list" && !space && !fields.q && !fields.parent) {
          const [catRow] = await tx.$queryRaw<
            { data: unknown }[]
          >`SELECT torchling_governance.files(${org},${sessionId},'catalog_existing','{}'::jsonb) AS data`;
          const parsedCatalog = catalogSchema.parse(catRow?.data);
          const matched = parsedCatalog.spaces.filter((s) => s.id === disk);
          catalog = { spaces: matched };
          // Keep the discovery response and list the verified project's root in the same call.
          if (matched[0]?.kind !== "project") return catalog;
        }

        if (name === "space_list") {
          const [listRow] = await tx.$queryRaw<
            { data: unknown }[]
          >`SELECT torchling_governance.files(${org},${sessionId},'list',${JSON.stringify({ ...fields, space: disk })}::jsonb) AS data`;
          const listing = listRow?.data ?? { folders: [], rows: [] };
          return catalog && typeof listing === "object" ? { ...listing, ...catalog } : listing;
        }

        if (!fields.id) return DENIED;
        const [fileRow] = await tx.$queryRaw<
          { data: unknown }[]
        >`SELECT torchling_governance.files(${org},${sessionId},'read',${JSON.stringify({ id: fields.id, space: disk })}::jsonb) AS data`;
        return fileRow?.data;
      });

      if (name === "space_list" || result === DENIED) return result;
      if (!fields.id) return DENIED;
      const entry = fileEntrySchema.parse(result);
      if (entry.media === STORAGE_MARKER) {
        const projected = await readProjectedDocumentBytes(
          org,
          sessionId,
          scope,
          disk,
          fields.id.toLowerCase(),
          project,
        );
        if (!projected) return DENIED;
        mark?.("disk-recheck");
        const rechecked = await resolveSupervisionDisk(prisma, org, sessionId, scope);
        if (rechecked !== disk) return DENIED;
        file = projected;
      } else {
        file = {
          name: entry.name,
          media: entry.media,
          bytes: Buffer.from(entry.content ?? "", "base64"),
          marker: false,
        };
      }
    } catch (error) {
      if (project && error instanceof DocError && error.status === 503) throw error;
      return DENIED;
    }
    // Parsing a large PDF must not hold disk locks or turn a parser failure into an ACL denial.
    mark?.("disk-extract");
    try {
      return {
        ...(file.marker === false ? { marker: false } : {}),
        ...extractSpaceFileExcerpt(file.name, file.media, file.bytes, offset ?? 0),
        untrustedContent: true,
      };
    } catch {
      if (project) throw new Error("File excerpt unavailable");
      return DENIED;
    }
  };

  return {
    disk,
    tools: diskTools,
    executeTool,
  };
}
