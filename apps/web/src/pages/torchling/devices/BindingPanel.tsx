import { Badge, BotAvatar, Button } from "@rakazo/ui-web";
import { ArrowRight } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { Notice } from "../../../components/Notice";
import { LiveSlot } from "../../../stage-a/live/slots";
import { DirectoryGrantPanel } from "./DirectoryGrantPanel";
import type { Managed, Scope, Target } from "./useBinding";
import { address, useBinding } from "./useBinding";

function Label({ target }: { target: Target }) {
  return (
    <div className="min-w-0 break-all">
      <p className="font-medium">{target.name}</p>
      <p className="mt-0.5 text-caption text-muted-foreground">
        {target.hostId === "local" ? "本机 Orca" : "配对设备"}{" "}
        <span className="ms-2">{target.agent}</span>
      </p>
      <details
        onToggle={(e) => {
          if (e.currentTarget.open) e.currentTarget.scrollIntoView?.({ block: "nearest" });
        }}
      >
        <summary>执行端详情</summary>
        <p className="font-mono text-caption text-muted-foreground">
          {target.id}　{target.hostId}
        </p>
      </details>
    </div>
  );
}

export function BindingPanel({ bot, scope }: { bot: Managed; scope: Scope }) {
  const b = useBinding(bot, scope);
  const current = bot.binding;
  const has = current || bot.legacy;
  const live = current && b.choices.find((t) => address(t) === address(current));
  const preview = b.step?.preview;
  const row = useRef<HTMLDivElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const expanded = useRef(false);
  useLayoutEffect(() => {
    if (!b.open && !expanded.current) return;
    expanded.current = b.open;
    const target = options.current ?? row.current;
    target?.scrollIntoView?.({
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "nearest",
    });
  }, [b.open, preview]);
  return (
    <div
      ref={row}
      data-harness-bot={bot.botId}
      data-revision={bot.revision}
      className="min-w-0 space-y-3 p-4 text-body-sm"
    >
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex min-w-0 flex-1 basis-52 items-center gap-3">
          <BotAvatar
            identity={bot.botId}
            size={36}
            activity="idle"
            avatarSet={bot.avatar}
            color={bot.color}
          />
          <div className="min-w-0 break-words">
            <p className="font-medium">{bot.name}</p>
            <p className="mt-1 text-caption text-muted-foreground">
              {bot.team ?? (bot.category === "private" ? "私人" : "公共")}{" "}
              <span className="ms-2">{bot.job}</span>
            </p>
          </div>
        </div>
        <ArrowRight className="hidden size-4 text-muted-foreground lg:block" aria-hidden />
        <div className="flex min-w-0 flex-1 basis-72 items-center gap-2">
          {current ? (
            <>
              <Label target={current} />
              <Badge variant="outline">v{current.revision}</Badge>
            </>
          ) : (
            <span className="text-muted-foreground">
              {bot.legacy ? "待选择具体 Orca Bot" : "待绑定"}
            </span>
          )}
        </div>
        {!b.open && !preview && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={current ? "outline" : "secondary"}
              size="sm"
              disabled={b.busy || !scope.data?.discovery}
              onClick={b.change}
            >
              {current ? "更换绑定" : "绑定 Orca Bot"}
            </Button>
            {has && (
              <Button variant="text" size="sm" disabled={b.busy} onClick={() => b.preview(null)}>
                解绑
              </Button>
            )}
          </div>
        )}
      </div>
      {current &&
        (!live ||
          live.paused ||
          current.runtimeId !== scope.data?.discovery?.runtime.runtimeId ||
          current.name !== live.name ||
          current.agent !== live.agent) && (
          <Notice tone="warning">目标已暂停、离线或实例已变更。请重新核实绑定。</Notice>
        )}
      {current && current.hostId !== "local" && (
        <p className="text-muted-foreground">配对端不能使用本机工作树授权。</p>
      )}
      {b.open && !preview && (
        <div ref={options} className="space-y-2 rounded-xl bg-muted/40 p-3">
          <div className="flex items-center justify-between">
            <strong>为 {bot.name} 选择 Orca Bot 执行端</strong>
            <Button size="sm" variant="text" onClick={b.close} disabled={b.busy}>
              取消
            </Button>
          </div>
          <p>用途　{bot.job || "运行本机任务"}</p>
          <LiveSlot name="NativeBindingSlot" objectId={bot.botId} spaceId={bot.spaceId} />
          <div className="max-h-[min(32rem,60dvh)] divide-y overflow-y-auto pb-5">
            {!b.choices.length && <p>未发现可绑定的 Orca Bot</p>}
            {b.choices.map((t) => {
              const same = current && address(t) === address(current);
              const taken = !same && b.occupied.has(address(t));
              return (
                <div key={address(t)} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <Label target={t} />
                    <p>
                      {t.paused
                        ? "已暂停"
                        : !t.online
                          ? "离线"
                          : taken
                            ? "已占用"
                            : same
                              ? "当前绑定"
                              : "可用"}
                    </p>
                  </div>
                  <Button
                    data-orca-id={t.id}
                    size="sm"
                    variant="outline"
                    disabled={b.busy || taken || !t.online || t.paused}
                    onClick={() => b.preview(t)}
                  >
                    {t.paused ? "已暂停" : taken ? "已占用" : same ? "重新配对" : "选择"}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {preview && (
        <div className="space-y-3 rounded-xl bg-muted/50 p-4">
          <p className="font-medium">{bot.name} 的绑定变更预览</p>
          <div className="flex flex-wrap items-center gap-3">
            {preview.before ? (
              <Label target={preview.before} />
            ) : (
              <span>{preview.legacy ? "仅绑定设备" : "未绑定"}</span>
            )}
            <ArrowRight className="size-4" />
            {preview.after ? <Label target={preview.after} /> : <strong>解绑</strong>}
          </div>
          {has && <p>原目录授权和旧版派发凭据将立即失效。</p>}
          {b.stale && <Notice tone="warning">绑定版本已变化，请重新预览。</Notice>}
          <div className="flex gap-2">
            <Button size="sm" disabled={b.busy || !!b.stale} onClick={b.confirm}>
              {preview.after
                ? preview.before || preview.legacy
                  ? "确认更换"
                  : "确认绑定"
                : "确认解绑"}
            </Button>
            <Button size="sm" variant="outline" disabled={b.busy} onClick={b.close}>
              取消
            </Button>
          </div>
        </div>
      )}
      {b.error && (
        <Notice tone="warning">
          {b.error instanceof Error ? b.error.message : "请求失败"}{" "}
          <Button size="sm" variant="text" onClick={b.retry} disabled={b.busy}>
            重试原请求
          </Button>
          <Button
            size="sm"
            variant="text"
            onClick={() => {
              b.close();
              scope.refresh();
            }}
          >
            重新读取
          </Button>
        </Notice>
      )}
      {current &&
        current.hostId === "local" &&
        bot.category !== "supervision" &&
        !preview &&
        !b.open && (
          <details key={current.bindingId}>
            <summary className="cursor-pointer text-muted-foreground">目录授权</summary>
            <DirectoryGrantPanel
              space={bot.spaceId}
              bot={{ binding: current, revision: bot.revision }}
              disabled={b.busy}
            />
          </details>
        )}
    </div>
  );
}
