import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { rpc } from "../../lib/query/rpc";
import { useQueryUserId } from "../../lib/query/query";
import { BotDebugPanel } from "./BotDebugPanel";

// No chat shell here. Each shell keeps several live subscriptions, which compete
// for the browser's limited per-origin HTTP/1.1 connections across windows.
export function DebugWindow() {
  const user = useQueryUserId();
  const scope = useQuery({
    queryKey: ["torchling", "standalone-debug", user],
    retry: false,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
      const [response, membership] = await Promise.all([
        fetch("/api/v1/torchling/workspaces?view=navigation", {cache:"no-store",signal:bounded}),
        rpc.organizations.list(undefined, { signal:bounded }),
      ]);
      if (!response.ok) throw Error("无法读取私人空间");
      const nav: {spaces:{id:string;kind:string}[]} = await response.json();
      const home = nav.spaces.find(space => space.kind === "private")?.id;
      const org = home && membership.organizations.find(item => item.spaceIds.includes(home))?.id;
      if (!home || !org) throw Error("当前账号没有可调试的私人空间");
      return {org,home};
    },
  });
  return <main className="fixed inset-0 overflow-y-auto bg-background p-5 text-foreground">
    <div className="mx-auto max-w-5xl">
      {scope.data ? <BotDebugPanel key={scope.data.home} {...scope.data} /> :
        <div className="space-y-3">
          <h2 className="text-heading3 font-semibold">Bot 上下文调试</h2>
          <p role="status">{scope.isFetching ? "正在读取私人空间…" : "暂时无法读取私人空间，请检查网络连接或关闭多余的炬灵窗口后重试。"}</p>
          {!scope.isFetching && <Button onClick={()=>void scope.refetch()}>重试</Button>}
        </div>}
    </div>
  </main>;
}
