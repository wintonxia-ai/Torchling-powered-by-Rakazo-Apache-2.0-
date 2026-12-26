/** Bot RPC payload: Home omits threadId; a topic session always carries it. */
export function botThreadRpcTarget(botId: string, threadId?: string) {
  return threadId ? { botId, threadId } : { botId };
}

/** Pending-attachment store key. Home stays the bot id so existing discard callers keep working. */
export function composerAttachmentThreadKey(
  groupId: string | undefined,
  botId: string | undefined,
  threadId?: string,
) {
  if (groupId) return groupId;
  return threadId && botId ? `${botId}:thread:${threadId}` : botId;
}
