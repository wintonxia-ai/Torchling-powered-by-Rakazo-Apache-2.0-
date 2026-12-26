import { Button, buttonVariants, SectionHeading } from "@rakazo/ui-web";
import { Bot, Building2, CircleUserRound, FolderKanban, Network, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useQueryUserId } from "../../lib/query/query";
import { useEventListener } from "../../lib/use-event-listener";
import type { Directory as DiskDirectory } from "../../shell-v3/file-spaces/client";
import { client, failure, spaceLink } from "../../shell-v3/file-spaces/client";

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
  const suffix = s.kind === "private" ? "私人空间" : "工作空间";
  return base.endsWith(suffix) ? base : `${base}的${suffix}`;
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
type DiskState = { catalog?: DiskDirectory; error?: string; refresh?: () => void };
export const WorkspaceDisks = createContext<DiskState | null>(null);

function useDisks(): DiskState {
  const parent = useContext(WorkspaceDisks);
  const uid = useQueryUserId();
  const [state, set] = useState<DiskState>();
  useEffect(() => {
    if (parent || !uid) return;
    const controller = new AbortController();
    set(undefined);
    void client(controller.signal)<DiskDirectory>("catalog")
      .then((catalog) => {
        if (catalog.uid !== uid || !Array.isArray(catalog.spaces))
          throw Error("账号已变化，请刷新");
        if (!controller.signal.aborted) set({ catalog });
      })
      .catch((error) => {
        if (!controller.signal.aborted) set({ error: failure(error) });
      });
    return () => controller.abort();
  }, [parent, uid]);
  return (
    parent ?? {
      catalog: state?.catalog?.uid === uid ? state?.catalog : undefined,
      error: state?.error,
    }
  );
}

function DiskLinks({ space, catalog }: { space: OverviewSpace; catalog?: DiskDirectory }) {
  const [open, toggle] = useState(false);
  const id = useId();
  const Icon = types[space.kind][1];
  const title = workspaceTitle(space);
  const kind = space.kind === "ai-organization" ? "ai-org" : space.kind;
  const disks =
    catalog?.spaces.filter((disk) =>
      kind === "shared" ? disk.kind === "company" : disk.kind === kind && disk.native === space.id,
    ) ?? [];
  const single = disks.length === 1 ? disks[0] : undefined;
  function action(label: string, className: string) {
    if (single)
      return (
        <Link className={className} to={spaceLink(single)}>
          {label}
        </Link>
      );
    if (disks.length > 1)
      return (
        <button
          type="button"
          className={className}
          aria-controls={id}
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          {label}
        </button>
      );
    return label;
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading className="flex min-w-0 items-center gap-2 wrap-anywhere">
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          {action(
            title,
            "min-w-0 cursor-pointer rounded text-start hover:underline focus-visible:outline-2 focus-visible:outline-ring",
          )}
        </SectionHeading>
        {disks.length > 0 && action("打开微盘", buttonVariants({ variant: "outline", size: "sm" }))}
      </div>
      {disks.length > 1 && (
        <div id={id} hidden={!open} className="space-y-1 text-body-sm">
          <p className="text-muted-foreground">请选择微盘</p>
          {disks.map((d) => (
            <Link
              key={d.id}
              to={spaceLink(d)}
              className="block rounded-lg px-3 py-2 wrap-anywhere hover:bg-muted"
            >
              {d.name}
            </Link>
          ))}
        </div>
      )}
      {catalog && !disks.length && (
        <p className="text-body-sm text-muted-foreground">
          {kind === "shared" && catalog.createCompany ? (
            <Link className="underline" to="/w/space/company">
              前往企业公共空间创建微盘
            </Link>
          ) : (
            "暂无可访问的微盘，请联系管理员开通。"
          )}
        </p>
      )}
    </>
  );
}

const INACTIVE_BOT_STATUSES = new Set(["已卸任", "已撤销", "已暂停"]);

export function activeWorkspaceBots(
  space: OverviewSpace,
  serviceStates?: ReadonlyMap<string, string>,
) {
  if (space.kind !== "shared") return space.bots;
  return space.bots.filter((bot) => {
    const state = serviceStates?.get(bot.id);
    if (state !== undefined && state !== "active") return false;
    if (INACTIVE_BOT_STATUSES.has(bot.status)) return false;
    return state === "active" || bot.status === "在岗";
  });
}

export function WorkspaceOverview({
  spaces,
  actions,
  retry,
  serviceStates,
}: {
  spaces: OverviewSpace[];
  actions: (id: string) => ReactNode;
  retry: () => void;
  serviceStates?: ReadonlyMap<string, string>;
}) {
  const disks = useDisks();
  return (
    <section>
      <div className="flex items-center justify-between">
        <SectionHeading as="h2" variant="heading">
          我的空间
        </SectionHeading>
        <Button
          size="sm"
          variant="ghost"
          aria-label="刷新空间与成员"
          onClick={() => {
            disks.refresh?.();
            retry();
          }}
        >
          <RefreshCw />
        </Button>
      </div>
      {!disks.catalog && (
        <p role="status" className="text-body-sm text-muted-foreground">
          {disks.error ? "微盘目录读取失败，请刷新。" : "正在读取微盘目录…"}
        </p>
      )}
      {[...spaces]
        .sort((a, b) => types[a.kind][0] - types[b.kind][0])
        .map((s) => {
          const bots = activeWorkspaceBots(s, serviceStates);
          return (
            <article
              key={s.id}
              data-workspace={s.id}
              className="space-y-3 border-b py-5 last:border-0"
            >
              <DiskLinks space={s} catalog={disks.catalog} />
              <div className="flex items-center gap-3 text-label text-muted-foreground">
                <span>全部成员</span>
                <span>{s.humans.length} 位同事</span>
                <span>{bots.length} 台 Bot</span>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-2">
                {s.humans.map((p) => (
                  <MemberChip member={p} key={"user/" + p.id} />
                ))}
                {bots.map((b) => (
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
