import { Button, Field, FieldLabel, Input, Textarea } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { z } from "zod";
import { Notice } from "../../components/Notice";
import { SettingsGroup } from "../../components/settings/SettingsRows";
import { useQueryUserId } from "../../lib/query/query";

const path = "/api/v1/torchling/enterprise-standards";
const response = z.object({
  publication: z
    .object({
      version: z.string(),
      revision: z.number().int().positive(),
      content: z.string(),
      publisher: z.string(),
      publishedAt: z.string().datetime({ offset: true }),
    })
    .nullable(),
});
type Publication = NonNullable<z.infer<typeof response>["publication"]>;
type Draft = { version: string; content: string; baseRevision: number };
type Scope = { spaceId?: string };

async function request(spaceId?: string, revision?: number, draft?: Draft, signal?: AbortSignal) {
  const url = new URL(path, window.location.origin);
  if (revision !== undefined) url.searchParams.set("revision", String(revision));
  const headers = new Headers();
  if (spaceId) headers.set("x-rakazo-space-id", spaceId);
  if (draft) headers.set("content-type", "application/json");
  const result = await fetch(url, {
    method: draft ? "POST" : "GET",
    headers,
    credentials: "same-origin",
    body: draft ? JSON.stringify(draft) : undefined,
    cache: "no-store",
    signal,
  });
  const json: unknown = await result.json().catch(() => null);
  if (!result.ok) {
    const details = z.object({ error: z.string() }).safeParse(json);
    throw new Error(details.success ? details.data.error : "暂时无法访问企业规范，请重试。");
  }
  const parsed = response.safeParse(json);
  if (!parsed.success) throw new Error("当前服务没有返回企业规范。");
  return parsed.data.publication;
}

function useVersion(spaceId?: string, revision?: number) {
  const userId = useQueryUserId();
  return useQuery({
    queryKey: ["enterprise-standards", userId, spaceId ?? null, revision ?? "current"],
    queryFn: ({ signal }) => request(spaceId, revision, undefined, signal),
    refetchOnMount: "always",
    retry: false,
  });
}

function VersionBody({ item }: { item: Publication }) {
  return (
    <details>
      <summary className="w-fit cursor-pointer rounded text-body-sm font-medium">
        查看规范正文
      </summary>
      <div className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted px-3 py-2 text-body-sm text-foreground">
        {item.content}
      </div>
    </details>
  );
}

function VersionInfo({ item }: { item: Publication }) {
  const timestamp = new Date(item.publishedAt).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour12: false,
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div className="space-y-2 px-4 py-3">
      <p className="break-words font-medium">{item.version}</p>
      <p className="text-caption text-muted-foreground">
        {item.publisher} 发布于 <time dateTime={item.publishedAt}>{timestamp}</time>（北京时间）
      </p>
      <VersionBody item={item} />
    </div>
  );
}

function ReadError({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <div className="flex items-center gap-2 text-body-sm" role="alert">
      {error.message}
      <Button type="button" size="xs" variant="ghost" onClick={retry}>
        重试
      </Button>
    </div>
  );
}

export function BotEnterpriseStandard({ spaceId }: Scope) {
  const current = useVersion(spaceId);
  if (current.isError)
    return <ReadError error={current.error} retry={() => void current.refetch()} />;
  if (current.isPending) return <>正在读取企业规范…</>;
  if (!current.data) return <>本企业尚未在本机发布规范。</>;
  return (
    <div className="space-y-1">
      <p>当前发布版本 · {current.data.version}</p>
      <VersionBody item={current.data} />
      <p className="text-caption">适用于私人和公共 Bot。单次任务加载的版本尚无执行回执。</p>
    </div>
  );
}

function History({ spaceId, latest }: Scope & { latest: number }) {
  const [revision, setRevision] = useState(latest - 1);
  const historical = useVersion(spaceId, revision);
  return (
    <SettingsGroup title="历史版本">
      {historical.isError ? (
        <div className="p-4">
          <ReadError error={historical.error} retry={() => void historical.refetch()} />
        </div>
      ) : historical.data ? (
        <VersionInfo item={historical.data} />
      ) : (
        <p className="p-4">正在读取版本…</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
        <span className="text-caption text-muted-foreground">
          第 {revision} 次发布，共 {latest - 1} 个历史版本
        </span>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={revision <= 1}
            onClick={() => setRevision(revision - 1)}
          >
            更早一版
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={revision >= latest - 1}
            onClick={() => setRevision(revision + 1)}
          >
            更近一版
          </Button>
        </div>
      </div>
    </SettingsGroup>
  );
}

export function EnterpriseStandardsSettings({ spaceId }: Scope) {
  const current = useVersion(spaceId);
  const userId = useQueryUserId();
  const queryClient = useQueryClient();
  const [version, setVersion] = useState("");
  const [content, setContent] = useState("");
  const [base, setBase] = useState<number | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const inputId = useId();
  const latest = current.data?.revision ?? 0;
  const changed = base !== null && base !== latest;
  const publish = useMutation({
    mutationFn: async (draft: Draft) => {
      const receipt = await request(spaceId, undefined, draft);
      if (!receipt) throw new Error("未收到发布回执，请重试。");
      return receipt;
    },
    onSuccess: () => {
      setVersion("");
      setContent("");
      setBase(null);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["enterprise-standards", userId] }),
  });
  function editing() {
    if (base === null) setBase(latest);
    if (!publish.isIdle) publish.reset();
  }
  return (
    <div className="space-y-6" data-testid="enterprise-standards-settings">
      <p className="text-body-sm text-muted-foreground">
        本机试发布后，成员可在私人和公共 Bot 的档案中查看当前规范。正式发布按企业批准流程办理。
      </p>
      <SettingsGroup
        title="当前版本"
        action={
          latest > 1 ? (
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={historyOpen}
              onClick={() => setHistoryOpen(!historyOpen)}
            >
              {historyOpen ? "收起历史版本" : "查看历史版本"}
            </Button>
          ) : undefined
        }
      >
        {current.isError ? (
          <div className="p-4">
            <ReadError error={current.error} retry={() => void current.refetch()} />
          </div>
        ) : current.data ? (
          <VersionInfo item={current.data} />
        ) : (
          <p className="px-4 py-3 text-body-sm text-muted-foreground">
            {current.isPending ? "正在读取版本…" : "尚未发布企业规范"}
          </p>
        )}
      </SettingsGroup>
      {historyOpen && latest > 1 && <History key={latest} latest={latest} spaceId={spaceId} />}
      <SettingsGroup
        title="发布新版本"
        action={
          current.data && !content ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={publish.isPending}
              onClick={() => {
                editing();
                setContent(current.data!.content);
              }}
            >
              以当前正文为底稿
            </Button>
          ) : undefined
        }
      >
        <form
          className="space-y-4 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (
              publish.isPending ||
              changed ||
              !current.isSuccess ||
              !version.trim() ||
              !content.trim()
            )
              return;
            publish.mutate({
              version: version.trim(),
              content: content.trim(),
              baseRevision: base ?? latest,
            });
          }}
        >
          <Field>
            <FieldLabel htmlFor={`${inputId}-version`}>版本号</FieldLabel>
            <Input
              id={`${inputId}-version`}
              className="max-w-64"
              value={version}
              required
              maxLength={64}
              disabled={!current.isSuccess || publish.isPending}
              placeholder="例如 V1.0"
              onChange={(event) => {
                editing();
                setVersion(event.target.value);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${inputId}-content`}>规范正文</FieldLabel>
            <Textarea
              id={`${inputId}-content`}
              rows={7}
              className="min-h-32"
              required
              maxLength={32000}
              value={content}
              disabled={!current.isSuccess || publish.isPending}
              onChange={(event) => {
                editing();
                setContent(event.target.value);
              }}
            />
          </Field>
          {changed && (
            <div className="space-y-2">
              <Notice tone="warning">
                当前版本已更新为 {current.data?.version}，你的输入已保留。请核对当前正文后继续。
              </Notice>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setBase(latest);
                  publish.reset();
                }}
              >
                已核对当前版本
              </Button>
            </div>
          )}
          {publish.isError && <Notice tone="error">{publish.error.message}</Notice>}
          {publish.isSuccess && (
            <Notice tone="success">已在本机发布 {publish.data.version}。</Notice>
          )}
          <Button
            type="submit"
            disabled={
              publish.isPending ||
              !current.isSuccess ||
              changed ||
              !version.trim() ||
              !content.trim()
            }
          >
            {publish.isPending ? "发布中…" : "发布版本"}
          </Button>
        </form>
      </SettingsGroup>
    </div>
  );
}
