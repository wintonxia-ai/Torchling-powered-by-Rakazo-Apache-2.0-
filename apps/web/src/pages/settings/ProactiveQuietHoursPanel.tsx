import { useLingui } from "@lingui/react/macro";
import type { ProactiveOrgPolicy, ProactiveSettings } from "@rakazo/core";
import { Button, Field, FieldGroup, FieldLabel, Input, Progress } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Notice } from "../../components/Notice";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitchRow,
} from "../../components/settings/SettingsRows";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { useEnterpriseAdmin } from "../../shell-v3/enterprise-access";
import {
  navigationKey,
  navigationSignal,
  reportNavigationStatus,
  useNavigationAccess,
  verifyAccess,
} from "../../shell-v3/navigation-cache";
import { useLiveRefresh } from "../../stage-a/live/transport";

type Spend = { costCny: number; tokens: number };
type Limits = {
  monthlyProactiveCapCny: number;
  monthlyProactiveTokenCap: number;
  botDailyProactiveCap: number;
};
type Usage = { month: string; user: Spend; org: Spend | null; limits: Limits };
type Resources = {
  settings: ProactiveSettings & Limits;
  "org-policy": ProactiveOrgPolicy;
  usage: Usage;
};
type Edit = "settings" | "org-policy";
type Patch = Partial<ProactiveSettings> | Partial<ProactiveOrgPolicy>;

async function request<K extends keyof Resources>(
  path: K,
  epoch: number,
  signal?: AbortSignal,
  patch?: Patch,
): Promise<Resources[K] | null> {
  const scoped = navigationSignal(signal);
  const response = await fetch(`/api/torchling/proactive/${path}`, {
    signal: scoped,
    cache: "no-store",
    credentials: "same-origin",
    ...(patch && {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),
  });
  scoped?.throwIfAborted();
  if (response.status === 503) return null;
  if (!response.ok) {
    reportNavigationStatus(response.status, epoch);
    throw new Error();
  }
  return response.json();
}

export function ProactiveQuietHoursPanel() {
  const uid = useQueryUserId();
  const admin = useEnterpriseAdmin(uid);
  const access = useNavigationAccess();
  if (!uid || access.blocked || (access.uid && access.uid !== uid)) return null;
  return <Panel key={JSON.stringify([uid, access.sessionEpoch, admin])} uid={uid} admin={admin} />;
}

function Panel({ uid, admin }: { uid: string; admin: boolean }) {
  const { t } = useLingui();
  const scope = navigationKey(uid, null);
  const client = useQueryClient();
  const queryKey = ["torchling", "proactive", uid, scope, admin];
  const [edit, setEdit] = useState<Edit>();
  const query = useQuery({
    ...verifyAccess,
    refetchOnWindowFocus: true,
    queryKey,
    queryFn: async ({ signal }) => {
      const read = <K extends keyof Resources>(path: K) =>
        request(path, scope.sessionEpoch, signal);
      const [settings, policy, usage] = await Promise.all([
        read("settings"),
        read("org-policy"),
        read("usage"),
      ]);
      return settings && policy && usage ? { settings, policy, usage } : null;
    },
  });
  useLiveRefresh(
    () => query.data && query.refetch({ cancelRefetch: false }),
    () => setEdit(undefined),
    "execution",
  );
  const save = useSave({
    save: ({ path, patch }: { path: Edit; patch: Patch }) =>
      request(path, scope.sessionEpoch, undefined, patch),
    stale: [queryKey],
    failed: t`保存失败，请重试`,
    onSaved: (updated) => {
      if (updated === null) client.setQueryData(queryKey, null);
      setEdit(undefined);
    },
  });
  if (query.isError)
    return (
      <Notice tone="error">
        {t`无法加载主动提醒设置`}{" "}
        <Button size="sm" variant="text" onClick={() => void query.refetch()}>{t`重试`}</Button>
      </Notice>
    );
  if (!query.data) return null;
  const { settings, policy, usage } = query.data;
  const canEditPolicy = admin && !!usage.org;
  const active = edit === "org-policy" && !canEditPolicy ? undefined : edit;
  const quiet = settings.quietEnabled
    ? [
        `${time(settings.quietStartMin)} – ${time(settings.quietEndMin)}`,
        settings.quietWeekends && t`周末全天静默`,
      ]
        .filter(Boolean)
        .join("，")
    : t`已关闭`;
  const digest = settings.digestEnabled
    ? `${time(settings.morningDigestMin)} / ${time(settings.eveningDigestMin)}`
    : t`已关闭`;
  return (
    <SettingsGroup
      title={t`勿扰与主动提醒`}
      action={
        !active && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setEdit("settings")}
          >{t`调整个人设置`}</Button>
        )
      }
    >
      {active === "settings" ? null : (
        <>
          <SettingsRow label={t`勿扰时段`} control={quiet} />
          <SettingsRow label={t`早晚报`} control={digest} />
          <SettingsRow
            label={t`每个助手每日主动提醒上限`}
            control={t`${usage.limits.botDailyProactiveCap} 次`}
          />
        </>
      )}
      <SettingsRow
        label={t`个人主动巡检预算`}
        control={usage.month}
        description={t`系统默认每月 10 元、30 万 Token。任一达到上限即暂停主动巡检，不影响正常对话。`}
      >
        <Budget spend={usage.user} limits={usage.limits} />
      </SettingsRow>
      {canEditPolicy && usage.org && (
        <SettingsRow
          label={t`企业主动巡检预算`}
          control={
            !active && (
              <Button
                variant="text"
                size="sm"
                onClick={() => setEdit("org-policy")}
              >{t`调整企业策略`}</Button>
            )
          }
        >
          <Budget spend={usage.org} limits={policy} />
        </SettingsRow>
      )}
      {active && (
        <Editor
          key={active}
          personal={active === "settings"}
          settings={settings}
          policy={policy}
          disabled={save.pending}
          cancel={() => setEdit(undefined)}
          submit={(patch) => save.run({ path: active, patch })}
        />
      )}
    </SettingsGroup>
  );
}

function time(minute: number) {
  return [Math.floor(minute / 60), minute % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

function Budget({
  spend,
  limits,
}: {
  spend: Spend;
  limits: Pick<Limits, "monthlyProactiveCapCny" | "monthlyProactiveTokenCap">;
}) {
  const { t } = useLingui();
  const money = (n: number) =>
    n.toLocaleString("zh-CN", { style: "currency", currency: "CNY", maximumFractionDigits: 4 });
  const tokens = (n: number) => n.toLocaleString("zh-CN");
  return (
    <div className="mt-3 grid gap-3">
      {(
        [
          [t`金额`, spend.costCny, limits.monthlyProactiveCapCny, money],
          ["Token", spend.tokens, limits.monthlyProactiveTokenCap, tokens],
        ] as const
      ).map(([label, used, limit, format]) => {
        const amount = `${format(used)} / ${format(limit)}`;
        return (
          <Progress
            key={label}
            aria-label={label}
            aria-valuetext={amount}
            className="gap-1.5 text-body-sm"
            value={limit === 0 ? 100 : Math.min(100, (used / limit) * 100)}
          >
            <span className="text-muted-foreground">{t`${label}（已用 / 上限）`}</span>
            {used >= limit && <span className="text-warning">{t`已达上限`}</span>}
            <span className="ms-auto tabular-nums">{amount}</span>
          </Progress>
        );
      })}
    </div>
  );
}

type TimeKey = "quietStartMin" | "quietEndMin" | "morningDigestMin" | "eveningDigestMin";
type LimitKey = keyof ProactiveOrgPolicy | "botDailyProactiveCap";

function Editor({
  personal,
  settings,
  policy,
  disabled,
  cancel,
  submit,
}: {
  personal: boolean;
  settings: Resources["settings"];
  policy: ProactiveOrgPolicy;
  disabled: boolean;
  cancel: () => void;
  submit: (patch: Patch) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const [changes, setChanges] = useState<Partial<ProactiveSettings & ProactiveOrgPolicy>>({});
  const current = { ...settings, ...changes };
  const defaults = personal ? { ...policy, ...settings } : { ...settings, ...policy };
  function clock(name: TimeKey, label: string) {
    return (
      <Field>
        <FieldLabel htmlFor={id + name}>{label}</FieldLabel>
        <Input
          id={id + name}
          type="time"
          required
          defaultValue={time(current[name])}
          onChange={(e) =>
            setChanges({
              ...changes,
              [name]: e.target.value ? e.target.valueAsNumber / 60000 : settings[name],
            })
          }
        />
      </Field>
    );
  }
  function number(name: LimitKey, label: string, max: number, step = 1) {
    return (
      <Field>
        <FieldLabel htmlFor={id + name}>{label}</FieldLabel>
        <Input
          id={id + name}
          type="number"
          required
          min={0}
          max={max}
          step={step}
          defaultValue={defaults[name]}
          onChange={(e) => setChanges({ ...changes, [name]: e.target.valueAsNumber })}
        />
      </Field>
    );
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && Object.keys(changes).length) submit(changes);
      }}
    >
      <fieldset disabled={disabled} className="min-w-0">
        {personal && (
          <>
            <SettingsSwitchRow
              label={t`勿扰时段`}
              checked={current.quietEnabled}
              disabled={disabled}
              description={
                current.quietEnabled && current.quietStartMin === current.quietEndMin
                  ? t`起止时间相同，将全天勿扰。紧急拍板仍会提醒。`
                  : t`按你的时区生效，紧急拍板仍会提醒。`
              }
              onCheckedChange={(quietEnabled) => setChanges({ ...changes, quietEnabled })}
            >
              {current.quietEnabled && (
                <FieldGroup className="mt-2 grid grid-cols-2 gap-3">
                  {clock("quietStartMin", t`开始勿扰`)}
                  {clock("quietEndMin", t`结束勿扰`)}
                </FieldGroup>
              )}
            </SettingsSwitchRow>
            {current.quietEnabled && (
              <SettingsSwitchRow
                label={t`周末全天静默`}
                checked={current.quietWeekends}
                disabled={disabled}
                onCheckedChange={(quietWeekends) => setChanges({ ...changes, quietWeekends })}
              />
            )}
            <SettingsSwitchRow
              label={t`早晚报`}
              checked={current.digestEnabled}
              disabled={disabled}
              onCheckedChange={(digestEnabled) => setChanges({ ...changes, digestEnabled })}
            >
              {current.digestEnabled && (
                <FieldGroup className="mt-2 grid grid-cols-2 gap-3">
                  {clock("morningDigestMin", t`早报时间`)}
                  {clock("eveningDigestMin", t`晚报时间`)}
                </FieldGroup>
              )}
            </SettingsSwitchRow>
          </>
        )}
        <SettingsRow
          label={personal ? t`个人上限` : t`企业策略`}
          description={
            personal
              ? t`企业每人每月最多 ${policy.defaultUserMonthlyCapCny} 元、${policy.defaultUserMonthlyTokenCap.toLocaleString("zh-CN")} Token，每个助手每天最多提醒 ${policy.defaultBotDailyCap} 次。`
              : t`单人上限也适用于已有成员。`
          }
        >
          <FieldGroup className="mt-3 grid gap-3 sm:grid-cols-2">
            {number(
              "monthlyProactiveCapCny",
              personal ? t`个人每月金额（元）` : t`企业每月金额（元）`,
              personal ? policy.defaultUserMonthlyCapCny : 99_999_999.9999,
              0.0001,
            )}
            {number(
              "monthlyProactiveTokenCap",
              personal ? t`个人每月 Token` : t`企业每月 Token`,
              personal ? policy.defaultUserMonthlyTokenCap : Number.MAX_SAFE_INTEGER,
            )}
            {personal ? (
              number("botDailyProactiveCap", t`每个助手每日主动提醒次数`, policy.defaultBotDailyCap)
            ) : (
              <>
                {number(
                  "defaultUserMonthlyCapCny",
                  t`每人每月金额上限（元）`,
                  99_999_999.9999,
                  0.0001,
                )}
                {number(
                  "defaultUserMonthlyTokenCap",
                  t`每人每月 Token 上限`,
                  Number.MAX_SAFE_INTEGER,
                )}
                {number("defaultBotDailyCap", t`每个助手每日主动提醒上限`, 10)}
              </>
            )}
          </FieldGroup>
        </SettingsRow>
        <div className="flex justify-end gap-2 px-4 pb-3">
          <Button type="button" variant="ghost" onClick={cancel}>{t`取消`}</Button>
          <Button type="submit" disabled={disabled || !Object.keys(changes).length}>
            {personal ? t`保存个人设置` : t`保存企业策略`}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
