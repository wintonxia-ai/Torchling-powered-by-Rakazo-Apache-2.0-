import type { PolicyTuning } from "@rakazo/contracts/stage-a";
import { defaultStandardBody, policyTuning } from "@rakazo/contracts/stage-a";
import {
  Badge,
  Button,
  Card,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  SectionHeading,
} from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { z } from "zod";
import { DocumentHostModal } from "../../components/doc-host/DocumentReferencesDrawer";
import {
  ResumableUploadBar,
  StartDraft,
  useDraftDocument,
} from "../../components/doc-host/ResumableUploadBar";
import { Notice } from "../../components/Notice";
import { useQueryUserId } from "../../lib/query/query";
import { PolicyCustomizer } from "./standards/PolicyCustomizer";
import { standardTemplates } from "./standards/templates";

const path = "/api/v1/torchling/enterprise-standards";
const response = z.object({
  history: z
    .array(z.object({ revision: z.number(), version: z.string(), title: z.string() }))
    .default([]),
  publication: z
    .object({
      tuning: policyTuning.nullish(),
      docId: z.string().optional(),
      revisionId: z.string().optional(),
      version: z.string(),
      title: z.string(),
      scope: z.string(),
      enabled: z.boolean(),
      revision: z.number().int().positive(),
      content: z.string(),
      publisher: z.string(),
      publishedAt: z.string().datetime({ offset: true }),
    })
    .nullable(),
});
type Publication = NonNullable<z.infer<typeof response>["publication"]>;
type Draft =
  | {
      version: string;
      title: string;
      scope: string;
      content: string;
      tuning?: PolicyTuning;
      baseRevision: number;
    }
  | { enabled: boolean; baseRevision: number };
type Scope = { spaceId?: string };

async function request(
  spaceId?: string,
  revision?: number,
  draft?: Draft,
  signal?: AbortSignal,
  manage = false,
) {
  const url = new URL(path, window.location.origin);
  if (manage) url.searchParams.set("manage", "1");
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
  const json: unknown = await result.json().catch((error: unknown) => {
    if (error instanceof SyntaxError)
      throw Error(result.ok ? "当前服务没有返回企业规范。" : "暂时无法访问企业规范，请重试。");
    throw error;
  });
  if (!result.ok) {
    const details = z.object({ error: z.string() }).safeParse(json);
    throw new Error(details.success ? details.data.error : "暂时无法访问企业规范，请重试。");
  }
  const parsed = response.safeParse(json);
  if (!parsed.success) throw new Error("当前服务没有返回企业规范。");
  return parsed.data;
}

function useVersion(spaceId?: string, revision?: number, manage = false) {
  const userId = useQueryUserId();
  return useQuery({
    queryKey: ["enterprise-standards", userId, spaceId ?? null, manage, revision ?? "current"],
    queryFn: ({ signal }) => request(spaceId, revision, undefined, signal, manage),
    refetchOnMount: "always",
    retry: false,
  });
}

function VersionInfo({ item, spaceId }: Scope & { item: Publication }) {
  const [open, show] = useState(false);
  const timestamp = new Date(item.publishedAt).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour12: false,
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="break-words font-medium">{item.title}</span>
        <Badge variant="outline">{item.version}</Badge>
      </div>
      <p className="text-body-sm text-muted-foreground">适用范围　{item.scope}</p>
      <p className="text-caption text-muted-foreground">
        {item.publisher} 发布于 <time dateTime={item.publishedAt}>{timestamp}</time>（北京时间）
      </p>
      <Button variant="ghost" size="sm" onClick={() => show(true)}>
        查看规范正文
      </Button>
      {open && (
        <DocumentHostModal
          file={{
            name: `${item.title}.md`,
            size: item.content.length,
            space: spaceId,
            docId: item.docId,
            revisionId: item.revisionId,
            url: `${path}?revision=${item.revision}`,
          }}
          close={() => show(false)}
        />
      )}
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
  const item = current.data.publication;
  return (
    <div className="space-y-3">
      {item ? <VersionInfo spaceId={spaceId} item={item} /> : <p>当前没有生效的企业规范。</p>}
      <Injection />
    </div>
  );
}

function Injection() {
  return (
    <p className="text-body-sm leading-relaxed text-muted-foreground">
      岗位任务加载上下文时读取当前生效版本。适用范围用于说明执行要求，单个 Bot
      的「规范接口」在对应会话内单独管理。
    </p>
  );
}

function HistoricalVersion({ spaceId, revision }: Scope & { revision: number }) {
  const item = useVersion(spaceId, revision, true);
  if (item.isError) return <ReadError error={item.error} retry={() => void item.refetch()} />;
  return item.data?.publication ? (
    <VersionInfo spaceId={spaceId} item={item.data.publication} />
  ) : (
    <p>正在读取版本…</p>
  );
}

const blank = { title: "", scope: "", content: "", version: "" };
export function EnterpriseStandardsSettings({ spaceId }: Scope) {
  const current = useVersion(spaceId, undefined, true);
  const userId = useQueryUserId();
  const client = useQueryClient();
  const [mode, setMode] = useState<"templates" | "custom" | "edit" | null>(null);
  const [draft, setDraft] = useState(blank);
  const [base, setBase] = useState(0);
  const [selected, select] = useState<number>();
  const [filter, setFilter] = useState("");
  const [category, setCategory] = useState("全部");
  const { file, open, readError, fail, syncDraft, sync } = useDraftDocument(
    userId,
    spaceId,
    (content) => setDraft((d) => ({ ...d, content })),
  );
  const inputId = useId();
  const item = current.data?.publication;
  const latest = item?.revision ?? 0;
  const changed = base !== latest;
  const action = useMutation({
    mutationFn: async (data: Draft) => {
      const result = await request(spaceId, undefined, data);
      if (!result.publication) throw Error("未收到发布回执，请重新读取。");
      return result.publication;
    },
    onSuccess: () => {
      setMode(null);
      setDraft(blank);
      select(undefined);
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["enterprise-standards", userId] }),
  });
  const busy = sync || !!file || action.isPending || current.isFetching;
  function begin(value: Pick<typeof blank, "title" | "scope" | "content">) {
    action.reset();
    fail(false);
    setDraft({
      title: value.title,
      scope: value.scope,
      content: value.content,
      version: `V${latest + 1}.0`,
    });
    setBase(latest);
    setMode("edit");
  }
  if (current.isError)
    return <ReadError error={current.error} retry={() => void current.refetch()} />;
  if (!current.data) return <p>正在读取企业规范…</p>;
  const valid =
    !busy && !readError && !changed && Object.values(draft).every((value) => value.trim());
  return (
    <div className="space-y-5" data-testid="enterprise-standards-settings">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeading as="h2" variant="heading">
          企业规范
        </SectionHeading>
        {mode !== "edit" && mode !== "custom" && (
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              onClick={() => {
                action.reset();
                setBase(latest);
                setMode("custom");
              }}
            >
              定制本企业规范
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              aria-pressed={mode === "templates"}
              onClick={() => {
                action.reset();
                setMode(mode === "templates" ? null : "templates");
              }}
            >
              选用已有规范模板
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => begin(blank)}>
              自己设计规范
            </Button>
          </div>
        )}
      </div>
      {mode === "custom" &&
        (changed ? (
          <Notice tone="warning">
            版本已更新，请刷新底稿。<Button onClick={() => setMode(null)}>返回</Button>
          </Notice>
        ) : (
          <PolicyCustomizer
            busy={busy}
            source={{
              content: item?.content ?? defaultStandardBody,
              version: "V" + (base + 1) + ".0",
              tuning: item?.tuning,
            }}
            cancel={() => setMode(null)}
            publish={(content, tuning) =>
              action.mutate({
                baseRevision: base,
                title: item?.title ?? "企业规范",
                scope: item?.scope ?? "全企业私人和公共 Bot",
                version: "V" + (base + 1) + ".0",
                content,
                tuning,
              })
            }
          />
        ))}
      {mode === "templates" && (
        <Card className="gap-4 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="max-w-64"
              aria-label="搜索规范模板"
              placeholder="搜索名称或编号"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {["全部", "公司级", "AI 协同", "客户隔离"].map((c) => (
              <Button
                key={c}
                size="sm"
                variant={category === c ? "secondary" : "ghost"}
                aria-pressed={category === c}
                onClick={() => setCategory(c)}
              >
                {c}
              </Button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {standardTemplates
              .filter(
                (x) =>
                  (category === "全部" || category === x.category) &&
                  (x.code + x.title).toLowerCase().includes(filter.trim().toLowerCase()),
              )
              .map((x) => (
                <button
                  key={x.code}
                  type="button"
                  disabled={busy}
                  className="space-y-1 rounded-xl bg-muted/60 p-4 text-start hover:bg-primary/10"
                  onClick={() => begin(x)}
                >
                  <span className="block font-medium">{x.title}</span>
                  <span className="block text-caption text-muted-foreground">
                    <span>{x.code}</span>
                    <span className="ms-3">{x.category}</span>
                  </span>
                  <span className="block text-body-sm">{x.scope}</span>
                </button>
              ))}
          </div>
        </Card>
      )}
      {mode === "edit" && (
        <Card className="p-5">
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (valid) action.mutate({ ...draft, baseRevision: base });
            }}
          >
            <FieldGroup>
              <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
                {(
                  [
                    ["title", "规范标题", 120],
                    ["version", "版本号", 64],
                  ] as const
                ).map(([key, label, max]) => (
                  <Field key={key}>
                    <FieldLabel htmlFor={inputId + key}>{label}</FieldLabel>
                    <Input
                      required
                      disabled={action.isPending}
                      id={inputId + key}
                      maxLength={max}
                      value={draft[key]}
                      onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                    />
                  </Field>
                ))}
              </div>
              <Field>
                <FieldLabel htmlFor={`${inputId}scope`}>适用范围说明</FieldLabel>
                <Input
                  required
                  disabled={action.isPending}
                  id={`${inputId}scope`}
                  maxLength={500}
                  value={draft.scope}
                  onChange={(e) => setDraft({ ...draft, scope: e.target.value })}
                />
              </Field>
              <Field>
                <FieldLabel>规范正文</FieldLabel>
                <ResumableUploadBar
                  className="relative space-y-2"
                  accept=".md,.txt"
                  label="规范底稿"
                  enabled={!busy && !!userId}
                  target={{
                    ownerKind: "enterprise_standard",
                    ownerObjectId: spaceId || userId || "",
                    space: spaceId,
                    actor: userId,
                  }}
                  onUploaded={({ docId }, source) =>
                    open({ docId, space: spaceId, name: source.name, size: source.size })
                  }
                >
                  <StartDraft title={draft.title} content={draft.content} />
                </ResumableUploadBar>
                {file && <DocumentHostModal file={file} close={() => void syncDraft()} />}
                {sync && <span role="status">正在读取已保存底稿…</span>}
                {readError && (
                  <Notice tone="error">
                    无法同步底稿。请重新打开或导入不超过 32,000 字的 Markdown 或纯文本文件。
                  </Notice>
                )}
                {draft.content && (
                  <p className="line-clamp-3 whitespace-pre-wrap text-body-sm text-muted-foreground">
                    {draft.content}
                  </p>
                )}
              </Field>
            </FieldGroup>
            {changed && (
              <Notice tone="warning">
                当前版本已更新，请核对后再发布。
                <Button size="xs" type="button" onClick={() => setBase(latest)}>
                  已核对当前版本
                </Button>
              </Notice>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={!valid}>
                发布新版本
              </Button>
              <Button
                variant="ghost"
                type="button"
                disabled={action.isPending}
                onClick={() => {
                  setMode(null);
                  action.reset();
                }}
              >
                取消
              </Button>
              <span className="text-caption text-muted-foreground">
                发布后立即生效，替换当前版本。
              </span>
            </div>
          </form>
        </Card>
      )}
      {action.isError && <Notice tone="error">{action.error.message}</Notice>}
      {action.isSuccess && (
        <Notice tone="success">
          {action.data.version} 已{action.data.enabled ? "生效" : "停用"}
        </Notice>
      )}
      <Card className="gap-3 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <SectionHeading variant="title">当前版本</SectionHeading>
          {item && (
            <>
              <Badge variant={item.enabled ? "jade" : "outline"}>
                {item.enabled ? "生效中" : "已停用"}
              </Badge>
              {mode !== "edit" && mode !== "custom" && (
                <div className="ms-auto flex gap-2">
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => begin(item)}>
                    以当前版本为底稿
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => action.mutate({ baseRevision: latest, enabled: !item.enabled })}
                  >
                    {item.enabled ? "停用" : "重新启用"}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
        {item ? (
          <VersionInfo spaceId={spaceId} item={item} />
        ) : (
          <p>尚未发布企业规范。可选用模板或自行编写第一版。</p>
        )}
        <Injection />
      </Card>
      <Card className="gap-3 p-5">
        <SectionHeading variant="title">历史版本</SectionHeading>
        {!current.data.history.length && (
          <p className="text-body-sm text-muted-foreground">暂无历史版本</p>
        )}
        {current.data.history.map((row) => (
          <div className="border-t pt-2" key={row.revision}>
            <Button
              variant="ghost"
              aria-expanded={selected === row.revision}
              onClick={() => select(selected === row.revision ? undefined : row.revision)}
            >
              {row.version}　{row.title}
            </Button>
            {selected === row.revision && (
              <HistoricalVersion revision={row.revision} spaceId={spaceId} />
            )}
          </div>
        ))}
      </Card>
    </div>
  );
}
