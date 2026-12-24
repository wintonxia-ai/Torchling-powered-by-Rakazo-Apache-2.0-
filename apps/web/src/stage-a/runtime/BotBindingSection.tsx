import { useNow } from "@rakazo/chat-ui/hooks";
import { Button, Input, SectionHeading } from "@rakazo/ui-web";
import { useLayoutEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { TorchlingModal } from "../../components/TorchlingModal";
import { useSave } from "../../lib/query/query";
import { controls } from "./AgentConfigPanel";
import type { Center } from "./harness-api";
import { Uncertain, useRequestSignal } from "./harness-api";
import type { Bot, Catalog, Change, Preview, Target } from "./harness-schemas";
import { chain, sameTarget, status } from "./harness-schemas";

const verbs = { bind: "绑定", replace: "换绑", unbind: "解绑" };
type Operation = { input: Change; preview?: Preview; confirmed?: true };

export function BindingAction({
  center,
  bot,
  target,
  inline = false,
  bindOnly = false,
  pinRow,
  otherActive,
  onSubmitting,
  onConfirming,
}: {
  center: Center;
  bot: Bot;
  target?: Target;
  inline?: boolean;
  bindOnly?: boolean;
  pinRow?: (id: string | undefined) => void;
  otherActive?: boolean;
  onSubmitting?: (busy: boolean) => void;
  onConfirming?: (open: boolean) => void;
}) {
  const [operation, setOperation] = useState<Operation>();
  const [confirming, setConfirming] = useState(false);
  const agent = center.data?.nodes
    .find((n) => n.deviceId === target?.deviceId)
    ?.agents.find((a) => a.agentId === target?.agentId);
  const denied =
    target?.permissionMode === "full_access" && !agent?.fullAccessBotIds?.includes(bot.botId);
  const trigger = useRef<HTMLButtonElement>(null);
  const signal = useRequestSignal();
  const preview = operation?.preview;
  const now = useNow(preview ? 1000 : null);
  const expired = !!preview && Date.parse(preview.expiresAt) <= now;
  const changed =
    !!operation?.input.target && (!target || !sameTarget(operation.input.target, target));
  const full = preview?.after?.permissionMode === "full_access";
  const blocked =
    !!preview &&
    ((!full && preview.activeWorkCount > 0) || preview.blockingRuns.length > 0 || (full && denied));
  useLayoutEffect(() => {
    if (!confirming || !onConfirming) return;
    onConfirming(true);
    return () => onConfirming(false);
  }, [confirming, onConfirming]);
  const save = useSave({
    save: async ({ input, preview, confirmed }: Operation) => {
      if (preview) {
        if (Date.parse(preview.expiresAt) <= Date.now()) throw Error("预览已过期，请重新预览");
        await center.commit(input, preview, signal(), confirmed === true);
        return;
      }
      return { input, preview: await center.preview(input, signal()) };
    },
    stale: (op) => (op.preview ? [center.key] : []),
    onSaved: (result) => {
      setConfirming(false);
      setOperation(result);
    },
    failed: "绑定未完成",
  });
  const submitting = save.pending && !!preview;
  useLayoutEffect(() => {
    if (!submitting || !onSubmitting) return;
    onSubmitting(true);
    return () => onSubmitting(false);
  }, [submitting, onSubmitting]);
  // A filtered row must outlive both requests and the confirmation between them.
  const active = !!operation && (!!preview || save.pending || save.error instanceof Uncertain);
  useLayoutEffect(() => {
    if (!active || !pinRow) return;
    pinRow(bot.botId);
    return () => pinRow(undefined);
  }, [active, bot.botId, pinRow]);
  function start(button: HTMLButtonElement, next: Target | null) {
    trigger.current = button;
    const request = {
      input: {
        requestId: crypto.randomUUID(),
        expectedRevision: bot.revision,
        botId: bot.botId,
        target: next,
      },
    };
    setOperation(request);
    save.run(request);
  }
  const label = bot.binding ? "换绑" : "绑定";
  const old = bot.binding?.health === "legacy_binding";
  const unchanged =
    target &&
    sameTarget(bot.binding, target) &&
    (target.permissionMode !== "full_access" || bot.binding?.health === "ready");
  const dismiss = () => {
    setConfirming(false);
    setOperation(undefined);
    if (inline) trigger.current?.focus();
  };
  const confirm = operation && preview && (
    <div className={controls + " space-y-3 text-body-sm"}>
      <strong>
        {bot.name}　{bot.groupTitle}
      </strong>
      {preview.before && <p>原配置　{old ? "旧版绑定" : chain(preview.before)}</p>}
      <p>{preview.after ? "新配置　" + chain(preview.after) : "解绑后暂停新任务派发。"}</p>
      {preview.worktreeRef && (
        <p className="break-all">
          仅授权临时工作树 {preview.worktreeRef}。每次变更均需审批，原目录保持只读。
        </p>
      )}
      {full && (
        <>
          <p>{preview.rootAlias}</p>
          <p>本次覆盖 {preview.activeWorkCount} 个未结束工作单</p>
          {preview.workIds?.map((id) => (
            <p key={id}>工作单 {id.slice(0, 8)}</p>
          ))}
        </>
      )}
      {preview.before && <p>原目录授权不会随绑定转移。</p>}
      {changed && <p role="alert">配置已变化，请重新预览。</p>}
      {blocked && <p role="alert">仍有未结束的任务，请先停止或核对。</p>}
      {expired && <p role="alert">预览已过期，请重新预览。</p>}
      {save.error && <p role="alert">{save.error.message}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={save.pending} onClick={dismiss}>
          取消
        </Button>
        <Button
          variant="default"
          disabled={
            !center.writable ||
            save.pending ||
            expired ||
            blocked ||
            changed ||
            (!!save.error && !(save.error instanceof Uncertain))
          }
          onClick={() => (full ? setConfirming(true) : save.run(operation))}
        >
          {full
            ? "继续"
            : save.error instanceof Uncertain
              ? "重试原请求"
              : "确认" + verbs[preview.action]}
        </Button>
      </div>
    </div>
  );
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap gap-1">
        {!old && target && (inline || (center.writable && !denied)) && (
          <Button
            variant="outline"
            size="sm"
            disabled={
              denied || otherActive || !target || !center.writable || save.pending || unchanged
            }
            title={unchanged ? "已使用此配置" : undefined}
            onClick={(e) => target && start(e.currentTarget, target)}
          >
            {label}
          </Button>
        )}
        {bot.binding && !bindOnly && (
          <Button
            variant="ghost"
            size="sm"
            disabled={otherActive || !center.writable || save.pending}
            onClick={(e) => start(e.currentTarget, null)}
          >
            解绑
          </Button>
        )}
      </div>
      {denied && <p>服务端未授权此 Bot 使用该引擎</p>}
      {operation && !preview && save.error && (
        <div role="alert">
          {save.error.message}
          {save.error instanceof Uncertain && (
            <>
              <Button variant="outline" disabled={save.pending} onClick={dismiss}>
                取消
              </Button>
              <Button variant="outline" disabled={save.pending} onClick={() => save.run(operation)}>
                重试原请求
              </Button>
            </>
          )}
        </div>
      )}
      {operation && preview && full && confirming && (
        <ConfirmDialog
          title="允许此 Bot 完全访问这台电脑？"
          description="引擎会在授权目录直接修改文件和执行命令，可使用本机已登录的账号，也可能访问该系统用户可用的其他文件和网络。停止运行不会撤销已经写入的内容。"
          onCancel={dismiss}
          busy={save.pending}
          error={
            expired
              ? "预览已过期，请重新预览"
              : changed || blocked
                ? "配置已变化，请重新预览"
                : save.error?.message
          }
          confirmDisabled={
            !center.writable ||
            expired ||
            changed ||
            blocked ||
            (!!save.error && !(save.error instanceof Uncertain))
          }
          confirmLabel={
            save.error instanceof Uncertain
              ? "重试原请求"
              : "确认完全访问并" + verbs[preview.action]
          }
          onConfirm={() => save.run({ ...operation, confirmed: true })}
        >
          <p className="wrap-anywhere text-body-sm">
            {bot.groupTitle} · {bot.name} · {chain(preview.after)} · {preview.rootAlias}
          </p>
        </ConfirmDialog>
      )}
      {preview &&
        !confirming &&
        confirm &&
        (inline ? (
          <div className="border-t py-3">{confirm}</div>
        ) : (
          <TorchlingModal
            size="sm"
            title={verbs[preview.action] + "预览"}
            returnFocus={trigger}
            onClose={dismiss}
            busy={save.pending}
          >
            {confirm}
          </TorchlingModal>
        ))}
    </div>
  );
}
export function BotSummary({ bot }: { bot: Bot }) {
  return (
    <div className="min-w-0 text-body-sm">
      <p className="font-medium">{status(bot.binding)}</p>
      {bot.binding && <p>{chain(bot.binding)}</p>}
    </div>
  );
}
export function BotBindingSection({
  device,
  data,
  center,
  target,
}: {
  device?: string;
  data: Catalog;
  center: Center;
  target?: Target;
}) {
  const [pinnedId, setPinnedId] = useState<string>();
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(10);
  const [past, setPast] = useState(10);
  const { bots, retiredBots } = data;
  const matches = bots.filter((b) => b.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const visible = matches.slice(0, limit);
  const active = bots.find((b) => b.botId === pinnedId);
  if (active && !visible.includes(active)) visible.push(active);
  const partial = data.partialErrors.some((e) => e.scope !== "node_probe");
  return (
    <section aria-label="在岗 Bot 绑定" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading as="h2" variant="heading" className="text-heading3 font-semibold">
          3　绑定在岗 Bot
        </SectionHeading>
        {bots.length > 10 && (
          <Input
            type="search"
            aria-label="筛选 Bot 名称"
            className="max-w-64"
            placeholder="筛选 Bot 名称"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setLimit(10);
            }}
          />
        )}
      </div>
      {bots.length > 0 && (!center.writable || !target) && (
        <p className="text-body-sm text-muted-foreground">
          {!center.writable
            ? "当前仅可查看绑定，请联系管理员核实权限。"
            : !device
              ? "请先连接电脑，再配置智能体并绑定 Bot。"
              : "请选择在线电脑并完成智能体配置后再绑定。"}
        </p>
      )}
      {!bots.length && <p>{partial ? "目录未完整加载，请重试。" : "暂无可绑定的在岗 Bot。"}</p>}
      {bots.length > 0 && !matches.length && (
        <Button variant="outline" onClick={() => setFilter("")}>
          未找到匹配 Bot，清除筛选
        </Button>
      )}
      {visible.map((b) => (
        <div
          key={b.botId}
          data-harness-bot={b.botId}
          className="grid items-center gap-2 border-b py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_9rem]"
        >
          <div className="min-w-0">
            <strong className="wrap-anywhere">{b.name}</strong>
            <p className="text-caption">
              {b.groupTitle}
              {b.job && "　" + b.job}
            </p>
          </div>
          <BotSummary bot={b} />
          <BindingAction
            key={JSON.stringify([
              device,
              data.nodes.find((n) => n.deviceId === device)?.capabilityRevision,
              target,
              b.revision,
              center.writable,
            ])}
            pinRow={setPinnedId}
            otherActive={!!active && active !== b}
            center={center}
            bot={b}
            target={target}
          />
        </div>
      ))}
      {matches.length > limit && (
        <Button variant="outline" onClick={() => setLimit(limit + 20)}>
          显示更多（每次 +20）
        </Button>
      )}
      {retiredBots.length > 0 && (
        <details className="pt-2 text-body-sm">
          <summary className="min-h-9 cursor-pointer py-2 font-medium">
            已卸任　只读归档（{retiredBots.length}）
          </summary>
          {retiredBots.slice(0, past).map((b) => (
            <p className="py-2" key={b.botId}>
              {b.name}　{b.groupTitle}
              {b.lastBoundDeviceName && "　上次绑定 " + b.lastBoundDeviceName}
            </p>
          ))}
          {retiredBots.length > past && (
            <Button variant="outline" onClick={() => setPast(past + 20)}>
              查看更多归档
            </Button>
          )}
        </details>
      )}
    </section>
  );
}
