import { createHash } from "node:crypto";
import type { PrismaClient, Run } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import { z } from "zod";
import { externalStorage } from "../providers/storage/google-drive/index.js";
import type { ToolHandler } from "../runs/tools/run-tool-gate.js";
import { storageInput, storageVault } from "./contracts.js";
import { readSpaceDocument } from "./space-document-reader.js";
import { spaceTools, storageTools } from "./storage.tool-definition.js";

type Caller = Pick<Run, "id" | "userId" | "botId" | "spaceId" | "trigger">;
const ticket = z.object({
  revision: z.uuid(),
  role: z.enum(["access", "manage"]),
  version: z.uuid(),
  root: z.string().nullable(),
  sealed: z.string().nullable(),
});
async function delegation(db: PrismaClient, org: string, run: Caller, op: string) {
  const param = JSON.stringify({ run: run.id, bot: run.botId });
  const [row] = await db.$queryRaw<
    { data: unknown }[]
  >`SELECT torchling_governance.storage(${org},NULL,${op},${param}::jsonb) AS data`;
  return ticket.safeParse(row?.data).data;
}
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
export async function selectStorageTools(db: PrismaClient, run: Caller) {
  const org = companyWorkspaceOrg();
  if (!org || run.trigger !== "user" || process.env.AGENT_RUNTIME !== "pi") return [];
  try {
    const drive = externalStorage().configured
      ? await delegation(db, org, run, "offer")
      : undefined;
    const { spaces } = catalog.parse(await shared(db, org, run, "catalog", {}));
    return [
      ...(drive ? storageTools.filter((t) => t.readOnly || drive.role === "manage") : []),
      ...spaceTools.filter((t) =>
        t.readOnly ? spaces.length > 0 : spaces.some((s) => s.permission === "manage"),
      ),
    ];
  } catch {
    // Older schemas and unverified message authors expose no storage tools.
    return [];
  }
}
const input = storageInput.omit({ media: true, content: true, view: true }).extend({
  space: z.uuid().optional(),
  offset: z.int().nonnegative().optional(),
  action: z.enum(["rename", "move", "trash", "mkdir", "upload", "edit", "restore"]).optional(),
  text: z.string().max(64000).optional(),
});
function excerpt(data: unknown, offset = 0) {
  const { name, content, media } = z
    .object({ name: z.string(), content: z.string(), media: z.string() })
    .parse(data);
  const bytes = Buffer.from(content, "base64");
  let end = Math.min(offset + 12000, bytes.length);
  while (end > offset && end < bytes.length && ((bytes[end] ?? 0) & 192) === 128) end--;
  return {
    name,
    media,
    size: bytes.length,
    excerpt: media.startsWith("text/") ? bytes.subarray(offset, end).toString("utf8") : undefined,
    truncated: bytes.length > end,
    ...(media.startsWith("text/") && end < bytes.length ? { nextOffset: end } : {}),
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
      !ctx.tools.offered.some((t) => !t.route && t.name === call.name)
    )
      return denied;
    const { space, text, action, offset, ...fields } = input.parse(call.args);
    const args = {
      ...fields,
      ...(text !== undefined
        ? { content: Buffer.from(text).toString("base64"), media: "text/plain" }
        : {}),
    };
    if (call.name.startsWith("space_")) {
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
        return op === "read" ? excerpt(file, offset) : file;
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
      return op === "read" ? excerpt(data, offset) : data;
    }
    const provider = externalStorage();
    const grant = await delegation(deps.prisma, org, run, "execute");
    const tool = storageTools.find((t) => t.name === call.name);
    if (
      !provider.configured ||
      !grant?.sealed ||
      !tool ||
      (!tool.readOnly && grant.role !== "manage")
    )
      return denied;
    const op = call.name === "gdrive_move_or_delete" ? action : call.name.slice(7);
    if (!op || (call.name === "gdrive_move_or_delete" && !["trash", "move", "rename"].includes(op)))
      return denied;
    const check = async () => {
      const current = await delegation(deps.prisma, org, run, "execute");
      if (
        !current ||
        current.revision !== grant.revision ||
        current.version !== grant.version ||
        current.role !== grant.role ||
        current.root !== grant.root
      )
        throw Error("Grant expired");
    };
    const vault = storageVault(deps.secretStore, { org, userId: run.userId, spaceId: run.spaceId });
    const data = await provider.perform(
      await vault.credentials(grant.sealed),
      op,
      args,
      check,
      grant.root,
    );
    await check();
    if (op === "read") return excerpt(data);
    return op === "list" ? { rows: data.rows } : data;
  };
  let result: unknown;
  try {
    result = await perform();
  } catch {
    result = denied;
  }
  return call.finish(result);
};
