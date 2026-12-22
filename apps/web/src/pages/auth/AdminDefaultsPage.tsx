import { Trans, useLingui } from "@lingui/react/macro";
import { Badge, Button, buttonVariants, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { ComputerProviderSettings } from "../../components/computers/ComputerProviderSettings";
import { ErrorNotice } from "../../components/ErrorNotice";
import { PageLoading } from "../../components/PageLoading";
import { SettingsCard, SettingsGroup, SettingsRow } from "../../components/settings/SettingsRows";
import { WindowChrome } from "../../components/WindowChrome";
import { useSpaceQueries } from "../../lib/query/query";
import { errorDetails } from "../../lib/query/user-error";
import { Forbidden } from "../../shell-v3/Forbidden";
import { DeploymentModelSettings } from "../model-settings/deployment-model-settings";

/** What everyone on this server gets until they choose their own. */
export function AdminDefaultsPage({ surface }: { surface?: "dialog" | "embedded" } = {}) {
  const { t } = useLingui();
  const me = useQuery(useSpaceQueries().me.queryOptions());
  if (surface === "embedded" && !me.data?.isAdmin) return null;
  if (me.isPending) return <PageLoading />;
  // A failed access check shows its error with Retry, as /admin does, rather than leaving.
  if (me.data && !me.data.isAdmin) return <Forbidden />;
  return (
    <div
      className={
        surface === "embedded"
          ? "min-w-0 bg-background text-foreground"
          : "flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground"
      }
    >
      {surface !== "embedded" && (
        <>
          <WindowChrome />
          <header className="flex items-center gap-3 border-b px-4 py-3">
            <Link
              to="/admin"
              className={buttonVariants({ variant: "ghost", size: "icon" })}
              aria-label={t`Back`}
            >
              <ChevronLeft className="rtl:rotate-180" />
            </Link>
            <SectionHeading as="h2" aria-level={1} className="flex-1">
              <Trans>Server defaults</Trans>
            </SectionHeading>
          </header>
        </>
      )}
      <main className={surface === "embedded" ? undefined : "min-h-0 flex-1 overflow-y-auto"}>
        <div
          className={
            surface === "embedded"
              ? "@container mx-auto w-full max-w-5xl px-4 pb-6 sm:px-6"
              : "@container mx-auto flex min-h-full w-full max-w-5xl flex-col p-4 sm:p-6"
          }
        >
          {me.isError ? (
            <ErrorNotice error={errorDetails(me.error, t`Could not check admin access`)}>
              <Button
                variant="outline"
                size="sm"
                disabled={me.isFetching}
                onClick={() => void me.refetch()}
              >
                <Trans>Retry</Trans>
              </Button>
            </ErrorNotice>
          ) : (
            <Defaults
              embedded={surface === "embedded"}
              computer={!!me.data?.computerSettingsEnabled}
            />
          )}
        </div>
      </main>
    </div>
  );
}

function Defaults({ computer, embedded }: { computer: boolean; embedded: boolean }) {
  const read = useQuery(useSpaceQueries().models.deployment.get.queryOptions());
  const config = read.data;
  const provider = config?.providers.find((entry) => entry.id === config.provider);
  const model = provider?.models.find((entry) => entry.id === config?.modelId);
  const current = read.isError
    ? "读取失败"
    : !config
      ? "读取中…"
      : !config.provider
        ? "服务器默认"
        : (model?.label ?? "当前模型不可用");
  return (
    <div className={embedded ? "space-y-5" : "my-auto space-y-5 py-4 @3xl:py-8"}>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <SectionHeading as="h2" variant="heading">
            智能体默认设置
          </SectionHeading>
          <Badge variant="jade">管理员</Badge>
        </div>
        <p className="text-body text-muted-foreground">配置企业智能路由使用的默认服务和模型。</p>
      </header>
      <div className="grid gap-5 rounded-2xl border bg-muted/50 p-3 sm:p-5 @3xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <SettingsCard className="flex flex-1 flex-col gap-5 sm:p-6 [&_section]:mb-0 [&_form]:mt-5 [&_form]:gap-5">
            <DeploymentModelSettings enterprise={embedded} />
            {read.isPending && <p role="status">正在读取模型配置…</p>}
            {read.isError && (
              <Button
                disabled={read.isFetching}
                variant="outline"
                onClick={() => void read.refetch()}
              >
                重试
              </Button>
            )}
            {config && !config.providers.length && !config.keySaved && (
              <p role="status">暂无可选提供商，请先检查服务器的模型连接。</p>
            )}
            {config && (
              <p className="mt-auto border-t pt-4 text-body-sm leading-relaxed text-muted-foreground">
                {config.provider
                  ? "切换提供商后，请确认模型和连接凭据再保存。"
                  : "选择“默认”时，模型由服务器配置决定。"}
              </p>
            )}
          </SettingsCard>
          {computer && (
            <SettingsCard>
              <section data-testid="deployment-computer-settings" className="space-y-3">
                <SectionHeading>
                  {embedded ? "智能体运行环境" : <Trans>Bot computers</Trans>}
                </SectionHeading>
                <p className="text-body-sm text-muted-foreground">
                  为智能体选择运行任务时使用的电脑提供商。
                </p>
                <ComputerProviderSettings scope="deployment" />
              </section>
            </SettingsCard>
          )}
        </div>
        <SettingsGroup title="当前配置" className="min-w-0 self-start">
          <SettingsRow
            label="默认模型"
            description={provider?.name}
            control={
              <span className="wrap-anywhere text-body font-medium text-tone-jade">{current}</span>
            }
          />
          <SettingsRow label="适用范围" description="作用于使用企业默认配置的会话。" />
          <SettingsRow label="访问权限" description="切换默认模型不会授予新的访问权限。" />
          <SettingsRow
            label="智能体运行环境"
            description={computer ? "可单独设置任务运行环境。" : "服务器未开放电脑提供商设置。"}
            control={
              <Badge variant={computer ? "sky" : "secondary"}>
                {computer ? "已开放" : "未开放"}
              </Badge>
            }
          />
        </SettingsGroup>
      </div>
    </div>
  );
}
