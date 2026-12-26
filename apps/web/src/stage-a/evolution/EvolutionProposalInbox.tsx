import { Button } from "@rakazo/ui-web";
import { useInfiniteQuery, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Notice } from "../../components/Notice";
import { SpaLink } from "../../components/SpaLink";
import { useSave } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import {
  EnterpriseAccess,
  useEvolutionAccess,
  usePersonalEvolutionAccess,
} from "../../shell-v3/enterprise-access";
import type { Audit } from "../live/AuditCard";
import { AuditCard } from "../live/AuditCard";
import { useLiveRefresh } from "../live/transport";
import type { Target } from "./api";
import { confirm, history, list, Refusal, reject, scopeKey } from "./api";
import { ComposerProposal } from "./ComposerProposal";
import type { Controls, Decision, Receipt, Terminal } from "./EvolutionProposalCard";
import { detailOptions, EvolutionProposalCard } from "./EvolutionProposalCard";
import { ProposalHistory } from "./ProposalHistory";
import type { Proposal } from "./schemas";

type Props = Target & {
  view?: "composer" | "history";
  legacy?: ReactNode;
  resolvingTeam?: boolean;
  resolvedTeam?: string;
  findTeam?: (space: string, leader: string, signal: AbortSignal) => Promise<string | null>;
  audits?: Audit[];
  refresh?: () => Promise<void>;
  emptyHint?: string;
};
const options = {
  initialPageParam: "",
  getNextPageParam: (page: { nextCursor: string | null }) => page.nextCursor || undefined,
  retry: false,
  gcTime: 0,
  refetchOnMount: "always",
  refetchOnWindowFocus: "always",
} as const;
export function unique<T>(items: T[], key: (row: T) => string) {
  return [...new Map(items.map((item) => [key(item), item])).values()];
}
function Retry({ label, reload }: { label: string; reload: () => unknown }) {
  return (
    <Notice tone="warning">
      {label}
      <Button size="lg" variant="ghost" onClick={() => void reload()}>
        重新读取
      </Button>
    </Notice>
  );
}
export function EvolutionProposalInbox(props: Props) {
  const orgAccess = useEvolutionAccess(props.user, props.space);
  const personalAccess = usePersonalEvolutionAccess(props.user, props.space);
  const available = props.scopeKind === "personal_home" ? personalAccess : orgAccess;
  if (import.meta.env.VITE_TORCHLING_V3 === "1" && !available) return <>{props.legacy}</>;
  const { user, space, teamId, leader, threadId } = props;
  if (!user || !space || !(teamId || (leader && threadId))) return null;
  if (props.scopeKind === "personal_home" && (teamId != null || !leader || !threadId)) return null;
  return (
    <SpaceRpcProvider spaceId={space}>
      <Inbox
        key={JSON.stringify([user, space, props.scopeKind, teamId, leader, threadId, props.view])}
        {...props}
      />
    </SpaceRpcProvider>
  );
}
function Inbox(props: Props) {
  const { user, space, leader, threadId, resolvedTeam, refresh, audits = [] } = props;
  const client = useQueryClient();
  const scope = scopeKey(props);
  const personal = props.scopeKind === "personal_home";
  const [checking, verify] = useState(false);
  const epoch = useRef(0);
  const submission = useRef<{ version: number; standardId?: string }>({ version: 0 });
  const [held, hold] = useState<string[]>([]);
  const [deniedIds, remove] = useState<string[]>([]);

  const [lost, deny] = useState(false);
  const [shutdown, disable] = useState(false);
  const [knownTeam, remember] = useState<string>();
  const [warning, warn] = useState("");
  const [blocked, block] = useState<string[]>([]);
  // Keep the earliest local deadline for this draft, including overlapping pages and refetches.
  const [deadlines] = useState(() => new Map<string, number>());
  function deadline(item: Proposal, serverNow?: string, receivedAt = Date.now()) {
    const id = item.id + item.diffDigest;
    const prior = deadlines.get(id) ?? Infinity;
    if (!serverNow) return prior;
    const local = Math.min(prior, receivedAt + Date.parse(item.expiresAt) - Date.parse(serverNow));
    deadlines.set(id, local);
    return local;
  }
  const pending = useInfiniteQuery({
    ...options,
    queryKey: [...scope, "list", props.teamId, leader, threadId],
    enabled: props.view !== "history" && !lost && !shutdown,
    queryFn: async ({ pageParam, signal }) => {
      const page = await list(props, pageParam, signal);
      const receivedAt = Date.now();
      for (const item of page.items) deadline(item, page.serverNow, receivedAt);
      return page;
    },
  });
  const first = pending.isFetchedAfterMount ? pending.data?.pages[0] : undefined;
  const directTeam = personal
    ? undefined
    : (props.teamId ?? first?.teamId ?? knownTeam ?? resolvedTeam);
  const disabled =
    shutdown ||
    (pending.error instanceof Refusal && pending.error.code === "FEATURE_DISABLED") ||
    first?.enabled === false;
  const directory = useQuery({
    queryKey: [...scope, "directory", leader, threadId],
    enabled: !personal && !lost && disabled && !directTeam && !!props.findTeam && !!leader,
    queryFn: ({ signal }) =>
      leader && props.findTeam ? props.findTeam(space, leader, signal) : null,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const teamId = personal
    ? null
    : (directTeam ??
      (disabled && directory.isFetchedAfterMount && !directory.isError
        ? (directory.data ?? undefined)
        : undefined));
  const historyQuery = useInfiniteQuery({
    ...options,
    queryKey: [...scope, "history", teamId, leader, threadId],
    enabled: teamId !== undefined && !lost,
    queryFn: ({ pageParam, signal }) =>
      history(space, teamId === undefined ? "" : teamId, pageParam, signal),
  });
  const invalid = [pending.error, historyQuery.error].some(
    (err) => err instanceof Refusal && err.denied && err.code !== "FEATURE_DISABLED",
  );
  // A live deployment can still refuse a particular workspace. Stop automatic
  // focus and stream reads there until a fresh session rechecks access.
  const blockEvolution = useContext(EnterpriseAccess)?.blockEvolution;
  useEffect(() => {
    if (import.meta.env.VITE_TORCHLING_V3 === "1" && (invalid || disabled)) blockEvolution?.(space);
  }, [blockEvolution, disabled, invalid, space]);
  const hidden = lost || invalid || (props.view === "composer" && disabled);
  const activeTeam = useRef(teamId);
  activeTeam.current = hidden ? undefined : teamId;
  const receiptPrefix = [...scope, "receipts", teamId];
  const receiptKey = [...receiptPrefix, leader, threadId];
  const { data: stored = [] } = useQuery<Receipt[]>({
    queryKey: receiptKey,
    queryFn: () => [],
    enabled: false,
    gcTime: 0,
  });
  const canShow = (item: Proposal) =>
    !deniedIds.includes(item.id) &&
    !(
      item.kind === "enterprise_standard" &&
      (checking || pending.isRefetchError || historyQuery.isRefetchError)
    );
  const receipts = stored.filter((r) => canShow(r.item));
  useLayoutEffect(
    () => () => {
      activeTeam.current = undefined;
      epoch.current++;
    },
    [],
  );
  function clear() {
    epoch.current++;
    verify(false);
    activeTeam.current = undefined;
    deny(true);
    void client.cancelQueries({ queryKey: scope });
    client.removeQueries({ queryKey: scope });
  }
  useEffect(() => {
    if (invalid) {
      deny(true);
      client.removeQueries({ queryKey: ["torchling", "evolution", user, space] });
    }
  }, [invalid, client, user, space]);
  function reauthorize() {
    // The stream deliberately carries no payload. Reauthorize sensitive rows on
    // every signal; an older list, record or in-flight decision cannot restore one.
    const version = ++epoch.current;
    const id = submission.current.standardId;
    if (id) hold((ids) => (ids.includes(id) ? ids : [...ids, id]));
    verify(true);
    void client.cancelQueries({
      queryKey: scope,
      predicate: ({ queryKey }) =>
        queryKey.includes("enterprise_standard") ||
        queryKey[scope.length] === "list" ||
        queryKey[scope.length] === "history",
    });
    client.setQueryData<Receipt[]>(receiptKey, (prior) =>
      prior?.filter((r) => r.item.kind !== "enterprise_standard"),
    );
    void Promise.all([pending.refetch(), historyQuery.refetch()]).then(
      ([listResult, pastResult]) => {
        if (version !== epoch.current) return;
        verify(false);
        if (listResult.isError || pastResult.isError)
          client.removeQueries({
            queryKey: scope,
            predicate: ({ queryKey }) => queryKey.includes("enterprise_standard"),
          });
      },
    );
  }
  useLiveRefresh(() => {
    if (import.meta.env.VITE_TORCHLING_V3 === "1" && (disabled || lost || invalid)) return;
    if (props.view === "history" && !personal) {
      deny(false);
      void historyQuery.refetch();
      return;
    }
    deny(false);
    disable(false);
    if (personal) {
      reauthorize();
    } else {
      void pending.refetch();
      if (disabled && !directTeam && props.findTeam) void directory.refetch();
      if (teamId) void historyQuery.refetch();
    }
  }, clear);
  const refreshBoth = () => {
    for (const section of ["list", "history"])
      void client.invalidateQueries({ queryKey: [...scope, section] });
    if (!personal) void client.invalidateQueries({ queryKey: ["ai-member-inbox", user, space] });
  };
  const refused: Controls["refused"] = (error, item) => {
    if (error.denied) {
      if (personal && error.scopedDenial) {
        remove((ids) => (ids.includes(item.id) ? ids : [...ids, item.id]));
        warn(error.message);
        client.removeQueries({ queryKey: [...scope, teamId, leader, threadId, item.id] });
        refreshBoth();
      } else if (error.code === "FEATURE_DISABLED") {
        remember(teamId ?? undefined);
        disable(true);
        if (teamId !== undefined) void historyQuery.refetch();
      } else clear();
      return;
    }
    if (error.status === 400) return;
    warn(error.message);
    block((current) => [...current, item.id + item.diffDigest]);
    refreshBoth();
  };
  function keep(receipt: Receipt) {
    if (personal) {
      client.setQueryData<Receipt[]>(receiptKey, (prior = []) => [
        receipt,
        ...prior.filter((r) => r.item.id !== receipt.item.id),
      ]);
      return;
    }
    // Notify only mounted views of this team that saw the proposal. A new thread starts empty.
    const views = client.getQueryCache().findAll({ queryKey: receiptPrefix });
    for (const view of views) {
      if (!view.getObserversCount()) continue;
      const [, , , , , , viewLeader, viewThread] = view.queryKey;
      const listKey = [...scope, "list", viewThread ? undefined : teamId, viewLeader, viewThread];
      const loaded = client.getQueryData<{ pages: { items: Proposal[] }[] }>(listKey);
      if (
        viewThread !== threadId &&
        !loaded?.pages.some((page) => page.items.some((row) => row.id === receipt.item.id))
      )
        continue;
      client.setQueryData<Receipt[]>(view.queryKey, (prior = []) => [
        receipt,
        ...prior.filter((r) => r.item.id !== receipt.item.id),
      ]);
    }
  }
  function reconcile(receipt: Receipt, record: Terminal) {
    if (teamId === undefined || activeTeam.current !== teamId) return;
    const terminal = { state: record.state, eventId: record.eventId };
    client.setQueriesData<Receipt[]>({ queryKey: receiptPrefix }, (prior) => {
      const match = prior?.find(
        (r) => r.item.id === receipt.item.id && r.requestId === receipt.requestId,
      );
      if (!match || match.result || match.terminal) return prior;
      return prior?.map((r) => (r === match ? { ...r, terminal } : r));
    });
  }
  // A pre-commit list may still say pending. Keep that ID out of the actionable
  // list and only show the terminal row returned by an authorized history read.
  function finishStandard(error?: unknown, item?: Proposal) {
    const { version, standardId } = submission.current;
    if (!standardId) return false;
    submission.current = { version };
    if (version === epoch.current) return false;
    if (item && error instanceof Refusal && error.denied) refused(error, item);
    else reauthorize();
    return true;
  }
  const save = useSave({
    save: async ({ item, requestId, accept, expand }: Decision) => {
      const input = { requestId, diffDigest: item.diffDigest };
      const result = accept
        ? await confirm(space, item.id, {
            ...input,
            confirm: true,
            ...(expand ? { confirmScopeExpansion: true } : {}),
          })
        : await reject(space, item.id, input);
      if (result.proposalId !== item.id || ("kind" in result && result.kind !== item.kind))
        throw Error("回执不匹配");
      return result;
    },
    onSaved: (result, input) => {
      if (activeTeam.current !== teamId || teamId === undefined) return;
      if (finishStandard()) return;
      warn("");
      keep({ item: input.item, requestId: input.requestId, result });
      refreshBoth();
      if ("applied" in result) {
        for (const queryKey of [
          ["ai-organizations", user],
          ["torchling", "position-settings", user],
          ["torchling", "insights", user],
        ])
          void client.invalidateQueries({ queryKey });
        if (result.kind === "member_bot" && refresh)
          void refresh().catch(() => warn("成员已提交，请重新读取成员列表。"));
      }
    },
    onFailed: (error, input) => {
      if (activeTeam.current !== teamId || teamId === undefined) return;
      if (finishStandard(error, input.item)) return;
      if (error instanceof Refusal && [400, 401, 403, 409, 410].includes(error.status))
        refused(error, input.item);
      else {
        keep({ item: input.item, requestId: input.requestId });
        refreshBoth();
      }
    },
  });
  const sending = save.pending ? save.input?.item : undefined;
  const historyPages = historyQuery.isFetchedAfterMount ? historyQuery.data?.pages : undefined;
  const past = unique(historyPages?.flatMap((page) => page.items) ?? [], (item) => item.id).filter(
    (row) => canShow(row) && row.id !== sending?.id,
  );
  const historyTotal = historyPages?.[0]?.total ?? 0;
  const seen = new Set([...receipts.map((r) => r.item.id), ...past.map((row) => row.id)]);
  const pages = first && !disabled && !pending.isRefetchError ? pending.data?.pages : [];
  const rows = pages?.flatMap((page) => page.items) ?? [];
  // A commit may notify the stream before its HTTP response arrives.
  if (sending && !disabled && !hidden && sending.kind !== "enterprise_standard") rows.push(sending);
  const items = unique(rows, (item) => item.id).filter(
    (item) =>
      canShow(item) &&
      item.state === "pending" &&
      !held.includes(item.id) &&
      !seen.has(item.id) &&
      !blocked.includes(item.id + item.diffDigest),
  );
  const awaitingHistory =
    !checking &&
    !sending &&
    rows.some((item) => held.includes(item.id) && canShow(item) && !seen.has(item.id));
  const controls: Controls = {
    deadline,
    reconcile,
    reset: save.reset,
    target: { user, space, teamId, leader, threadId, scopeKind: props.scopeKind },
    refresh,
    busy: save.pending,
    formError:
      save.error instanceof Refusal && save.error.status === 400 ? save.error.message : undefined,
    decide: (input) => {
      warn("");
      submission.current = {
        version: epoch.current,
        standardId: input.item.kind === "enterprise_standard" ? input.item.id : undefined,
      };
      save.run(input);
    },
    refused,
  };
  const events = unique(
    audits.filter(
      (a) =>
        !personal ||
        a.change !== "evo_enterprise_standard" ||
        past.some((r) => r.eventId === a.eventId),
    ),
    (card) => card.eventId,
  );
  const byEvent = new Map(events.map((card) => [card.eventId, card]));
  const byProposal = new Map(past.map((row) => [row.id, row]));
  const pendingRecords = receipts.filter(
    (r) => !r.result && !r.terminal && !byProposal.has(r.item.id),
  );
  // An audit without a proposal ID cannot establish which request won. Resolve by read-only record.
  const unpaired = events.filter(
    (a) =>
      !past.some((p) => p.eventId === a.eventId) &&
      !receipts.some((r) => (r.result?.eventId ?? r.terminal?.eventId) === a.eventId),
  );
  const probes = useQueries({
    queries: pendingRecords.map((r) => ({
      ...detailOptions(controls.target, r.item, true),
      enabled: !hidden && teamId !== undefined && unpaired.length > 0 && !historyQuery.isFetching,
    })),
  });
  const linked = receipts.map((receipt) => {
    const detail = probes[pendingRecords.indexOf(receipt)]?.data?.detail;
    const terminal =
      byProposal.get(receipt.item.id) ??
      receipt.terminal ??
      (detail && "decision" in detail ? detail : undefined);
    const eventId = receipt.result?.eventId ?? terminal?.eventId;
    return { receipt, terminal, audit: eventId ? byEvent.get(eventId) : undefined };
  });
  const revoked = probes.some(
    (probe) =>
      probe.error instanceof Refusal &&
      probe.error.denied &&
      probe.error.code !== "FEATURE_DISABLED" &&
      !(personal && probe.error.scopedDenial),
  );
  useEffect(() => {
    if (revoked) {
      clear();
      return;
    }
    if (personal)
      for (const [i, probe] of probes.entries()) {
        const row = pendingRecords[i];
        if (row && probe.error instanceof Refusal && probe.error.scopedDenial)
          refused(probe.error, row.item);
      }
    for (const { receipt, terminal } of linked)
      if (!receipt.result && !receipt.terminal && terminal) reconcile(receipt, terminal);
  }, [linked, revoked, clear, reconcile, personal, probes, pendingRecords, refused]);
  if (hidden || revoked) return props.legacy ?? null;
  if (!personal && disabled && !teamId && (props.resolvingTeam || directory.isFetching))
    return null;
  if (!personal && disabled && !teamId)
    return (
      <SpaLink
        className="block py-2 text-body-sm font-medium text-foreground underline"
        to="/w/org/ai-orgs?group=public"
      >
        前往 AI 组织查看提案历史，选择所属组织后打开「纲领与成员管理」
      </SpaLink>
    );
  // Do not flash a second result while the event's identity is still being read.
  const matching =
    pendingRecords.length > 0 && (historyQuery.isFetching || probes.some((p) => p.isFetching));
  const standalone = events.filter(
    (event) =>
      !linked.some((r) => r.audit?.eventId === event.eventId) &&
      !(matching && unpaired.includes(event)),
  );
  const archived = past.filter(
    (row) =>
      !receipts.some((r) => r.item.id === row.id) && !(row.eventId && byEvent.has(row.eventId)),
  );
  const key = (row: Proposal) => JSON.stringify([teamId, row.id, row.diffDigest, row.canDecide]);
  const grid = "grid min-w-0 gap-3 @4xl:grid-cols-2 @min-[100rem]:grid-cols-4";
  const failed = pending.isError && !disabled;
  if (props.view === "composer")
    return (
      <ComposerProposal
        legacy={props.legacy}
        items={items}
        controls={controls}
        warning={warning}
        receipt={receipts[0]}
        more={!!pending.hasNextPage && !disabled && !pending.isRefetchError}
        fetching={pending.isFetching}
        failed={pending.isFetchNextPageError}
        next={pending.fetchNextPage}
      />
    );
  if (props.view === "history")
    return (
      <ProposalHistory
        controls={controls}
        items={past}
        total={historyTotal}
        events={events}
        loading={!historyPages && historyQuery.isFetching}
        more={!!historyQuery.hasNextPage}
        fetching={historyQuery.isFetching}
        next={historyQuery.fetchNextPage}
        emptyHint={props.emptyHint}
        error={
          historyQuery.isError && (
            <Retry
              label="暂时无法读取提案历史。"
              reload={() =>
                historyQuery.isFetchNextPageError
                  ? historyQuery.fetchNextPage()
                  : historyQuery.refetch()
              }
            />
          )
        }
      />
    );
  if (
    !items.length &&
    !events.length &&
    !linked.length &&
    !past.length &&
    !warning &&
    !awaitingHistory &&
    !failed &&
    !historyQuery.isError
  )
    return null;
  return (
    <section
      aria-label="进化提案"
      className="@container min-w-0 space-y-3 wrap-anywhere text-body-sm text-foreground [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-foreground [&_:focus-visible]:outline-offset-2"
    >
      {warning && <Notice tone="warning">{warning}</Notice>}
      {awaitingHistory && (
        <Retry label="提交结果待核对，请重新读取提案历史。" reload={reauthorize} />
      )}
      {items.length > 0 && (
        <>
          {(first?.totalPending ?? 0) > 1 && (
            <strong className="block">待确认 {first?.totalPending} 项</strong>
          )}
          <div className={grid}>
            {items.map((item) => (
              <EvolutionProposalCard key={key(item)} controls={controls} item={item} />
            ))}
          </div>
        </>
      )}
      {failed ? (
        <Retry
          label="暂时无法读取待确认提案。"
          reload={() =>
            pending.isFetchNextPageError ? pending.fetchNextPage() : pending.refetch()
          }
        />
      ) : (
        !disabled &&
        pending.hasNextPage && (
          <Button
            variant="outline"
            size="lg"
            disabled={pending.isFetching}
            onClick={() => void pending.fetchNextPage()}
          >
            更多待确认提案
          </Button>
        )
      )}
      {(linked.length > 0 || standalone.length > 0) && (
        <div className={grid} data-results="">
          {linked.map(({ receipt, terminal, audit }) => (
            <EvolutionProposalCard
              key={receipt.item.id}
              controls={controls}
              item={receipt.item}
              receipt={terminal ? { ...receipt, terminal } : receipt}
              audit={audit}
            />
          ))}
          {standalone.map((card) => {
            const row = past.find((p) => p.eventId === card.eventId);
            return row ? (
              <EvolutionProposalCard
                key={card.eventId}
                audit={card}
                controls={controls}
                item={row}
              />
            ) : (
              <AuditCard key={card.eventId} card={card} />
            );
          })}
        </div>
      )}
      {past.length > 0 && (
        <details>
          <summary className="cursor-pointer py-2.5 font-medium">
            提案历史<span className="ms-2">{historyTotal} 项</span>
          </summary>
          <div className={grid}>
            {archived.map((item) => (
              <EvolutionProposalCard key={key(item)} item={item} controls={controls} />
            ))}
            {past.length > archived.length && (
              <p className="col-span-full">已在上方显示的记录不再重复列出。</p>
            )}
          </div>
          {historyQuery.hasNextPage && (
            <Button
              className="mt-3"
              size="lg"
              variant="outline"
              disabled={historyQuery.isFetching}
              onClick={() => void historyQuery.fetchNextPage()}
            >
              更多历史
            </Button>
          )}
        </details>
      )}
      {historyQuery.isError && (
        <Retry
          label="暂时无法读取提案历史。"
          reload={() =>
            historyQuery.isFetchNextPageError
              ? historyQuery.fetchNextPage()
              : historyQuery.refetch()
          }
        />
      )}
    </section>
  );
}
