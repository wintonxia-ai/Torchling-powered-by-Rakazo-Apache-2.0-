import { Button, SectionHeading } from "@rakazo/ui-web";
import { Bot, Building2, CircleUserRound, FolderKanban, Network, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { useEventListener } from "../../lib/use-event-listener";
import { client, failure } from "../../shell-v3/file-spaces/client";

type Person = {
  id: string;
  name: string;
  department: string;
  title: string;
  permission: string;
  identity: string;
};
type Agent = {
  id: string;
  name: string;
  status: string;
  category: string;
  duties: string;
  eligible: boolean;
};
const types = {
  shared: [1, Building2],
  project: [2, FolderKanban],
  private: [3, CircleUserRound],
  "ai-organization": [4, Network],
} as const;
export type OverviewSpace = {
  id: string;
  name: string;
  kind: keyof typeof types;
  humans: Person[];
  bots: Agent[];
};
type Directory = { uid: string; spaces: OverviewSpace[] };

export function workspaceTitle(s: Pick<OverviewSpace, "name" | "kind">) {
  const base = s.kind === "ai-organization" ? s.name.replace(/^我的\s*/u, "") || s.name : s.name;
  return base + (s.kind === "private" ? "的私人空间" : "的工作空间");
}

export function useWorkspaceRoster(uid: string | undefined, scope: string) {
  const [state, set] = useState<{ data?: Directory; error?: string }>({});
  const [revision, bump] = useState(0);
  const enabled = scope === "workspaces" || scope === "bot";
  useEffect(() => {
    if (!enabled || !uid) return;
    const cancel = new AbortController();
    set({});
    void client(cancel.signal)<Directory>("overview")
      .then((data) => {
        if (
          data.uid !== uid ||
          !Array.isArray(data.spaces) ||
          !data.spaces.length ||
          data.spaces.some(
            (s) =>
              !Array.isArray(s.humans) || !Array.isArray(s.bots) || !Object.hasOwn(types, s.kind),
          )
        )
          throw Error("空间成员清单不完整");
        if (!cancel.signal.aborted) set({ data });
      })
      .catch((e) => {
        if (!cancel.signal.aborted) set({ error: failure(e) });
      });
    return () => cancel.abort();
  }, [uid, scope, enabled, revision]);
  const retry = () => {
    set({});
    bump((i) => i + 1);
  };
  useEventListener(enabled && uid ? document : null, "visibilitychange", () => {
    if (document.visibilityState === "visible") retry();
  });
  return {
    spaces: state.data?.uid === uid ? state.data?.spaces : undefined,
    error: state.error,
    retry,
  };
}

function MemberChip({ member }: { member: Person | Agent }) {
  const id = useId();
  const [place, show] = useState<{ top: number; left: number }>();
  const bot = "duties" in member;
  const anchor = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    show({
      left: Math.max(10, Math.min(innerWidth - 330, rect.left)),
      top: Math.max(8, rect.bottom + 248 < innerHeight ? rect.bottom + 6 : rect.top - 236),
    });
  };
  useEventListener(place ? window : null, "scroll", () => show(undefined), true);
  useEventListener(place ? window : null, "resize", () => show(undefined));
  const kind = bot ? "Bot" : "同事";
  const avatar = (large: boolean) => (
    <span
      aria-hidden="true"
      className={
        (large ? "size-10 " : "size-7 ") +
        "grid shrink-0 place-items-center bg-accent font-medium text-foreground " +
        (bot ? "rounded-lg" : "rounded-full")
      }
    >
      {bot ? <Bot className={large ? "size-6" : "size-4"} /> : Array.from(member.name)[0]}
    </span>
  );
  return (
    <>
      <button
        type="button"
        data-member={member.id}
        data-kind={bot ? "bot" : "human"}
        aria-label={`${member.name}（${kind}）`}
        aria-describedby={place ? id : undefined}
        onMouseEnter={(e) => anchor(e.currentTarget)}
        onMouseLeave={() => show(undefined)}
        onFocus={(e) => anchor(e.currentTarget)}
        onBlur={() => show(undefined)}
        onKeyDown={(e) => {
          if (e.key === "Escape") show(undefined);
        }}
        className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/50 px-2.5 py-2 text-body-sm transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {avatar(false)}
        <span className="truncate font-medium">{member.name}</span>
        <span className="ms-auto shrink-0 text-label text-muted-foreground">{kind}</span>
      </button>
      {place &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            className="pointer-events-none fixed z-[100] max-h-56 w-80 max-w-[calc(100vw-20px)] overflow-auto rounded-xl border bg-popover p-4 text-foreground shadow-xl"
            style={place}
          >
            <div className="flex items-center gap-3">
              {avatar(true)}
              <div className="min-w-0">
                <div className="break-words font-semibold">{member.name}</div>
                <p className="text-body-sm">
                  {bot
                    ? member.category.endsWith("Bot")
                      ? member.category
                      : `${member.category} Bot`
                    : member.identity}
                </p>
              </div>
            </div>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t border-current/10 pt-3 text-body-sm">
              {bot ? (
                <>
                  <dt>职责简介</dt>
                  <dd className="break-words">{member.duties}</dd>
                  <dt>当前状态</dt>
                  <dd>{member.status}</dd>
                </>
              ) : (
                <>
                  <dt>部门</dt>
                  <dd>{member.department}</dd>
                  <dt>职位</dt>
                  <dd>{member.title}</dd>
                  <dt>空间权限</dt>
                  <dd className="break-words">{member.permission}</dd>
                </>
              )}
            </dl>
          </div>,
          document.body,
        )}
    </>
  );
}
export function WorkspaceOverview({
  spaces,
  actions,
  retry,
}: {
  spaces: OverviewSpace[];
  actions: (id: string) => ReactNode;
  retry: () => void;
}) {
  return (
    <section>
      <div className="flex items-center justify-between">
        <SectionHeading as="h2" variant="heading">
          我的空间
        </SectionHeading>
        <Button size="sm" variant="ghost" aria-label="刷新空间与成员" onClick={retry}>
          <RefreshCw />
        </Button>
      </div>
      {[...spaces]
        .sort((a, b) => types[a.kind][0] - types[b.kind][0])
        .map((s) => {
          const Icon = types[s.kind][1];
          return (
            <article
              key={s.id}
              data-workspace={s.id}
              className="space-y-3 border-b py-5 last:border-0"
            >
              <SectionHeading className="flex items-center gap-2">
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                {workspaceTitle(s)}
              </SectionHeading>
              <div className="flex items-center gap-3 text-label text-muted-foreground">
                <span>全部成员</span>
                <span>{s.humans.length} 位同事</span>
                <span>{s.bots.length} 台 Bot</span>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-2">
                {s.humans.map((p) => (
                  <MemberChip member={p} key={"user/" + p.id} />
                ))}
                {s.bots.map((b) => (
                  <MemberChip member={b} key={"bot/" + b.id} />
                ))}
              </div>
              {actions(s.id)}
            </article>
          );
        })}
    </section>
  );
}
