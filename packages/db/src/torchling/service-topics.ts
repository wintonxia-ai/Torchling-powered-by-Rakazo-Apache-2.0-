// A service DM has a unique (org, bot, member) identity shared by audit,
// consent and live delivery. UUIDv8 reserves the first 48 bits for its topic,
// leaving 74 random bits per idempotency key. Legacy UUIDv4 turns stay at home.
export const serviceTopic = /^[a-f0-9]{8}-[a-f0-9]{4}$/;
export function serviceNonce(nonce: string, threadId?: string) {
  if (!threadId || threadId === "home") return nonce;
  if (!serviceTopic.test(threadId)) throw Error("Invalid service topic");
  return threadId + "-8" + nonce.slice(15);
}

export const serviceTopicSql = `CASE WHEN substr(t.nonce::text,15,1)='8' THEN left(t.nonce::text,13) ELSE 'home' END`;
