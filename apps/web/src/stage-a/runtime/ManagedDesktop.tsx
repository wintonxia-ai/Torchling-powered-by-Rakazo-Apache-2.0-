import { Button, SectionHeading } from "@rakazo/ui-web";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Monitor } from "lucide-react";
import { useEffect, useState } from "react";
import { Notice } from "../../components/Notice";
import { TorchlingModal } from "../../components/TorchlingModal";
import { embeddableScreenUrl, screenIframeSandbox } from "../../lib/computers/computer-screen";
import { rpcForSpace } from "../../lib/query/rpc";
import type { Bot } from "./harness-schemas";

type Target = Pick<Bot, "botId" | "spaceId">;
export function ManagedDesktops({ bots, uid }: { bots: readonly Bot[]; uid: string }) {
  return (
    <>
      {bots
        .filter((b) => b.spaceKind === "private")
        .map((b) => (
          <ManagedDesktop
            key={b.botId}
            uid={uid}
            botId={b.botId}
            spaceId={b.spaceId}
            name={b.name}
          />
        ))}
    </>
  );
}

export function ManagedDesktop({
  uid,
  botId,
  spaceId,
  name,
  chat = false,
}: Target & { uid: string; name?: string; chat?: boolean }) {
  const api = rpcForSpace(spaceId);
  const [open, show] = useState(false);
  const status = useQuery({
    queryKey: ["managed-desktop", uid, spaceId, botId],
    queryFn: ({ signal }) => api.computer.status({ botId }, { signal }),
    retry: false,
    gcTime: 0,
    refetchInterval: (q) => (q.state.data?.managedDesktop?.enabled ? 15000 : false),
  });
  const change = useMutation({
    mutationFn: async (op: "enable" | "disable" | "boot") => {
      if (op !== "boot") {
        const enable = op === "enable";
        await api.bots.setComputer({
          botId,
          mode: enable ? "dedicated" : "team",
          managedDesktop: enable,
        });
      } else await api.computer.boot({ botId });
    },
    onSettled: async () => {
      await status.refetch();
    },
  });
  const managed = status.data?.managedDesktop;
  if (!managed || status.isError || status.data?.botId !== botId) return null;
  const running = managed.enabled && status.data.state === "running";
  const view = running && (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label="查看实时桌面"
        title="查看实时桌面"
        className={chat ? "h-8 min-w-8 shrink-0 px-1.5 sm:h-9 sm:px-2.5" : undefined}
        onClick={() => show(true)}
      >
        <Monitor aria-hidden />
        <span className={chat ? "@max-lg/workbench:sr-only" : undefined}>查看实时桌面</span>
      </Button>
      {open && (
        <DesktopScreen key={botId} spaceId={spaceId} botId={botId} close={() => show(false)} />
      )}
    </>
  );
  if (chat) return view;
  return (
    <section
      aria-label="托管云电脑"
      className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"
    >
      <div className="min-w-0">
        <SectionHeading variant="heading">托管云电脑（企业隔离桌面）</SectionHeading>
        <p className="break-words text-body-sm text-muted-foreground">
          {name && name + " · "}
          {!managed.enabled
            ? "未开启"
            : running
              ? "运行中"
              : status.data.state === "booting"
                ? "启动中"
                : "已开启，未运行"}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {view}
        {managed.enabled && !running && (
          <Button
            size="sm"
            variant="outline"
            disabled={change.isPending || status.data.state === "booting"}
            onClick={() => change.mutate("boot")}
          >
            启动桌面
          </Button>
        )}
        <Button
          size="sm"
          variant={managed.enabled ? "ghost" : "default"}
          disabled={change.isPending}
          onClick={() => change.mutate(managed.enabled ? "disable" : "enable")}
        >
          {managed.enabled ? "关闭托管云电脑" : "开启托管云电脑"}
        </Button>
      </div>
      {change.isError && <Notice tone="error">操作未完成，请检查电脑是否正在使用后重试。</Notice>}
    </section>
  );
}

export function DesktopScreen({
  spaceId,
  botId,
  close,
  preview = true,
  loadScreenUrl,
}: Target & {
  close: () => void;
  preview?: boolean;
  loadScreenUrl?: (
    input: { botId: string; viewOnly?: boolean; preview?: boolean },
    options?: { signal?: AbortSignal },
  ) => Promise<{ url: string | null }>;
}) {
  const [frame, setFrame] = useState<string | null>();
  // One view-only ticket per open. No navigation, query cache, storage or diagnostics.
  useEffect(() => {
    const request = new AbortController();
    const signal = request.signal;
    const readScreen =
      loadScreenUrl ??
      ((input, options) => rpcForSpace(spaceId).computer.screenUrl(input, options));
    void readScreen({ botId, viewOnly: true, preview }, { signal })
      .then(({ url }) => {
        if (signal.aborted) return;
        const src = embeddableScreenUrl(url);
        const parsed = src ? new URL(src, window.location.origin) : null;
        setFrame(
          parsed &&
            parsed.origin === window.location.origin &&
            parsed.pathname.startsWith("/novnc/session/view/")
            ? parsed.href
            : null,
        );
      })
      .catch(() => {
        if (!signal.aborted) setFrame(null);
      });
    return () => request.abort();
  }, [spaceId, botId, preview, loadScreenUrl]);
  return (
    <TorchlingModal title="托管云电脑 · 实时桌面" onClose={close}>
      {frame ? (
        <iframe
          title="只读实时桌面"
          className="aspect-video w-full rounded-lg border"
          referrerPolicy="no-referrer"
          sandbox={screenIframeSandbox(frame)}
          src={frame}
        />
      ) : (
        <p role="status">{frame === null ? "暂时无法连接桌面，请关闭后重试。" : "正在连接桌面…"}</p>
      )}
    </TorchlingModal>
  );
}
