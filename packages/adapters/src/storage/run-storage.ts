import type { PrismaClient, Run } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import { z } from "zod";
import { externalStorage } from "../providers/storage/google-drive/index.js";
import type { ToolHandler } from "../runs/tools/run-tool-gate.js";
import { storageInput, storageVault } from "./contracts.js";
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
async function shared(db: PrismaClient, org: string, run: Caller, op: string, input: object) {
  const [row] = await db.$queryRaw<
    { data: unknown }[]
  >`SELECT torchling_governance.files(${org},NULL,${op},${JSON.stringify(input)}::jsonb,${run.botId},${run.id}) AS data`;
  return row?.data;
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
      const data = await shared(deps.prisma, org, run, op, { ...args, space });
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
