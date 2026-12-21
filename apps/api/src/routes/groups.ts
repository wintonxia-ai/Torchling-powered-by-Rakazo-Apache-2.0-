import { wakeRun } from "@rakazo/adapters";
import type { RouterContext } from "./context.js";

export function resumePauseRoute({ authed, groupRepos, deps }: RouterContext) {
  return authed.groups.resumePause.handler(async ({ context, input }) => {
    const resumed = await groupRepos.resumePausedGroup(context.actor, input.groupId);
    if (resumed) {
      await Promise.all(resumed.runIds.map((id) => wakeRun(deps.jobs, id)));
      await deps.events.notify(resumed.threadId, resumed.eventSeq);
    }
    return { ok: true as const };
  });
}
