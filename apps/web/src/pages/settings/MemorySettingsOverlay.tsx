import { Trans, useLingui } from "@lingui/react/macro";
import type { SettingsScope, SpaceMemoryConfig } from "@rakazo/contracts";
import {
  Button,
  Field,
  FieldLabel,
  OptionSelect,
  SectionHeading,
  Spinner,
  Toggle,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import type { ProviderSettingsDraft } from "../../components/models/ProviderSettingsForm";
import { ProviderSettingsForm } from "../../components/models/ProviderSettingsForm";
import { Notice } from "../../components/Notice";
import { SETTINGS_CONTENT_WIDTH, SettingsCard } from "../../components/settings/SettingsRows";
import { cancelVoiceConsent } from "../../lib/calls/voice-consent";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorCode, errorText } from "../../lib/query/user-error";
import { SharedNotesSettings } from "../space/KnowledgeSection";

type MemoryScope = "isolated" | "shared";

type Change =
  | { kind: "connect"; provider: string; draft: ProviderSettingsDraft; scope: MemoryScope }
  | { kind: "update"; draft: ProviderSettingsDraft }
  | { kind: "scope"; scope: MemoryScope }
  | { kind: "disconnect" };

function ScopePicker({
  value,
  disabled,
  onChange,
}: {
  value: MemoryScope;
  disabled: boolean;
  onChange: (scope: MemoryScope) => void;
}) {
  const labelId = useId();
  return (
    <Field aria-labelledby={labelId}>
      <FieldLabel id={labelId}>
        <Trans>Default scope</Trans>
      </FieldLabel>
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
        {(["isolated", "shared"] as const).map((option) => (
          <Toggle
            key={option}
            pressed={value === option}
            disabled={disabled}
            onPressedChange={() => onChange(option)}
            variant="segmented"
          >
            {option === "isolated" ? <Trans>Isolated</Trans> : <Trans>Shared</Trans>}
          </Toggle>
        ))}
      </div>
    </Field>
  );
}

/** Settings › Memory: the provider every Space follows, then each Space's shared notes. */
export function MemorySettingsOverlay({
  enterprise = false,
  onBusyChange,
}: {
  enterprise?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  return (
    <div data-testid="memory-settings" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="rk-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6 pt-6 sm:px-8 sm:pb-8">
        <div className={`space-y-8 ${SETTINGS_CONTENT_WIDTH}`}>
          {enterprise ? (
            <EnterpriseMemory onBusyChange={onBusyChange} />
          ) : (
            <MemoryProviderSettings scope="account" onBusyChange={onBusyChange} />
          )}
          <SharedNotesSettings />
        </div>
      </div>
    </div>
  );
}

/**
 * One copy of the memory provider: the account's, or a Space's own, shown inside that Space's
 * override row, which already names it and offers going back to the account's.
 */
export function MemoryProviderSettings({
  scope,
  onBusyChange,
}: {
  scope: SettingsScope | "org";
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const providerSelectId = useId();
  const configQuery = useQuery(queries.memory.providerConfig.queryOptions({ input: { scope } }));
  const config: SpaceMemoryConfig | null | undefined = configQuery.data;
  const inSpace = scope === "space";
  const providersQuery = useQuery(queries.memory.providers.queryOptions());
  // A server from before this call has no providers to describe: nothing can be connected or
  // edited. Any other failure is a load to retry, not an empty list.
  const olderServer = errorCode(providersQuery.error) === "NOT_FOUND";
  const providers = providersQuery.data ?? (olderServer ? [] : undefined);
  const [selectedProvider, setSelectedProvider] = useState(config?.provider);
  const [defaultScope, setDefaultScope] = useState<MemoryScope>(
    config?.defaultMemoryScope ?? "isolated",
  );
  // A Space's row opens only to customize it, so its form starts open.
  const [addingProvider, setAddingProvider] = useState(inSpace);
  const [editingProvider, setEditingProvider] = useState(false);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  const change = useSave({
    save: async (input: Change, rpc): Promise<SpaceMemoryConfig | null> => {
      if (input.kind === "connect") {
        return rpc.memory.connectProvider({
          scope,
          provider: input.provider,
          ...input.draft,
          defaultMemoryScope: input.scope,
        });
      }
      if (input.kind === "update") return rpc.memory.updateProvider({ scope, ...input.draft });
      if (input.kind === "scope") {
        return rpc.memory.setDefaultScope({ scope, defaultMemoryScope: input.scope });
      }
      await rpc.memory.disconnectProvider({ scope });
      return null;
    },
    // What is remembered and how much room it has are read through the connected provider, and
    // a read without a scope follows whichever copy applies.
    stale: [
      ...(scope === "org" ? [queries.memory.enterpriseStatus.key()] : []),
      queries.memory.providerConfig.key(),
      queries.memory.list.key(),
      queries.memory.budget.key(),
    ],
    onSaved: (_, input) => {
      if (scope === "org") cancelVoiceConsent();
      setConfirmingDisconnect(false);
      if (input.kind === "disconnect") setAddingProvider(false);
      if (input.kind === "disconnect" || input.kind === "update") setEditingProvider(false);
    },
    onFailed: () => setConfirmingDisconnect(false),
  });
  const busy = change.pending;

  useEffect(() => {
    if (!config) return;
    setSelectedProvider(config.provider);
    setDefaultScope(config.defaultMemoryScope);
  }, [config]);

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  const descriptor =
    providers?.find((entry) => entry.id === (config?.provider ?? selectedProvider)) ??
    (config ? undefined : providers?.[0]);
  const nameOf = (id: string | undefined) =>
    providers?.find((entry) => entry.id === id)?.displayName ?? id;
  const failed = change.error ? change.input : undefined;
  const error = !failed
    ? null
    : failed.kind === "connect"
      ? errorText(change.error, t`Could not connect ${nameOf(failed.provider)}`)
      : failed.kind === "update"
        ? errorText(change.error, t`Could not save ${nameOf(config?.provider)}`)
        : failed.kind === "scope"
          ? errorText(change.error, t`Could not update the default memory scope`)
          : errorText(change.error, t`Could not disconnect memory provider`);

  return (
    <>
      {(providers === undefined && providersQuery.isError) || configQuery.isError ? (
        <Notice tone="error">
          {errorText(configQuery.error ?? providersQuery.error)}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (providersQuery.isError) void providersQuery.refetch();
              if (configQuery.isError) void configQuery.refetch();
            }}
          >
            {t`Retry`}
          </Button>
        </Notice>
      ) : config === undefined || providers === undefined ? (
        <p className="text-body-sm text-muted-foreground">
          <Spinner aria-label={t`Loading memory settings…`} />
        </p>
      ) : (
        <section className="space-y-3">
          {inSpace ? null : (
            <div className="flex items-center justify-between gap-3">
              <SectionHeading variant="heading">
                <Trans>Memory provider</Trans>
              </SectionHeading>
              {config ? (
                <span className="text-body-sm text-success">
                  <Trans>Connected</Trans>
                </span>
              ) : !addingProvider ? (
                <Button variant="secondary" type="button" onClick={() => setAddingProvider(true)}>
                  <Plus data-icon="inline-start" />
                  <Trans>Connect</Trans>
                </Button>
              ) : null}
            </div>
          )}
          {/* Every save on this page acts on the provider, so its failures show here. */}
          {error ? <Notice tone="error">{error}</Notice> : null}
          {config ? (
            <div className="rounded-xl bg-muted/50 p-4">
              <p className="text-body font-medium text-foreground">{nameOf(config.provider)}</p>
              <p className="mt-1 text-body-sm text-muted-foreground">
                {config.connectionLabel ?? config.provider}
              </p>
              <div className="mt-4">
                <ScopePicker
                  value={defaultScope}
                  disabled={busy}
                  onChange={(scope) => {
                    if (scope !== defaultScope) change.run({ kind: "scope", scope });
                  }}
                />
              </div>
              {editingProvider && descriptor ? (
                <>
                  <ProviderSettingsForm
                    fields={descriptor.fields}
                    busy={busy}
                    saved={config.settings}
                    onSubmit={(draft) => change.run({ kind: "update", draft })}
                    advancedSettings={null}
                  />
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEditingProvider(false);
                      change.reset();
                    }}
                    className="mt-5 ml-2"
                  >
                    <Trans>Cancel</Trans>
                  </Button>
                </>
              ) : (
                <div className="mt-5 flex gap-2">
                  {descriptor ? (
                    <Button
                      variant="secondary"
                      type="button"
                      disabled={busy}
                      onClick={() => setEditingProvider(true)}
                    >
                      <Trans>Edit</Trans>
                    </Button>
                  ) : null}
                  {/* A Space disconnects its own by going back to the account's. */}
                  {inSpace ? null : (
                    <Button
                      variant="secondary"
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmingDisconnect(true)}
                    >
                      {busy && change.input?.kind === "disconnect" ? (
                        <Trans>Disconnecting…</Trans>
                      ) : (
                        <Trans>Disconnect</Trans>
                      )}
                    </Button>
                  )}
                </div>
              )}
            </div>
          ) : !addingProvider ? null : descriptor ? (
            <div className="rounded-xl bg-muted/50 p-4">
              <SectionHeading id={providerSelectId} variant="label">
                <Trans>Provider</Trans>
              </SectionHeading>
              {providers.length > 1 ? (
                <div className="mt-3">
                  <OptionSelect
                    aria-labelledby={providerSelectId}
                    value={descriptor.id}
                    disabled={busy}
                    options={providers.map((entry) => ({
                      value: entry.id,
                      label: entry.displayName,
                    }))}
                    onValueChange={setSelectedProvider}
                  />
                </div>
              ) : (
                <p className="mt-3 text-body text-foreground">{descriptor.displayName}</p>
              )}

              <p className="mt-3 text-body-sm text-muted-foreground">
                <Trans>
                  An external memory service for storing and recalling context across chats.
                </Trans>
              </p>
              <ProviderSettingsForm
                key={descriptor.id}
                fields={descriptor.fields}
                busy={busy}
                onSubmit={(draft) =>
                  change.run({
                    kind: "connect",
                    provider: descriptor.id,
                    draft,
                    scope: defaultScope,
                  })
                }
                advancedSettings={
                  <div className="mt-4">
                    <ScopePicker value={defaultScope} disabled={busy} onChange={setDefaultScope} />
                  </div>
                }
              />
            </div>
          ) : (
            <Notice tone="error">
              <Trans>The selected memory provider is not available in this build.</Trans>
            </Notice>
          )}
        </section>
      )}
      {confirmingDisconnect ? (
        <ConfirmDialog
          onCancel={() => setConfirmingDisconnect(false)}
          title={scope === "org" ? "断开企业外接记忆服务？" : t`Disconnect your memory provider?`}
          description={
            scope === "org"
              ? "所有成员将停止使用此服务。本机检索和共享笔记不受影响。"
              : t`Bots in every Space without their own provider stop using it.`
          }
          busy={busy}
          onConfirm={() => change.run({ kind: "disconnect" })}
          confirmLabel={t`Disconnect`}
        />
      ) : null}
    </>
  );
}

function EnterpriseMemory({ onBusyChange }: { onBusyChange?: (busy: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const status = useQuery({
    ...useSpaceQueries().memory.enterpriseStatus.queryOptions(),
    staleTime: 0,
  });
  const health = status.isError ? undefined : status.data;
  return (
    <SettingsCard className="space-y-3">
      <SectionHeading variant="heading">企业内置记忆引擎：已自动启用</SectionHeading>
      <p className="text-body-sm">BM25 防毒检索 + 本机 BGE 中文语义重排，零外部出站 / 免配置</p>
      <p className="text-body-sm text-muted-foreground" role="status">
        {status.isError
          ? "状态获取失败"
          : !health
            ? "正在检查本机服务…"
            : health.rerank === "verified"
              ? "语义重排已验证就绪"
              : health.rerank === "reachable"
                ? "服务可达，待验证调用。暂用 BM25 本地排序"
                : "语义重排不可用，已回落至 BM25 本地排序"}
        {health?.external ? " · 已另外连接第三方记忆服务，外发需授权" : null}
      </p>
      {status.isError || health?.rerank !== "verified" ? (
        <Button variant="ghost" size="sm" onClick={() => void status.refetch()}>
          重新检查
        </Button>
      ) : null}
      {health?.canManage ? (
        <>
          <Button
            aria-expanded={open}
            variant="secondary"
            className="max-w-full whitespace-normal"
            onClick={() => setOpen(!open)}
          >
            高级：外接第三方记忆服务（可选）
          </Button>
          {open ? <MemoryProviderSettings scope="org" onBusyChange={onBusyChange} /> : null}
        </>
      ) : null}
    </SettingsCard>
  );
}
