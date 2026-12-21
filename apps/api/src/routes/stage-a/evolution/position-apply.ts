import { drift, publishPosition } from "@rakazo/db/stage-a";
import type { Apply, Prepared } from "./schemas.js";
export function preparePosition(c: Apply): Prepared {
  const { result } = c.plan;
  if (!("position" in result) || result.diff.kind !== "position") throw drift();
  const { position, diff } = result;
  return {
    resultRef: "bot:" + diff.targetBotId,
    rollbackRevision: String(position.revision),
    rollbackSnapshot: {
      profile: position.previous,
      revision: position.profileRevision,
      membershipInstanceId: position.post?.membership_instance_id,
      linkRevision: position.post?.link_revision,
    },
    readback: {
      botId: diff.targetBotId,
      revision: diff.afterRevision,
      contentDigest: diff.afterDigest,
      totalLength: diff.totalLength,
    },
    publish: () => publishPosition(c.db, { ...c.s, botId: diff.targetBotId }, c.row.id, position),
  };
}
