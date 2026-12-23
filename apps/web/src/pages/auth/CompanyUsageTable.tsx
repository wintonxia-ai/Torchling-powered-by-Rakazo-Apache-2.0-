import { Button, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import type { RefObject } from "react";
import { Fragment, useEffect, useState } from "react";
import { UsageSettingsPanel } from "../settings/UsageSettingsPanel";
import type { UsageRow } from "./AccountUsage";
import { callLabels, currency, DEFAULT_CNY_PER_USD, usageTotals } from "./AccountUsage";

type Member = { id: string; name: string; email: string };
type Report = {
  people: Member[];
  rows: UsageRow[];
  enterprise: boolean;
  self: string;
  referencePeriod?: { start: string; end: string };
};
const ranges = [
  { value: "today", label: "今天" },
  { value: "7d", label: "近 7 天" },
  { value: "30d", label: "近 30 天" },
  { value: "all", label: "全部时间" },
];

function Figures({ rows, rate }: { rows: UsageRow[]; rate: number }) {
  const t = usageTotals(rows, rate);
  return (
    <>
      <td>{t.calls.toLocaleString("zh-CN")}</td>
      <td>{t.tokens.toLocaleString("zh-CN")}</td>
      <td>
        {t.calls > 0 && t.calls === t.pending ? "—" : currency.format(t.cny)}
        {t.missingUsage > 0 && <small className="block">{t.missingUsage} 笔用量未回传</small>}
        {t.missingRate > 0 && <small className="block">{t.missingRate} 笔待补单价</small>}
        {t.inconsistentUsage > 0 && (
          <small className="block">{t.inconsistentUsage} 笔用量不一致</small>
        )}
        {t.pending > t.missingUsage + t.missingRate + t.inconsistentUsage && (
          <small className="block">{t.pending} 笔待计价</small>
        )}
      </td>
    </>
  );
}

export function CompanyUsageTable({
  enterpriseOnly = false,
  organizationId,
  panelRef,
}: {
  enterpriseOnly?: boolean;
  organizationId?: string;
  panelRef?: RefObject<HTMLDivElement | null>;
}) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [expanded, setExpanded] = useState("");
  const [member, setMember] = useState("");
  const [range, setRange] = useState("all");
  const [rate, setRate] = useState(DEFAULT_CNY_PER_USD);
  const [draft, setDraft] = useState(String(DEFAULT_CNY_PER_USD));
  useEffect(() => {
    const ac = new AbortController();
    setError("");
    setReport(null);
    const params = new URLSearchParams({
      view: enterpriseOnly ? "enterpriseUsage" : "usageReport",
      ...(organizationId ? { organization: organizationId } : {}),
      range,
    });
    fetch(`/api/v1/torchling/workspaces?${params}`, { signal: ac.signal, cache: "no-store" })
      .then(async (r) => {
        if (!r.ok)
          throw Error(r.status === 403 ? "当前账号无权查看该企业的用量" : "读取用量失败，请重试");
        const data: Report = await r.json();
        if (enterpriseOnly && data.enterprise !== true)
          throw Error("未能确认企业范围，已停止显示用量");
        if (!data.self || !Array.isArray(data.people) || !Array.isArray(data.rows))
          throw Error("用量服务未返回完整记录，请重试");
        if (ac.signal.aborted) return;
        setReport(data);
        if (!data.enterprise) setMember("");
        else
          setMember((id) =>
            data.people.some((p) => p.id === id) || data.rows.some((r) => r.uid === id) ? id : "",
          );
      })
      .catch((e) => {
        if (!ac.signal.aborted)
          setError(e instanceof SyntaxError ? "无法读取用量记录，请重试" : e.message);
      });
    return () => ac.abort();
  }, [version, organizationId, range, enterpriseOnly]);
  const groups = new Map<string, UsageRow[]>();
  for (const row of report?.rows ?? []) {
    const items = groups.get(row.uid) ?? [];
    items.push(row);
    groups.set(row.uid, items);
  }
  const members = new Map((report?.people ?? []).map((p) => [p.id, p]));
  if (report && !report.enterprise)
    members.set(report.self, { id: report.self, name: "我的账户", email: "" });
  for (const id of groups.keys())
    if (!members.has(id)) members.set(id, { id, name: "历史账户", email: "" });
  const people = [...members.values()];
  const totals = usageTotals(report?.rows ?? [], rate);
  const hasUsd = totals.usdCalls > 0;
  const figures = (rows: UsageRow[]) => <Figures rows={rows} rate={rate} />;
  return (
    <div ref={panelRef} tabIndex={-1} className="space-y-5 outline-none">
      <div className="flex items-center justify-between">
        <SectionHeading as="h2" variant="heading">
          {enterpriseOnly || report?.enterprise ? "企业用量" : "用量记录"}
        </SectionHeading>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setReport(null);
            setVersion((v) => v + 1);
          }}
        >
          刷新
        </Button>
      </div>
      {report ? (
        <>
          <div className="flex flex-wrap gap-3">
            {report.enterprise && (
              <div className="min-w-0 flex-auto space-y-1">
                <div className="text-body-sm text-muted-foreground">用户</div>
                <OptionSelect
                  aria-label="用户"
                  className="w-full"
                  value={member || "all"}
                  onValueChange={(id) => {
                    setMember(id === "all" ? "" : id);
                    setExpanded("");
                  }}
                  options={[
                    { value: "all", label: "全部用户" },
                    ...people.map((p) => ({
                      value: p.id,
                      label:
                        p.name && p.email
                          ? `${p.name}（${p.email}）`
                          : p.name || p.email || "历史账户",
                    })),
                  ]}
                />
              </div>
            )}
            <div className="min-w-36 space-y-1">
              <div className="text-body-sm text-muted-foreground">日期范围（北京时间）</div>
              <OptionSelect
                aria-label="日期范围"
                className="w-full"
                value={range}
                options={ranges}
                onValueChange={(id) => {
                  if (id !== range) {
                    setReport(null);
                    setRange(id);
                  }
                }}
              />
            </div>
          </div>
          <div className="overflow-x-auto rounded-xl border px-4">
            <table className="w-full text-left text-body-sm tabular-nums [&_td]:border-b [&_td]:py-3 [&_th]:py-3 [&_td]:pr-3">
              <thead className="text-muted-foreground">
                <tr>
                  <th>账户 / 模型</th>
                  <th>调用次数</th>
                  <th>Token</th>
                  <th>费用估算（CNY）</th>
                </tr>
              </thead>
              <tbody>
                {report.enterprise && (
                  <tr className="font-semibold">
                    <td>企业总量</td>
                    {figures(report.rows)}
                  </tr>
                )}
                {people
                  .filter((p) => !member || member === p.id)
                  .map((p) => {
                    const rows = groups.get(p.id) ?? [];
                    const open =
                      expanded === p.id || (!expanded && (!!member || !report.enterprise));
                    return (
                      <Fragment key={p.id}>
                        <tr>
                          <td>
                            <button
                              type="button"
                              aria-expanded={open}
                              className="text-left hover:underline"
                              onClick={() => setExpanded(open ? "-" : p.id)}
                            >
                              {open ? "▾" : "▸"} {p.name || p.email || "历史账户"}
                              {report.enterprise && p.name && p.email && (
                                <span className="block text-caption text-muted-foreground">
                                  {p.email}
                                </span>
                              )}
                            </button>
                          </td>
                          {figures(rows)}
                        </tr>
                        {open &&
                          (rows.length ? (
                            rows.map((r) => (
                              <tr
                                className="text-muted-foreground"
                                key={JSON.stringify([r.family, r.model])}
                              >
                                <td className="pl-3">
                                  {r.family}
                                  <span className="ms-2 text-muted-foreground">{r.model}</span>
                                  <small className="block">
                                    {(Object.keys(callLabels) as (keyof typeof callLabels)[])
                                      .filter((key) => r[key] > 0)
                                      .map((key) => `${callLabels[key]} ${r[key]} 笔`)
                                      .join(" · ")}
                                  </small>
                                </td>
                                {figures([r])}
                              </tr>
                            ))
                          ) : (
                            <tr>
                              <td colSpan={4}>暂无调用</td>
                            </tr>
                          ))}
                      </Fragment>
                    );
                  })}
              </tbody>
            </table>
          </div>
          <div className="space-y-1 text-body-sm text-muted-foreground">
            {report.enterprise && <p>企业总量包含全部用户。展开账户可查看模型及单价来源。</p>}
            {hasUsd ? (
              <>
                <p>
                  国产模型按各模型官方人民币单价直算；仅海外美元模型按 1 USD = {rate} CNY
                  折算（仅影响本页显示）
                </p>
                <label>
                  美元折算汇率（可调整）{" "}
                  <input
                    className="w-20 rounded border bg-background px-2 py-1 text-foreground"
                    aria-label="美元折算汇率"
                    type="number"
                    min="0.0001"
                    max="100"
                    step="any"
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (e.target.validity.valid && e.target.valueAsNumber > 0)
                        setRate(e.target.valueAsNumber);
                    }}
                    onBlur={() => setDraft(String(rate))}
                  />{" "}
                </label>
              </>
            ) : (
              <p>国产模型按各模型官方人民币单价直算（当前周期无海外美元模型调用）</p>
            )}
            {totals.calls > 0 && (
              <p>
                人民币直算 {totals.cnyCalls} 笔{hasUsd && ` · 美元折算 ${totals.usdCalls} 笔`}
                。优先采用账单快照和企业自定义单价。{totals.pending > 0 && "未计价记录不计入费用。"}
              </p>
            )}
            {report.referencePeriod && (
              <p>
                内置参考价适用期为北京时间 {report.referencePeriod.start} 至{" "}
                {report.referencePeriod.end}（不含结束日），期外未配置单价的国产模型标为待补单价。
              </p>
            )}
          </div>
          {!enterpriseOnly && !report.enterprise && (!member || member === report.self) && (
            <details className="border-t pt-4">
              <summary className="cursor-pointer font-medium">我的空间与 Bot 明细</summary>
              <p className="my-3 text-body-sm text-muted-foreground">
                以下为本人可访问空间的运行记录，单独筛选日期，费用按原始美元记录折算。
              </p>
              <UsageSettingsPanel cnyRate={rate} />
            </details>
          )}
        </>
      ) : (
        <p role="status">{error || "正在读取用量记录…"}</p>
      )}
    </div>
  );
}
