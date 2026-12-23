import { useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { Moon, Sun } from "lucide-react";
import { Suspense, useEffect, useLayoutEffect } from "react";
import { Link, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ErrorBoundary, SectionLoadFailed } from "../components/ErrorBoundary";
import { PageLoading } from "../components/PageLoading";
import { importChunk } from "../lib/platform/preload-recovery";
import { setUiAppearance } from "../lib/preferences/ui-appearance";
import { AccountMenu } from "../pages/torchling/account/AccountMenu";
import { TitleBar } from "../stage-a/runtime/TitleBar";
import { Forbidden } from "./Forbidden";
import { navigation } from "./registry";
import { settingsPage } from "./settings-registry";
import { ActiveSpace, useWorkspace, WorkspaceContextProvider } from "./workspace-context";

export function WorkspaceTheme() {
  useLayoutEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const restore = [html, body].map((node) => {
      const previous = node.dataset.torchlingWorkspace;
      node.dataset.torchlingWorkspace = "v3";
      return () => {
        if (previous === undefined) delete node.dataset.torchlingWorkspace;
        else node.dataset.torchlingWorkspace = previous;
      };
    });
    // The generated selectors follow data-theme on both roots, including body portals.
    // Mirror only inline deployment overrides. Copying computed values freezes the palette.
    for (const name of Array.from(body.style)) {
      if (!name.startsWith("--") || !getComputedStyle(html).getPropertyValue(name)) continue;
      const value = html.style.getPropertyValue(name);
      const priority = html.style.getPropertyPriority(name);
      html.style.setProperty(
        name,
        body.style.getPropertyValue(name),
        body.style.getPropertyPriority(name),
      );
      restore.push(() => html.style.setProperty(name, value, priority));
    }
    return () => {
      for (const reset of restore) reset();
    };
  }, []);
  return (
    <style>{`
    [data-torchling-modal]:has(.harness-controls) > header button {
      min-height: 36px;
      min-width: 36px;
    }
    [data-torchling-modal]:has(.harness-controls) > header button:focus-visible,
    .harness-controls :focus-visible, [aria-label="组织权限"] :focus-visible {
      outline: 2px solid var(--foreground);
      outline-offset: 2px;
    }
    body:has([data-torchling-modal] .harness-controls) [data-harness-scroll] {
      overflow-y: hidden;
    }
  `}</style>
  );
}

export function TorchlingAppShell({ uid }: { uid: string }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <WorkspaceTheme />
      <TitleBar
        onPair={() => {
          if (pathname === "/w/capability/harness")
            window.dispatchEvent(new CustomEvent("torchling-harness-open-pair"));
          else void navigate("/w/capability/harness", { state: { openLocalPair: true } });
        }}
      />
      <div className="torch-viewport relative flex h-dvh max-h-dvh min-h-0 w-full overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-foreground">
        <div className="torch-app-frame relative flex min-h-0 min-w-0 flex-1 overflow-hidden md:m-3.5 md:rounded-[18px]">
          <WorkspaceContextProvider uid={uid}>
            <Frame />
          </WorkspaceContextProvider>
        </div>
      </div>
    </>
  );
}
function Frame() {
  const { t } = useLingui();
  const { data, route, activeSpaceId, lastMessages, debugView, denied } = useWorkspace();
  const [params, set] = useSearchParams();
  const linked = settingsPage(params.get("settings"));
  const section = route.split("/")[0];
  // Load board code alongside identity verification, without reading protected data.
  useEffect(() => {
    if (!denied && activeSpaceId && route === "space/board") {
      void importChunk(() => import("../pages/torchling/SpaceModules")).catch(() => {
        // The route boundary handles a failed import when the verified page opens.
      });
    }
  }, [denied, activeSpaceId, route]);
  return (
    <>
      <nav
        aria-label="主导航"
        className="torch-rail flex w-[68px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-e border-sidebar-border bg-sidebar px-1.5 py-3"
      >
        <Link
          aria-label="炬灵消息"
          to={lastMessages}
          className="shrink-0 rounded-lg focus-visible:ring-2 focus-visible:ring-ring"
        >
          <img
            src="/yansheng/torchling/torchling-logo.png"
            className="size-10 object-contain"
            alt="炬灵"
          />
        </Link>
        <div
          aria-hidden="true"
          className="mb-2 text-caption font-semibold tracking-widest text-primary"
        >
          炬灵
        </div>
        {navigation
          .filter(([id]) => id !== "manage" || data.admin === true || debugView)
          .map(([id, label, Icon]) => (
            <Link
              key={id}
              aria-current={section === id ? "page" : undefined}
              to={
                id === "manage" && !data.admin
                  ? "/w/manage/debug"
                  : id === "messages"
                    ? lastMessages
                    : `/w/${id}`
              }
              className="torch-rail-link relative flex w-full shrink-0 flex-col items-center gap-1 rounded-lg py-2 text-label text-muted-foreground motion-safe:transition hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-tone-gold/12 aria-[current=page]:font-medium aria-[current=page]:text-primary aria-[current=page]:shadow-xs aria-[current=page]:ring-1 aria-[current=page]:ring-inset aria-[current=page]:ring-primary/40"
            >
              <Icon className="size-5" strokeWidth={1.75} />
              {label}
            </Link>
          ))}
        <div className="mt-auto flex w-full shrink-0 flex-col items-center gap-1 border-t border-sidebar-border pt-2">
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground"
            aria-label={t`切换明暗主题`}
            title={t`切换明暗主题`}
            onClick={() =>
              setUiAppearance(document.documentElement.dataset.theme === "light" ? "dark" : "light")
            }
          >
            <Sun aria-hidden="true" className="hidden dark:block" />
            <Moon aria-hidden="true" className="dark:hidden" />
          </Button>
          <AccountMenu
            linked={denied || section === "settings" ? null : linked}
            onDismiss={() => {
              const next = new URLSearchParams(params);
              next.delete("settings");
              next.delete("space");
              set(next, { replace: true });
            }}
            uid={data.uid}
            name={data.people.find((p) => p.id === data.uid)?.name ?? ""}
          />
        </div>
      </nav>
      <div className="torch-main-canvas relative flex min-h-0 min-w-0 flex-1 overflow-hidden [contain:layout]">
        {denied ? (
          <Forbidden />
        ) : (
          <ActiveSpace
            key={JSON.stringify([data.uid, section === "workbench" ? "workbench" : activeSpaceId])}
          >
            <ErrorBoundary key={route} fallback={<SectionLoadFailed />}>
              <Suspense
                fallback={
                  <PageLoading screen={section === "workbench" ? "workbench" : undefined} />
                }
              >
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </ActiveSpace>
        )}
      </div>
    </>
  );
}
