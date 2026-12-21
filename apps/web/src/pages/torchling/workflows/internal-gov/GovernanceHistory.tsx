import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { Notice } from "../../../../components/Notice";
import { createSpaceRpc } from "../../../../lib/query/rpc";
import { EvolutionProposalInbox } from "../../../../stage-a/evolution/EvolutionProposalInbox";
import { cards } from "../../../../stage-a/live/AuditCard";
import { currentGrant, useLiveRefresh } from "../../../../stage-a/live/transport";
import { memberRequest } from "../../../role-workbench/member-confirmation";
import { live } from "../client";

type Props = { user: string; teamId: string; space: string; leader?: string };
export function GovernanceHistory({ user, teamId, space, leader }: Props) {
  const [lost, deny] = useState(false);
  const audits = useQuery({
    ...live,
    queryKey: ["torchling", "org-changes", user, space, teamId, leader],
    enabled: !!leader && !lost,
    queryFn: async ({ signal }) => {
      if (!leader) return [];
      const grant = AbortSignal.any([signal, currentGrant()]);
      const bot = await createSpaceRpc(space).bots.get({ botId: leader }, { signal: grant });
      if (bot.id !== leader || bot.spaceId !== space || !bot.threadId)
        throw Error("组织主会话不匹配");
      const url =
        "/api/v1/torchling/stage-a/org-changes/cards?" +
        new URLSearchParams({ thread: bot.threadId });
      const response = await memberRequest(space, url, undefined, grant);
      grant.throwIfAborted();
      return z.object({ cards }).parse(response).cards;
    },
  });
  useLiveRefresh(
    () => {
      deny(false);
      if (leader) void audits.refetch();
    },
    () => deny(true),
  );
  if (lost) return null;
  return (
    <>
      <EvolutionProposalInbox
        view="history"
        user={user}
        space={space}
        teamId={teamId}
        audits={leader && audits.isFetchedAfterMount && !audits.isError ? audits.data : undefined}
      />
      {audits.isError && (
        <Notice tone="warning">
          暂时无法读取组织变更记录。
          <Button variant="ghost" size="sm" onClick={() => void audits.refetch()}>
            重新读取
          </Button>
        </Notice>
      )}
    </>
  );
}
