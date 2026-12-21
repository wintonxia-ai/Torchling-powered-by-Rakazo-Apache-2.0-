import { t } from "@lingui/core/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { Button, toast } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { Notice } from "../../components/Notice";
import { useSave } from "../../lib/query/query";
import { withSpaceHeaders } from "../../lib/query/rpc";
import { EvolutionProposalInbox } from "../../stage-a/evolution/EvolutionProposalInbox";
import { useLiveRefresh } from "../../stage-a/live/transport";

export const memberProposal = z.object({
  id: z.uuid(),
  summary: z.string().trim().min(1),
  expiresAt: z.iso.datetime({ offset: true }),
});
const inbox = z.object({ teamId: z.uuid(), name: z.string(), items: z.array(memberProposal) });
const receipt = z.object({
  applied: z.literal(true),
  proposalId: z.uuid(),
  auditId: z.uuid(),
  revision: z.int().positive(),
  memberRevision: z.int().positive(),
  bot: z.string().min(1),
});
const directory = z.object({
  items: z.array(z.object({ id: z.uuid(), space: z.string(), leader: z.string() })),
});
async function findTeam(space: string, leader: string, signal: AbortSignal) {
  const data = directory.parse(
    await memberRequest(space, "/api/v1/torchling/ai-organizations", undefined, signal),
  );
  const matches = data.items.filter((team) => team.space === space && team.leader === leader);
  return matches.length === 1 ? (matches[0]?.id ?? null) : null;
}
const path = "/api/v1/torchling/ai-organizations/member-confirmations";
type Props = {
  user: string;
  space: string;
  leader: string;
  threadId: string;
  refresh: () => Promise<void>;
};
class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function memberRequest(
  space: string,
  url: string,
  body?: object,
  cancel?: AbortSignal,
) {
  const signal = deadlineSignal(30000, cancel);
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    signal,
    headers: withSpaceHeaders(body ? { "content-type": "application/json" } : undefined, space),
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 401 || response.status === 403)
    throw new Refusal(response.status, t`无权处理这项变更，请核对当前组织和负责人。`);
  if (response.status === 409)
    throw new Refusal(409, t`提案已失效或成员资料已更新，请刷新组织后重新申请。`);
  if (response.status === 400) throw new Refusal(400, t`请检查成员和岗位选择。`);
  if (!response.ok) throw Error(t`未能确认处理结果，请重新读取组织。`);
  return readBoundedJsonResponse<unknown>(response, 1024 * 1024, signal);
}
export function MemberInbox({ user, space, leader, threadId, refresh }: Props) {
  const queryKey = ["ai-member-inbox", user, space, leader, threadId];
  const query = useQuery({
    queryKey,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) =>
      inbox.parse(
        await memberRequest(
          space,
          path + "?" + new URLSearchParams({ leader, threadId }),
          undefined,
          signal,
        ),
      ),
  });
  const [lost, deny] = useState(false);
  useLiveRefresh(
    () => {
      deny(false);
      void query.refetch();
    },
    () => deny(true),
  );
  const [completed, remember] = useState<string[]>([]);
  const save = useSave({
    save: async (input: {
      proposalId: string;
      nonce: string;
      teamId: string;
      expiresAt: string;
    }) => {
      if (Date.parse(input.expiresAt) <= Date.now())
        throw new Refusal(409, t`提案已过期，请重新申请。`);
      const result = receipt.parse(
        await memberRequest(space, path, {
          proposalId: input.proposalId,
          nonce: input.nonce,
          teamId: input.teamId,
          leader,
          threadId,
          confirm: true,
        }),
      );
      if (result.proposalId !== input.proposalId) throw Error(t`请核对组织最新状态。`);
      return result;
    },
    stale: [queryKey, ["ai-organizations", user], ["torchling", "position-settings", user, space]],
    onSaved: async (_, input) => {
      remember((ids) => [...ids, input.proposalId]);
      try {
        await refresh();
        toast(t`成员变更已生效`, { closeButton: true });
      } catch {
        toast(t`成员变更已生效，请重新读取成员列表。`, { closeButton: true });
      }
    },
  });
  const data = !lost && !query.isError && query.isFetchedAfterMount ? query.data : undefined;
  const [, tick] = useState(0);
  const now = Date.now();
  const item = data?.items.find(
    (row) => !completed.includes(row.id) && Date.parse(row.expiresAt) > now,
  );
  useTimeout(
    () => tick((value) => value + 1),
    item ? Math.min(2147483647, Date.parse(item.expiresAt) - now) : null,
  );
  return (
    <EvolutionProposalInbox
      view="composer"
      user={user}
      space={space}
      leader={leader}
      threadId={threadId}
      resolvingTeam={query.isPending}
      resolvedTeam={data?.teamId}
      findTeam={query.isError ? findTeam : undefined}
      refresh={refresh}
      legacy={
        data &&
        item && (
          <section
            aria-label={t`成员提案`}
            className="mx-3 mb-9 flex min-w-0 shrink-0 items-center md:mx-[max(1.5rem,calc((100%_-_60rem)/2))] gap-3 rounded-xl bg-muted px-3 py-2 text-body-sm text-foreground"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate" title={item.summary}>
                {item.summary}
              </p>
              <p className="truncate text-label text-muted-foreground">{t`截止时间　${new Date(item.expiresAt).toLocaleString()}`}</p>
              {save.error && (
                <Notice tone="warning">
                  {save.error instanceof Refusal
                    ? save.error.message
                    : t`确认结果未知，可重试同一提案或刷新核对。`}
                </Notice>
              )}
            </div>
            <Decision
              key={item.id}
              disabled={save.pending || query.isFetching}
              choose={(nonce) =>
                save.run({ ...item, proposalId: item.id, teamId: data.teamId, nonce })
              }
            />
          </section>
        )
      }
    />
  );
}
function Decision({ disabled, choose }: { disabled: boolean; choose: (nonce: string) => void }) {
  const [nonce] = useState(() => crypto.randomUUID());
  return (
    <Button size="sm" disabled={disabled} onClick={() => choose(nonce)}>{t`确认此变更`}</Button>
  );
}
