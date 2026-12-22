import { useNow, useTimeout } from "@rakazo/chat-ui/hooks";
import { Button, Input, SectionHeading } from "@rakazo/ui-web";
import { Monitor, Plus, RefreshCw } from "lucide-react";
import type { RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { TorchlingModal } from "../../components/TorchlingModal";
import { desktopBridge } from "../../lib/platform/desktop";
import { useSave } from "../../lib/query/query";
import { available, controls, reason } from "./AgentConfigPanel";
import { bridge } from "./bridge";
import type { Center } from "./harness-api";
import { useRequestSignal } from "./harness-api";
import type { Catalog, Computer, Pair } from "./harness-schemas";

export function computerState(node: Computer) {
  if (node.incompatible)
    return node.incompatible === "client_withdrawn" ? "版本已撤回，请升级" : "版本不兼容，请升级";
  return !node.online
    ? "已配对待连接"
    : node.agents.some((a) => available(node, a))
      ? "可执行"
      : "在线";
}
type Kind = Computer["nodeKind"];
function PairDialog({
  kind,
  center,
  close,
  trigger,
}: {
  kind: Kind;
  center: Center;
  close: () => void;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const [label, setLabel] = useState(kind === "local" ? "我的电脑" : "远程工作站");
  const [ticket, setTicket] = useState<Pair>();
  const [expired, setExpired] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const now = useNow(ticket ? 1000 : null);
  const seconds = ticket ? Math.max(0, Math.ceil((Date.parse(ticket.expiresAt) - now) / 1000)) : 0;
  async function copy(code: boolean) {
    if (!ticket || Date.now() >= Date.parse(ticket.expiresAt)) return;
    try {
      await navigator.clipboard.writeText(code ? ticket.pairCode : ticket.command);
      setCopyStatus(code ? "配对码已复制，粘贴后请清空剪贴板。" : "命令已复制。");
    } catch {
      setCopyStatus("复制失败，请允许浏览器访问剪贴板后重试。");
    }
  }
  const signal = useRequestSignal();
  const issue = useSave({
    save: () => center.pair(kind, label.trim(), signal()),
    onSaved: (result) => {
      setCopyStatus("");
      setTicket(result);
      setExpired(false);
    },
    failed: "配对码签发失败",
  });
  useTimeout(
    () => {
      setTicket(undefined);
      setExpired(true);
    },
    ticket ? Math.max(0, Date.parse(ticket.expiresAt) - Date.now()) : null,
    ticket,
  );
  return (
    <TorchlingModal
      title={kind === "local" ? "连接当前电脑" : "添加远程电脑"}
      onClose={close}
      returnFocus={trigger}
      size="sm"
    >
      <div className={controls + " space-y-4 text-body-sm"}>
        <p>
          在{kind === "local" ? "当前" : "目标"}电脑安装同版本炬灵本机运行器离线包，按发布清单核对
          SHA-256。
        </p>
        {ticket ? (
          <>
            <p>① 在终端执行无密命令</p>
            <code className="block select-all break-all rounded-lg bg-muted p-3">
              {ticket.command}
            </code>
            <Button variant="outline" disabled={!seconds} onClick={() => void copy(false)}>
              复制命令
            </Button>
            <p>② 在终端提示输入时粘贴一次性配对码，输入会隐藏。请勿拼入命令或转发。</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={!seconds} onClick={() => void copy(true)}>
                复制配对码
              </Button>
              <span role="timer" className="tabular-nums">
                剩余 {seconds} 秒
              </span>
            </div>
            {copyStatus && <p role="status">{copyStatus}</p>}
            <p>
              重启后运行 <code>torchling-runtime start</code> 恢复连接。
            </p>
            <Button
              variant="outline"
              onClick={() => {
                close();
                center.refresh();
              }}
            >
              已执行，刷新目录
            </Button>
          </>
        ) : (
          <>
            <label htmlFor="runtime-pair-name" className="block space-y-1">
              电脑名称
              <Input
                id="runtime-pair-name"
                value={label}
                maxLength={64}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            {expired && <p role="status">配对码已过期，请重新生成。</p>}
            {issue.error && <p role="alert">{issue.error.message}</p>}
            <Button
              variant="default"
              disabled={issue.pending || !label.trim() || !center.writable}
              onClick={() => issue.run()}
            >
              生成一次性配对码
            </Button>
            <p>配对码 5 分钟内有效，仅供你自己的电脑使用。</p>
          </>
        )}
      </div>
    </TorchlingModal>
  );
}
export function ResourceHeader({
  center,
  data,
  open,
}: {
  center: Center;
  data: Catalog;
  open: boolean;
}) {
  const remote = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);
  const { limits: l } = data;
  const full = l.pairedCount >= l.pairedLimit;
  useEffect(() => {
    if (open || full || !center.writable) setAdding(false);
  }, [open, full, center.writable]);
  return (
    <header className="mx-auto flex w-full max-w-5xl shrink-0 flex-col gap-2 border-b px-3 py-3 md:flex-row md:items-center md:justify-between md:px-5">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <SectionHeading as="h2" variant="heading" className="text-heading3">
            连接电脑与选择本地工具
          </SectionHeading>
          <span className="rounded-full bg-muted px-2 py-1 text-caption tabular-nums">
            {l.pairedCount}/{l.pairedLimit} 已配对　{l.onlineCount}/{l.onlineLimit} 在线
          </span>
        </div>
        <p className="text-body-sm text-muted-foreground">
          默认已由企业云模型驱动，仅需使用本地工具或个人模型时才需连接电脑。
        </p>
      </div>
      <div className="flex flex-wrap gap-2 md:shrink-0">
        <Button variant="outline" disabled={center.busy} onClick={center.refresh}>
          <RefreshCw size={15} />
          刷新目录
        </Button>
        <Button
          ref={remote}
          variant="default"
          disabled={!center.writable || full}
          onClick={() => setAdding(true)}
        >
          <Plus size={16} />
          添加远程电脑
        </Button>
      </div>
      {adding && !open && center.writable && !full && (
        <PairDialog kind="remote" center={center} close={() => setAdding(false)} trigger={remote} />
      )}
    </header>
  );
}
export function ComputerResourceSection({
  data,
  center,
  selected,
  select,
  local,
  open,
  setOpen,
}: {
  data: Catalog;
  center: Center;
  selected?: Computer;
  select: (n: Computer) => void;
  local: RefObject<HTMLButtonElement | null>;
  open: boolean;
  setOpen: (next: boolean) => void;
}) {
  const [current, setCurrent] = useState<string>();
  const [revoke, setRevoke] = useState<string>();
  const [notice, setNotice] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const signal = useRequestSignal();
  useEffect(() => {
    let live = true;
    const device = desktopBridge()?.device;
    if (device)
      void device.state().then(
        (s) => {
          if (live) setCurrent(s?.deviceId || undefined);
        },
        () => {
          if (live) setCurrent(undefined);
        },
      );
    return () => {
      live = false;
    };
  }, []);
  const action = useSave({
    save: ({ op, n }: { op: "toggle" | "revoke" | "probe"; n: Computer }) =>
      center.operate(op, n.deviceId, !n.enabled, signal()),
    stale: [center.key],
    onSaved: (_, input) => {
      if (input.op === "revoke") setNotice("设备已撤权，连接已断开。");
      setRevoke(undefined);
    },
    failed: "操作未完成",
  });
  const { limits: l, nodes } = data;
  const full = l.pairedCount >= l.pairedLimit;
  const chosen = nodes.find((n) => n.deviceId === revoke);
  const identified = nodes.some((n) => n.deviceId === current);
  const groups = ["此计算机（当前设备）", "已配对本机登记电脑", "已配对远程电脑"];
  function connect() {
    const api = bridge();
    if (!api) {
      setOpen(true);
      return;
    }
    void api.openPairing(signal()).then(
      () => {
        if (!signal().aborted) setOpen(true);
      },
      () => setNotice("未能唤起配对，请重新打开桌面端。"),
    );
  }
  return (
    <section aria-label="可用电脑资源" className="space-y-3">
      <SectionHeading
        as="h2"
        variant="heading"
        className="flex items-center gap-2 text-heading3 font-semibold"
      >
        <Monitor size={18} />
        1　可用电脑资源
      </SectionHeading>
      {full && <p>已配对电脑数量已达 10 台上限，请先撤销不再使用的电脑。</p>}
      {l.onlineLimitReached && (
        <p>已配对，当前在线电脑已达 8 台上限，请先断开其他在线电脑后再连。停用不会断开连接。</p>
      )}
      {!identified && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted px-3 py-2">
          <span>
            {!nodes.length && (
              <span className="me-2 inline-block size-2 rounded-full border border-current" />
            )}
            {!nodes.length ? "尚未配对电脑　待配对" : "当前设备身份未核验"}　使用炬灵本机运行器连接
          </span>
          <Button
            ref={local}
            variant="outline"
            disabled={!center.writable || full}
            onClick={connect}
          >
            连接当前电脑
          </Button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {nodes.length > 0 && !l.onlineCount && (
        <p>已配对的电脑均离线。请在电脑上启动炬灵本机运行器。</p>
      )}
      {groups.map((label, i) => {
        const items = nodes.filter(
          (n) => (n.deviceId === current ? 0 : n.nodeKind === "local" ? 1 : 2) === i,
        );
        return items.length ? (
          <div key={label}>
            <SectionHeading className="pb-1 text-caption font-medium">{label}</SectionHeading>
            {items.map((n) => {
              const active = n.deviceId === selected?.deviceId;
              const state = computerState(n);
              return (
                <div
                  key={n.deviceId}
                  className={
                    "grid items-center gap-2 border-b px-2 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] " +
                    (active ? "rounded-lg bg-primary/10" : "")
                  }
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      title={n.name}
                      aria-pressed={active}
                      onClick={() => select(n)}
                      className="text-start font-semibold hover:underline"
                    >
                      {n.name}
                    </button>
                    <span className="ms-2 inline-flex items-center gap-1 text-caption">
                      <span
                        className={
                          "size-2 rounded-full " +
                          (state === "可执行"
                            ? "bg-tone-jade"
                            : n.online
                              ? "bg-tone-sky"
                              : "bg-foreground")
                        }
                      />
                      {state}
                    </span>
                    <p className="text-caption">
                      {n.osVersion ??
                        ({ win32: "Windows", darwin: "macOS", linux: "Linux" } as const)[
                          n.platform
                        ]}
                      {" / "}
                      {n.runtimeVersion ?? "运行时待连接"}
                    </p>
                    {n.incompatible && (
                      <p className="text-caption">
                        请安装受支持版本，最低版本 {n.minClientVersion}。
                      </p>
                    )}
                    {!n.online && !n.incompatible && n.lastCapabilitiesAt && (
                      <p className="text-caption">连接中断，等待终端重连。若已撤权，请重新配对。</p>
                    )}
                    {!n.online && (
                      <p className="text-caption">
                        上次发现　{" "}
                        {n.lastCapabilitiesAt
                          ? new Date(n.lastCapabilitiesAt).toLocaleString()
                          : "暂无记录"}
                      </p>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-1">
                    {n.agents.map((a) => (
                      <span
                        className="rounded-md border bg-card px-2 py-1 text-caption"
                        title={reason(n, a)}
                        key={a.agentId}
                      >
                        {a.displayName}　 {reason(n, a)}
                      </span>
                    ))}
                    {!n.agents.length && "暂无发现结果"}
                    {data.partialErrors
                      .filter((e) => e.scope === "node_probe" && e.targetId === n.deviceId)
                      .map((e) => (
                        <p role="alert" key={e.code}>
                          {e.message}
                        </p>
                      ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={n.enabled}
                      aria-label={n.name + " 启用"}
                      className="flex items-center gap-1 px-1 text-caption"
                      disabled={!center.writable || action.pending}
                      onClick={() => action.run({ op: "toggle", n })}
                    >
                      <span
                        className={
                          "flex h-5 w-8 items-center rounded-full border border-foreground p-0.5 " +
                          (n.enabled ? "justify-end bg-foreground" : "")
                        }
                      >
                        <span
                          className={
                            "size-3.5 rounded-full " +
                            (n.enabled ? "bg-background" : "bg-foreground")
                          }
                        />
                      </span>
                      {n.enabled ? "启用" : "停用"}
                    </button>
                    {n.online && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!center.writable || action.pending}
                        onClick={() => action.run({ op: "probe", n })}
                      >
                        重新探测
                      </Button>
                    )}
                    <Button variant="outline" size="sm" onClick={() => select(n)}>
                      配置
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!center.writable || action.pending}
                      onClick={(e) => {
                        trigger.current = e.currentTarget;
                        setRevoke(n.deviceId);
                      }}
                    >
                      撤销
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null;
      })}
      {action.error && !chosen && <p role="alert">{action.error.message}</p>}
      {chosen && (
        <TorchlingModal
          returnFocus={trigger}
          title="撤销配对"
          size="sm"
          onClose={() => setRevoke(undefined)}
        >
          <div className={controls + " space-y-3"}>
            <p>
              确认撤销「{chosen.name}」？连接会断开，已绑定的 {chosen.boundBotCount} 个 Bot
              将暂停新任务派发。
            </p>
            {action.error && <p role="alert">{action.error.message}</p>}
            <Button
              disabled={action.pending || !center.writable}
              variant="destructive"
              onClick={() => action.run({ op: "revoke", n: chosen })}
            >
              确认撤销
            </Button>
          </div>
        </TorchlingModal>
      )}
      {open && center.writable && !full && (
        <PairDialog kind="local" center={center} close={() => setOpen(false)} trigger={local} />
      )}
    </section>
  );
}
