import { Button } from "@rakazo/ui-web";
import { createContext, useContext, useState } from "react";
import { SpaLink } from "../../components/SpaLink";
import { AgentConfigPanel } from "./AgentConfigPanel";
import { BindingAction, BotSummary } from "./BotBindingSection";
import type { Center } from "./harness-api";
import type { Selection } from "./harness-target-resolver";
import { completeTarget, resolveDraft } from "./harness-target-resolver";
import { ManagedDesktops } from "./ManagedDesktop";

export type NativeRecord = {
  botId: string;
  botName?: string;
  name: string;
  purpose: string;
  deviceId: string;
  bindingRevision: string;
  available: boolean;
  reason?: string;
  engine: string;
};
export type NativeCatalog = {
  bindings: ReadonlyMap<string, NativeRecord>;
  manage: (botId: string) => void;
};
const Catalog = createContext<NativeCatalog | { center: Center } | null>(null);
export const NativeBindingProvider = Catalog.Provider;
export function NativeBindingSlot({
  botId,
  fallback = null,
}: {
  botId: string;
  fallback?: React.ReactNode;
}) {
  const source = useContext(Catalog);
  if (!source) return fallback;
  if ("center" in source) return <Single botId={botId} center={source.center} />;
  const current = source.bindings.get(botId);
  if (!current || current.botId !== botId) return fallback;
  if (current.available)
    return (
      <details className="shrink-0 text-body-sm">
        <summary>
          已绑定 <span className="ms-1 text-muted-foreground">{current.name}</span>
        </summary>
        {current.purpose} {current.engine}{" "}
        <span className="text-muted-foreground">绑定版本 {current.bindingRevision}</span>
      </details>
    );
  return (
    <Button variant="outline" size="sm" onClick={() => source.manage(botId)}>
      绑定电脑
    </Button>
  );
}

function Single({ botId, center }: { botId: string; center: Center }) {
  const [submitting, setSubmitting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [device, setDevice] = useState<string>();
  const [draft, setDraft] = useState<Selection>();
  const data = center.data;
  const bot = data?.bots.find((b) => b.botId === botId);
  if (!data || !bot) return <p role="status">该 Bot 已停用或不在你的管理范围内。</p>;
  const selected =
    data.nodes.find((n) => n.deviceId === device) ??
    data.nodes.find((n) => n.deviceId === bot.binding?.deviceId) ??
    data.nodes.find((n) => n.online) ??
    data.nodes[0];
  const target = editing ? resolveDraft(selected, draft ?? bot.binding, !!draft) : undefined;
  return (
    <>
      <BotSummary bot={bot} />
      {bot.spaceKind === "private" && (
        <ManagedDesktops
          uid={data.uid}
          bots={data.bots.filter((b) => b.spaceKind === "private" && b.spaceId === bot.spaceId)}
        />
      )}
      <p className="text-body-sm font-medium">本机配对电脑</p>
      {bot.binding?.health !== "legacy_binding" &&
        (data.nodes.length ? (
          <Button
            variant="outline"
            aria-expanded={editing}
            disabled={!center.writable || submitting}
            onClick={() => {
              setDraft(undefined);
              setEditing(!editing);
            }}
          >
            {editing ? "收起配置" : "选择电脑"}
          </Button>
        ) : (
          <SpaLink
            className="inline-flex min-h-9 items-center underline"
            to="/w/capability/harness"
          >
            前往「连接电脑与选择本地工具」
          </SpaLink>
        ))}
      {editing && selected && (
        <fieldset disabled={submitting} className="min-w-0 space-y-3">
          <div className="flex flex-wrap gap-2">
            {data.nodes.map((n) => (
              <Button
                key={n.deviceId}
                variant="outline"
                aria-pressed={selected === n}
                className="max-w-full aria-pressed:bg-muted"
                onClick={() => {
                  setDevice(n.deviceId);
                  setDraft(undefined);
                }}
              >
                {n.name}　{n.online ? "在线" : "已离线"}
              </Button>
            ))}
          </div>
          <AgentConfigPanel
            compact
            key={selected.deviceId}
            node={selected}
            target={target}
            change={setDraft}
          />
        </fieldset>
      )}
      <BindingAction
        key={JSON.stringify([
          selected?.deviceId,
          selected?.capabilityRevision,
          bot.revision,
          target,
          center.writable,
        ])}
        center={center}
        bot={bot}
        inline
        onSubmitting={setSubmitting}
        target={completeTarget(target)}
      />
    </>
  );
}
