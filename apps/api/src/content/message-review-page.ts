import { createHash } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { IsolationError, readMessageBlocks, type PrismaClient } from "@rakazo/db";
import { checkPageSource } from "@rakazo/page-kit/validate";
import { resolveThreadTarget } from "../threads/thread-target.js";

export async function messageReviewPage(db: PrismaClient, actor: Actor, input: { messageId: string; botId?: string; groupId?: string }) {
  const target = await resolveThreadTarget(db, actor, input);
  const message = await db.message.findFirst({
    where: { id: input.messageId, threadId: target.threadId, role: { in: ["user", "bot"] } },
    select: { id: true, blocks: true },
  });
  if (!message) throw new IsolationError();
  const text = readMessageBlocks(message).blocks.flatMap(block =>
    (block.kind === "text" || block.kind === "ask") && typeof block.text === "string" ? [block.text] : []
  ).join("\n\n").trim();
  if (!text) throw new ClientError("BAD_REQUEST", "这条消息没有可共享的正文");
  const id = "msg-" + createHash("sha256").update(JSON.stringify([actor.spaceId, actor.userId, message.id, text])).digest("hex");
  const title = Array.from(text.split(/\r?\n/, 1)[0] || text).slice(0, 60).join("");
  const literal = (value: string) => JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
  const source = `export default function Report() { return <Page title={${literal(title)}}><Text>{${literal(text)}}</Text></Page>; }`;
  const compiled = checkPageSource(source);
  if (!compiled.ok) throw new ClientError("BAD_REQUEST", "无法生成此消息的页面");
  // The owner and content key make retries (including simultaneous clicks) open one private snapshot.
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
    if (await tx.page.findUnique({where: {id}, select: {id:true}})) return;
    await tx.page.create({data: {
      id, userId: actor.userId, spaceId: actor.spaceId, title, visibility: "private",
      ...(target.kind === "bot" ? {botId: target.botId} : {groupId: target.groupId}),
      versions: {create: {version: 1, title, source, code: compiled.code, abilities: []}},
    }});
  });
  return {pageId:id};
}
