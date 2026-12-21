import { Button, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Notice } from "../../components/Notice";
import { SettingsCard } from "../../components/settings/SettingsRows";
import { useQueryUserId } from "../../lib/query/query";
import { rpc } from "../../lib/query/rpc";
import { homeOrganization } from "../../shell-v3/home-organization";
import { ManagementDebug } from "../../stage-a/schedule/DebugAction";
import { debugSignal, useDebugAccess } from "../../stage-a/schedule/debug-session";
import { BotDebugPanel } from "./BotDebugPanel";

// No chat shell here. Each shell keeps several live subscriptions, which compete
// for the browser's limited per-origin HTTP/1.1 connections across windows.
export function DebugWindow({
  surface,
  access,
}: {
  surface?: "dialog" | "embedded";
  access?: "admin" | "approved";
} = {}) {
  const generation = useDebugAccess();
  if (generation === null) return null;
  if (access === "approved")
    return (
      <SettingsCard>
        <ManagementDebug />
      </SettingsCard>
    );
  return (
    <>
      {access === "admin" && (
        <SettingsCard>
          <ManagementDebug />
        </SettingsCard>
      )}
      <LegacyWindow key={generation} surface={surface} managed={access === "admin"} />
    </>
  );
}
function LegacyWindow({
  surface,
  managed,
}: {
  managed?: boolean;
  surface?: "dialog" | "embedded";
} = {}) {
  const user = useQueryUserId();
  const scope = useQuery({
    queryKey: ["torchling", "standalone-debug", user],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const bounded = AbortSignal.any([signal, debugSignal(), AbortSignal.timeout(15000)]);
      const [response, membership] = await Promise.all([
        fetch("/api/v1/torchling/workspaces?view=navigation", {
          cache: "no-store",
          signal: bounded,
        }),
        rpc.organizations.list(undefined, { signal: bounded }),
      ]);
      if (!response.ok) throw Error("无法读取私人空间");
      const nav: { spaces: { id: string; kind: string }[] } = await response.json();
      const home = nav.spaces.find((space) => space.kind === "private")?.id;
      if (!home) return { issue: "当前账号没有可调试的私人空间。" };
      const org = homeOrganization(membership, home);
      if (!org) return { issue: "无法核实私人空间所属的组织，暂时无法调试。" };
      return { org: org.id, name: org.name, home };
    },
  });
  return (
    <main
      className={
        surface === "embedded"
          ? "min-h-0"
          : "fixed inset-0 overflow-y-auto bg-background p-5 text-foreground"
      }
    >
      <SettingsCard className="mx-auto max-w-6xl">
        {!scope.isError && !scope.isFetching && scope.data?.home ? (
          <>
            {scope.data.name && (
              <p className="mb-4 text-body-sm text-tone-jade">当前组织　{scope.data.name}</p>
            )}
            <BotDebugPanel
              managed={managed}
              key={scope.data.home}
              home={scope.data.home}
              org={scope.data.org}
            />
          </>
        ) : (
          <div className="space-y-3">
            <SectionHeading>Bot 上下文调试</SectionHeading>
            {scope.isFetching ? (
              <p role="status">正在读取私人空间…</p>
            ) : (
              <Notice tone="error">
                {scope.isError ? "暂时无法读取私人空间，请重试。" : scope.data?.issue}
              </Notice>
            )}
            {!scope.isFetching && (
              <p className="text-body-sm text-muted-foreground">
                请检查当前账号的私人空间与组织归属，确认后重新读取。
              </p>
            )}
            {!scope.isFetching && <Button onClick={() => void scope.refetch()}>重试</Button>}
          </div>
        )}
      </SettingsCard>
    </main>
  );
}
