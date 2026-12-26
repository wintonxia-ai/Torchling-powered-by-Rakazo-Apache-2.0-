import { t } from "@lingui/core/macro";
import { OptionSelect } from "@rakazo/ui-web";
import { useQueries, useQuery } from "@tanstack/react-query";
import type { ReactNode, Ref } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ReadOnlyCatalog } from "../components/capability-center/catalog-access";
import { useTorchlingConfirm } from "../components/TorchlingModal";
import { spaceQueries, useSpaceQueries } from "../lib/query/query";
import { authorizedList } from "./navigation-cache";
import { revealActive } from "./reveal-active";
import { isAccountCapability } from "./space-selection";
import { useWorkspace, workingSpaces } from "./workspace-context";

export function Embedded({
  surface,
  children,
  scroll,
  lockScroll = false,
}: {
  surface: "embedded";
  children: ReactNode;
  scroll?: Ref<HTMLDivElement>;
  lockScroll?: boolean;
}) {
  const { data } = useWorkspace();
  return (
    <ReadOnlyCatalog.Provider value={data.admin !== true}>
      <div
        ref={scroll}
        data-surface={surface}
        className={`torch-embedded flex min-h-0 min-w-0 flex-1 flex-col ${lockScroll ? "overflow-hidden" : "overflow-auto"}`}
      >
        {children}
      </div>
    </ReadOnlyCatalog.Provider>
  );
}

export function ModuleTabs({
  label,
  root,
  items,
  active,
  children,
  search = "",
  dense = false,
}: {
  label: string;
  root: string;
  items: readonly (readonly [string, string])[];
  active: string;
  children?: ReactNode;
  search?: string;
  dense?: boolean;
}) {
  const location = useLocation();
  const compact = root === "/w/org" || root === "/w/capability";
  const tasksBar = root === "/w/tasks";
  // The legacy workflow editor keeps its return link. The apps catalog has no extra tab.
  const appsCatalog =
    root === "/w/capability" && active === "apps" && !location.pathname.endsWith("/workflows");
  return (
    <nav
      aria-label={label}
      className={`torch-module-tabs flex ${dense ? "h-11" : "h-[52px]"} w-full min-w-0 scroll-smooth whitespace-nowrap shrink-0 items-stretch gap-1 overflow-x-auto border-b px-5 ${
        compact
          ? "max-md:h-auto max-md:flex-wrap max-md:[&>a]:min-h-10 max-md:[&>div]:w-full max-md:[&>div]:justify-end max-md:[&>div]:ps-0 max-md:[&>div]:pb-2 max-md:[&>div:empty]:hidden"
          : tasksBar
            ? "max-md:h-11 max-md:flex-nowrap max-md:overflow-x-auto max-md:px-3 max-md:[&>a]:px-2.5"
            : ""
      }`}
    >
      {items.map(([id, text]) => (
        <Link
          key={id}
          to={
            id === "workflows" && active === "workflows"
              ? { search: location.search }
              : id
                ? `${root}/${id}${search}`
                : root + search
          }
          ref={active === id ? revealActive : undefined}
          aria-current={active === id ? "page" : undefined}
          className={`flex shrink-0 items-center px-3 text-body-sm text-muted-foreground motion-safe:transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=page]:font-medium aria-[current=page]:text-foreground ${compact ? "max-md:px-1.5" : ""}`}
        >
          {tasksBar && id === "list" ? (
            <>
              <span className="md:hidden">{t`待办列表`}</span>
              <span className="hidden md:inline">{text}</span>
            </>
          ) : (
            text
          )}
        </Link>
      ))}
      {!appsCatalog && children && (
        <div className="ms-auto flex shrink-0 items-center gap-2 ps-3">{children}</div>
      )}
    </nav>
  );
}
export function SpaceSwitcher({
  to,
  workflows = false,
}: {
  to: (id: string) => string;
  workflows?: boolean;
}) {
  const { confirmAction, confirmationModal } = useTorchlingConfirm();
  const { activeSpaceId, data, route, messageSpaces } = useWorkspace();
  const navigate = useNavigate();
  if (isAccountCapability(route)) return null;
  return (
    <>
      {confirmationModal}
      <OptionSelect
        className="ms-auto min-w-0 flex-1 max-w-48"
        aria-label="所在空间"
        value={activeSpaceId}
        options={(messageSpaces ?? workingSpaces(data)).map((s) => ({
          label: s.name,
          value: s.id,
        }))}
        onValueChange={(id) => {
          if (id === activeSpaceId) return;
          confirmAction(
            t`放弃未保存的工作流修改？`,
            () => navigate(to(id)),
            workflows &&
              Boolean(
                document.querySelector('[data-testid="workflow-manager"][data-unsaved="true"]'),
              ),
          );
        }}
      />
    </>
  );
}

export function useWorkspaceBots(enabled: boolean) {
  const { activeSpaceId, data, route } = useWorkspace();
  const account = route === "capability" || route === "capability/skills";
  const groups = useQueries({
    queries:
      account && enabled
        ? workingSpaces(data)
            .filter((s) => s.kind === "private" || s.kind === "ai-organization")
            .map((s) => ({
              ...spaceQueries(data.uid, s.id).bots.list.queryOptions(),
              ...authorizedList,
            }))
        : [],
  });
  const bots = useQuery({
    ...useSpaceQueries().bots.list.queryOptions(),
    enabled: enabled && !account,
    ...authorizedList,
  });
  if (account) return groups.flatMap((g) => g.data ?? []);
  return (bots.data ?? []).filter(
    (b) =>
      b.spaceId === activeSpaceId &&
      (data.bots.some((item) => item.id === b.id) ||
        data.spaces.some((s) => s.id === activeSpaceId && s.kind !== "private")),
  );
}
