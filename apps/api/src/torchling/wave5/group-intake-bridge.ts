import { bindSpace, candidates } from "../../routes/torchling-work/access.js";
import type { Context, Source } from "../../routes/torchling-work/model.js";
import { check, WorkError } from "../../routes/torchling-work/model.js";
import { gate, lockSerial } from "./serial-allocator.js";
import { visibleSpaces } from "./work-overview.js";
export class WaveError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 422,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
export function groupKind(source: Source) {
  return source.threadId.startsWith("tlt_") ? "managed_group" : "native_group";
}
export function rootCollision(error: unknown) {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "23505" &&
    "constraint" in error &&
    (error.constraint === "work_orders_org_space_id_thread_id_message_id_key" ||
      error.constraint === "a_w5_group_root_once")
  );
}
async function lookup(ctx: Context, src: Source) {
  const spaces = await visibleSpaces(ctx);
  for (const space of spaces) {
    await bindSpace(ctx.tx, { ...ctx, spaceId: space.id });
    const {
      rows: [row],
    } = await ctx.tx.query<{
      linkedWorkId: string;
      linkedTaskNo: string;
      linkedSpaceId: string;
      creator_id: string;
      confirm_id: string;
    }>(
      `SELECT w.id "linkedWorkId",e.task_no "linkedTaskNo",e.space_id "linkedSpaceId",w.creator_id,w.confirm_id
 FROM torchling_governance.a_w5_work_extensions e JOIN torchling_governance.work_orders w ON w.id=e.work_id AND w.org=e.org AND w.space_id=e.space_id
 WHERE e.org=$1 AND e.space_id=$2 AND e.origin_kind=$3 AND e.origin_thread_id=$4 AND e.origin_message_id=$5 AND e.is_group_root`,
      [ctx.org, space.id, groupKind(src), src.threadId, src.messageId],
    );
    if (row) {
      await bindSpace(ctx.tx, ctx);
      return row;
    }
  }
  await bindSpace(ctx.tx, ctx);
  return null;
}
function duplicate(row: Awaited<ReturnType<typeof lookup>>): never {
  if (!row) throw new WorkError(404);
  const { linkedWorkId, linkedTaskNo, linkedSpaceId } = row;
  throw new WaveError(
    409,
    "GROUP_ROOT_ALREADY_EXISTS",
    "该群消息已生成唯一根工作单，请直接查看或追补原单。",
    { linkedWorkId, linkedTaskNo, linkedSpaceId },
  );
}
export async function groupIntake<T>(
  ctx: Context,
  source: Source,
  confirmId: string,
  botId: string,
  create: () => Promise<T>,
) {
  await gate(
    ctx,
    `w5:group-root:${ctx.org}:${groupKind(source)}:${source.threadId}:${source.messageId}`,
  );
  await lockSerial(ctx, "task");
  check(
    (await candidates(ctx, source))?.bots.some((b) => b.id === botId),
    404,
  );
  const row = await lookup(ctx, source);
  if (
    row &&
    (row.creator_id !== ctx.userId ||
      row.confirm_id !== confirmId ||
      row.linkedSpaceId !== ctx.spaceId)
  )
    duplicate(row);
  await ctx.tx.query("SAVEPOINT w5_group_root_sp");
  try {
    const result = await create();
    await ctx.tx.query("RELEASE SAVEPOINT w5_group_root_sp");
    return result;
  } catch (error) {
    if (!rootCollision(error)) throw error;
    await ctx.tx.query("ROLLBACK TO SAVEPOINT w5_group_root_sp");
    return duplicate(await lookup(ctx, source));
  }
}
export async function groupCards(ctx: Context, threadId: string, ids: string[]) {
  check(ids.length <= 500, 400);
  const { rows } = await ctx.tx.query<{
    message_id: string;
    workId: string;
    taskNo: string;
    latestRevision: number;
  }>(
    `SELECT c.message_id,c.work_id "workId",e.task_no "taskNo",greatest(c.latest_revision,w.revision) "latestRevision"
 FROM torchling_governance.a_w5_work_dynamic_cards c JOIN torchling_governance.a_w5_work_extensions e ON e.work_id=c.work_id
 JOIN torchling_governance.work_orders w ON w.id=e.work_id
 WHERE c.org=$1 AND c.space_id=$2 AND c.host_kind='managed_group' AND c.thread_id=$3 AND c.message_id=ANY($4::text[])`,
    [ctx.org, ctx.spaceId, threadId, ids],
  );
  return new Map(
    rows.map(({ message_id, ...card }) => [
      message_id,
      {
        ...card,
        spaceId: ctx.spaceId,
        hostKind: "managed_group",
        threadId,
        messageId: message_id,
        autoSend: false,
      },
    ]),
  );
}
