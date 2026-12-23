import { Trans, useLingui } from "@lingui/react/macro";
import type { UsageBreakdownBot, UsageDateRange } from "@rakazo/contracts";
import {
  usageBotLabel,
  usageFormatters,
  usageModelCatalog,
  usageModelKey,
  usageModelLabels,
} from "@rakazo/core/usage-model-labels";
import {
  Empty,
  Field,
  FieldLabel,
  OptionSelect,
  SectionHeading,
  Spinner,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { RefObject } from "react";
import { useEffect, useMemo, useState } from "react";
import { useOwnSpaces } from "../../components/integrations/space-availability";
import { Notice } from "../../components/Notice";
import { SettingsCard } from "../../components/settings/SettingsRows";
import { useSpaceQueries } from "../../lib/query/query";
import { currency } from "../auth/AccountUsage";

export function UsageSettingsPanel({
  fixedSpaceId,
  panelRef,
  cnyRate,
}: {
  fixedSpaceId?: string;
  panelRef?: RefObject<HTMLDivElement | null>;
  cnyRate?: number;
}) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const [range, setRange] = useState<UsageDateRange>("30d");
  // Usage is the account's; a Space is picked only to break it down.
  const spaces = useOwnSpaces();
  const [selectedSpace, setSelectedSpace] = useState<string | null>(null);
  // A Space left while this is open goes back to all of them.
  const spaceId =
    fixedSpaceId ??
    (spaces.length > 1 && spaces.some((space) => space.id === selectedSpace)
      ? selectedSpace
      : null);
  const [selectedBot, setSelectedBot] = useState<UsageBreakdownBot | null>(null);
  const [selectedModel, setSelectedModel] = useState<{ key: string; label: string } | null>(null);
  const botId = selectedBot?.id ?? "all";
  const modelKey = selectedModel?.key ?? "all";

  const input = {
    range,
    ...(spaceId ? { spaceId } : {}),
    ...(botId !== "all" ? { botId } : {}),
    ...(modelKey !== "all"
      ? (([provider, model]) => ({ provider, model }))(JSON.parse(modelKey) as [string, string])
      : {}),
  };

  const { data, isError, isPlaceholderData } = useQuery({
    ...queries.usage.breakdown.queryOptions({ input }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  const catalogQuery = useQuery(queries.models.list.queryOptions());
  const { data: media } = useQuery({
    ...queries.models.media.queryOptions({ input: {} }),
    enabled: !fixedSpaceId,
  });
  const catalog = useMemo(
    () => usageModelCatalog(catalogQuery.data, media),
    [catalogQuery.data, media],
  );
  const fallbackLabel =
    catalogQuery.data !== undefined
      ? t`Unlisted model`
      : catalogQuery.isError
        ? t`Model name unavailable`
        : t`Loading model name…`;

  const {
    count: number,
    cost: usdCost,
    date: dayLabel,
  } = usageFormatters(i18n.locale, data?.overTimeUnit ?? "day");

  const cost = (value: number | null | undefined) =>
    cnyRate === undefined ? usdCost(value) : value == null ? "—" : currency.format(value * cnyRate);

  const ranges: { id: UsageDateRange; label: string }[] = [
    { id: "today", label: t`Today` },
    { id: "7d", label: t`7 days` },
    { id: "30d", label: t`30 days` },
    { id: "all", label: t`All time` },
  ];

  // The lists keep the previous result while the next one loads; the numbers never do, nor after a failed read.
  const fresh = isPlaceholderData || isError ? undefined : data;
  const bots = data?.bots ?? (selectedBot ? [selectedBot] : []);
  const models = fresh?.models ?? [];
  const routines = fresh?.routines?.some((row) => row.id) ? fresh.routines : [];
  const overTime = fresh?.overTime ?? [];
  const totals = fresh?.totals;
  const modelLabels = usageModelLabels(
    data?.modelOptions ?? [],
    catalog,
    fallbackLabel,
    import.meta.env.VITE_TORCHLING_V3 === "1",
  );
  const modelOptions = data ? modelLabels.options : selectedModel ? [selectedModel] : [];

  // A new date range can drop the selected bot or model from the lists: go back to all.
  useEffect(() => {
    if (!data || isPlaceholderData) return;
    if (botId !== "all" && !data.bots.some((b) => b.id === botId)) setSelectedBot(null);
    if (modelKey !== "all" && !modelOptions.some((m) => m.key === modelKey)) setSelectedModel(null);
  }, [data, isPlaceholderData, botId, modelKey, modelOptions]);

  const maxTokens = Math.max(1, ...overTime.map((p) => p.totalTokens ?? 0));
  const every = overTime.length <= 8;
  const axisPoints = every ? overTime : [overTime.at(0), overTime.at(-1)].filter((p) => p != null);

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      data-testid="usage-settings"
      className="@container min-w-0 space-y-5 outline-none"
    >
      <p className="text-body-sm text-muted-foreground">
        个人美元估算
        {cnyRate !== undefined && <>（按 1 USD = {cnyRate} CNY 折算，仅影响本页显示）</>}
      </p>
      <SettingsCard className="flex flex-wrap items-end gap-3">
        {!fixedSpaceId && spaces.length > 1 ? (
          <Field className="min-w-[180px] flex-1">
            <FieldLabel>
              <Trans>Space</Trans>
            </FieldLabel>
            <OptionSelect
              value={spaceId ?? "all"}
              onValueChange={(id) => {
                setSelectedSpace(id === "all" ? null : id);
                setSelectedBot(null);
              }}
              aria-label={t`Space`}
              className="w-full"
              options={[
                { value: "all", label: t`All Spaces` },
                ...spaces.map((space) => ({ value: space.id, label: space.name })),
              ]}
            />
          </Field>
        ) : null}
        <Field className="min-w-[180px] flex-1">
          <FieldLabel>
            <Trans>Bot</Trans>
          </FieldLabel>
          <OptionSelect
            value={botId}
            onValueChange={(id) => setSelectedBot(bots.find((bot) => bot.id === id) ?? null)}
            aria-label={t`Bot`}
            className="w-full"
            options={[
              { value: "all", label: t`All bots` },
              ...bots.map((bot) => ({
                value: bot.id,
                label: usageBotLabel(bot, t`Deleted bot`, (name) => t`${name} (deleted)`),
              })),
            ]}
          />
        </Field>
        <Field className="min-w-[180px] flex-1">
          <FieldLabel>
            <Trans>Model</Trans>
          </FieldLabel>
          <OptionSelect
            value={modelKey}
            onValueChange={(key) =>
              setSelectedModel(modelOptions.find((model) => model.key === key) ?? null)
            }
            aria-label={t`Model`}
            className="w-full"
            options={[
              { value: "all", label: t`All models` },
              ...modelOptions.map((m) => ({ value: m.key, label: m.label })),
            ]}
          />
        </Field>
        <Field className="min-w-[220px]">
          <FieldLabel>
            <Trans>Date range</Trans>
          </FieldLabel>
          <ToggleGroup
            aria-label={t`Date range`}
            value={[range]}
            onValueChange={([next]) => {
              if (next) setRange(next as UsageDateRange);
            }}
            spacing={1}
            variant="segmented"
            className="grid grid-cols-4"
          >
            {ranges.map((r) => (
              <ToggleGroupItem key={r.id} value={r.id}>
                {r.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
      </SettingsCard>

      <dl className="grid grid-cols-1 gap-3 @md:grid-cols-3">
        {[
          { label: t`Runs`, value: number(totals?.runs) },
          {
            label: t`模型用量`,
            value: `${number(totals?.totalTokens)}${totals?.tokensPartial ? "+" : ""}`,
          },
          { label: t`Cost`, value: cost(totals?.costUsd) },
        ].map((stat) => (
          <SettingsCard key={stat.label} className="py-3">
            <dt className="text-body-sm text-muted-foreground">{stat.label}</dt>
            <dd className="mt-2 wrap-anywhere text-heading2 font-semibold tabular-nums text-tone-jade">
              {stat.value}
            </dd>
          </SettingsCard>
        ))}
      </dl>
      <details>
        <summary className="cursor-pointer text-body-sm font-medium">{t`高级详情`}</summary>
        <p className="text-body-sm text-muted-foreground">
          {range === "all" ? "全量历史" : "所选时段"}内，Token 总计按当前筛选范围汇总。+
          表示部分数据缺失。明细仅展示可核实的分项，缺少输入或输出记录时显示
          —，不能据此反推总量。预留、核销与释放按运行估算，费用未上报时不代表零支出。
        </p>
      </details>

      {overTime.length > 0 ? (
        <SettingsCard className="py-3">
          <SectionHeading variant="label" className="mb-3">
            <Trans>Usage over time</Trans>
          </SectionHeading>
          <div data-testid="usage-bars" className="flex h-24 items-end gap-1">
            {overTime.map((point) => {
              const unknown = point.totalTokens == null;
              const value = point.totalTokens ?? 0;
              const height = unknown
                ? 100
                : value === 0
                  ? 0
                  : Math.max(4, Math.round((value / maxTokens) * 100));
              const label = t`${dayLabel(point.date)}，模型用量 ${number(point.totalTokens)}，费用 ${cost(point.costUsd)}`;
              return (
                <Tooltip key={point.date}>
                  <TooltipTrigger
                    aria-label={label}
                    className="flex h-full min-w-0 flex-1 items-end rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span
                      className={`w-full rounded-sm ${unknown ? "bg-muted" : "bg-tone-jade/80"}`}
                      style={{ height: `${height}%` }}
                    />
                  </TooltipTrigger>
                  <TooltipContent>{label}</TooltipContent>
                </Tooltip>
              );
            })}
          </div>
          <div
            data-testid="usage-axis"
            aria-hidden="true"
            className={`mt-1 flex text-caption text-muted-foreground ${every ? "gap-1" : "justify-between"}`}
          >
            {axisPoints.map((point, index) => (
              <span
                key={point.date}
                className={
                  every
                    ? "min-w-0 flex-1 truncate text-center"
                    : `whitespace-nowrap ${index === 0 ? "text-start" : "text-end"}`
                }
              >
                {dayLabel(point.date)}
              </span>
            ))}
          </div>
        </SettingsCard>
      ) : null}

      {models.length > 0 ? (
        <SettingsCard className="px-2 py-0">
          <Table className="text-body">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="text-muted-foreground">
                  <Trans>Model</Trans>
                </TableHead>
                <TableHead className="text-right text-muted-foreground">
                  <Trans>Calls</Trans>
                </TableHead>
                <TableHead className="text-right text-muted-foreground">
                  <Trans>Input</Trans>
                </TableHead>
                <TableHead className="text-right text-muted-foreground">
                  <Trans>Cached</Trans>
                </TableHead>
                <TableHead className="text-right text-muted-foreground">
                  <Trans>Output</Trans>
                </TableHead>
                <TableHead className="text-right text-muted-foreground">
                  <Trans>Cost</Trans>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {models.map((row, index) => {
                const display = modelLabels.byKey.get(usageModelKey(row));
                const { modelLabel, providerLabel } = modelLabels.labelsFor(row);
                return (
                  <TableRow key={`${row.provider}:${row.model}`} className="hover:bg-transparent">
                    <TableCell>
                      <div className="text-foreground">
                        {import.meta.env.VITE_TORCHLING_V3 === "1" ? (
                          <>
                            <span className="me-2 text-muted-foreground">{index + 1}.</span>
                            {display?.name ?? modelLabel}
                          </>
                        ) : (
                          (display?.label ?? modelLabel)
                        )}
                      </div>
                      {(display ? display.providerLabel : providerLabel) && (
                        <div className="text-label text-muted-foreground">
                          {display ? display.providerLabel : providerLabel}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {number(row.modelCalls)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {number(row.inputTokens)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {number(row.cachedTokens)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {number(row.outputTokens)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{cost(row.costUsd)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </SettingsCard>
      ) : isError ? (
        <Notice tone="error">
          <Trans>Could not load usage.</Trans>
        </Notice>
      ) : !fresh ? (
        <Spinner aria-label={t`Loading usage…`} />
      ) : (
        <Empty role="status" className="text-body text-muted-foreground">
          <Trans>No usage for this selection.</Trans>
        </Empty>
      )}

      {routines.length > 0 ? (
        <SettingsCard className="px-2 py-0">
          <Table className="text-body">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="text-muted-foreground">
                  <Trans>Routine</Trans>
                </TableHead>
                <TableHead className="text-right text-muted-foreground">
                  <Trans>Runs</Trans>
                </TableHead>
                <TableHead className="text-right text-muted-foreground">
                  <Trans>模型用量</Trans>
                </TableHead>
                <TableHead className="text-right text-muted-foreground">
                  <Trans>Cost</Trans>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {routines.map((row) => (
                <TableRow key={row.id ?? "none"} className="hover:bg-transparent">
                  <TableCell>
                    <div className="text-foreground">
                      {row.id ? row.name : <Trans>Chats and other work</Trans>}
                    </div>
                    {row.botName ? (
                      <div className="text-label text-muted-foreground">{row.botName}</div>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{number(row.runs)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {number(row.totalTokens)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{cost(row.costUsd)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SettingsCard>
      ) : null}
    </div>
  );
}
