import { Badge, Button, Card, SectionHeading } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { authorizedList } from "../../../shell-v3/navigation-cache";
import type { Design, Publication, Template } from "./studio";
import { botPath, orgRequest, studio, useStudio } from "./studio";

type Version = {
  revision: number;
  archived: boolean;
  name: string;
  savedAt: string;
  design: Design | null;
};
type PublicIndex = {
  bot: string;
  name: string;
  kind: "public" | "project";
  id: string;
  title: string;
  version: number;
  active: boolean;
};
type Standard = {
  publication: Publication | null;
  history: Pick<Publication, "revision" | "title" | "version">[];
};
export function DesignHistory({ item }: { item: Template }) {
  const { uid, home } = useStudio();
  const [revision, pick] = useState<number>();
  const keys = ["org-studio", uid, home, "history", item.family, item.id, item.revision];
  const versions = useQuery({
    queryKey: keys,
    ...authorizedList,
    queryFn: ({ signal }) =>
      studio<{ versions: Version[] }>(
        home,
        { action: "history", id: item.id, family: item.family },
        signal,
      ),
  });
  const selected = useQuery({
    queryKey: [...keys, revision],
    enabled: !!revision,
    ...authorizedList,
    queryFn: ({ signal }) =>
      studio<{ versions: Version[] }>(
        home,
        { action: "history", id: item.id, family: item.family, revision },
        signal,
      ),
  });
  const version = selected.data?.versions[0];
  return (
    <section className="space-y-3 rounded-xl border p-4" aria-label="设计版本历史">
      <SectionHeading>设计版本历史</SectionHeading>
      {versions.isError ? (
        <Notice tone="error">{versions.error.message}</Notice>
      ) : (
        <div className="flex flex-wrap gap-2">
          {versions.data?.versions.map((v) => (
            <Button
              key={v.revision}
              variant={v.revision === revision ? "secondary" : "outline"}
              size="sm"
              onClick={() => pick(v.revision)}
            >
              查看 v{v.revision}　{v.archived ? "归档" : "启用"}
            </Button>
          ))}
        </div>
      )}
      {selected.isError ? (
        <Notice tone="error">{selected.error.message}</Notice>
      ) : (
        revision &&
        version?.design && (
          <article className="space-y-2 text-body-sm">
            <strong>
              v{version.revision}　{version.name}
            </strong>
            <p>{new Date(version.savedAt).toLocaleString("zh-CN")}</p>
            <p className="whitespace-pre-wrap break-words">{version.design.body}</p>
            <p className="whitespace-pre-wrap break-words">{version.design.notes}</p>
            {version.design.members.map((m, i) => (
              <p key={m.name + String(i)}>
                {i === 0 ? "负责人" : "成员"}　{m.name}
                <span className="ms-2 text-muted-foreground">{m.template}</span>
              </p>
            ))}
          </article>
        )
      )}
    </section>
  );
}
export function StandardManager() {
  const { home, uid, admin } = useStudio();
  const cache = useQueryClient();
  const [revision, pick] = useState<number>();
  const key = ["org-studio", uid, home, "latest"];
  const latest = useQuery({
    queryKey: key,
    staleTime: 0,
    refetchOnMount: "always",
    gcTime: 0,
    retry: false,
    enabled: admin,
    queryFn: ({ signal }) =>
      orgRequest<Standard>("enterprise-standards?manage=1", home, undefined, signal),
  });
  const history = useQuery({
    queryKey: [...key, revision],
    enabled: admin && !!revision,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      orgRequest<Standard>(
        `enterprise-standards?manage=1&revision=${revision}`,
        home,
        undefined,
        signal,
      ),
  });
  const toggle = useMutation({
    mutationFn: (current: Publication) =>
      orgRequest("enterprise-standards", home, {
        baseRevision: current.revision,
        enabled: !current.enabled,
      }),
    onSuccess: async () => {
      pick(undefined);
      await cache.invalidateQueries({ queryKey: ["org-studio", uid, home] });
    },
  });
  const current = latest.data?.publication,
    item = revision ? history.data?.publication : current;
  return (
    <Card className="flex h-full min-w-0 flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <SectionHeading>企业统一规范</SectionHeading>
        {current && (
          <>
            <Badge variant="outline">
              {current.version}
              <span className="ms-2">{current.enabled ? "现行" : "已停用"}</span>
            </Badge>
            <strong>{current.title}</strong>
            <Button
              className="ms-auto"
              variant="outline"
              size="sm"
              disabled={toggle.isPending || latest.isFetching}
              onClick={() => toggle.mutate(current)}
            >
              {current.enabled ? "停用现行规范" : "重新启用规范"}
            </Button>
          </>
        )}
      </div>
      {admin ? (
        <>
          {latest.isError ? (
            <Notice tone="error">{latest.error.message}</Notice>
          ) : latest.isPending ? (
            <p>正在读取发布记录…</p>
          ) : !current ? (
            <p>尚无已发布的企业规范。</p>
          ) : (
            <details>
              <summary className="cursor-pointer text-body-sm text-link">
                发布历史与版本全文
              </summary>
              <div className="my-3 flex flex-wrap gap-2">
                {[current, ...(latest.data?.history ?? [])].map((v) => (
                  <Button
                    size="sm"
                    key={v.revision}
                    variant="outline"
                    onClick={() => pick(v.revision === current.revision ? undefined : v.revision)}
                  >
                    {v.version}
                    <span className="ms-2">{v.title}</span>
                  </Button>
                ))}
              </div>
              {history.isError ? (
                <Notice tone="error">{history.error.message}</Notice>
              ) : (
                item && (
                  <article className="space-y-2 text-body-sm">
                    <strong>
                      {item.version}　{item.title}
                    </strong>
                    <p>
                      {item.scope}　{new Date(item.publishedAt).toLocaleString("zh-CN")}
                    </p>
                    <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words">
                      {item.content}
                    </p>
                  </article>
                )
              )}
            </details>
          )}
          {toggle.isError && <Notice tone="error">{toggle.error.message}</Notice>}
          <p className="text-body-sm text-muted-foreground">
            此处管理已发布版本。归档下方设计不会停用现行规范。
          </p>
        </>
      ) : (
        <Link className="text-link" to="/w/org">
          前往企业组织查阅现行规范
        </Link>
      )}
    </Card>
  );
}
export function SpecIndex() {
  const [expanded, setExpanded] = useState(false);
  const { uid, home } = useStudio();
  const query = useQuery({
    queryKey: ["org-studio", uid, home, "specIndex"],
    ...authorizedList,
    queryFn: ({ signal }) =>
      studio<{ items: PublicIndex[] }>(home, { action: "specIndex" }, signal),
  });
  return (
    <Card
      className="flex h-full min-w-0 flex-col gap-3 p-4"
      role="region"
      aria-label="各岗位 Bot 对外规范接口索引"
    >
      <div className="flex items-center gap-3">
        <SectionHeading>各岗位 Bot 对外规范接口索引</SectionHeading>
        <Badge variant="outline">只读</Badge>
        <Button
          variant="ghost"
          className="ms-auto"
          size="sm"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          刷新索引
        </Button>
      </div>
      {query.isError ? (
        <Notice tone="error">{query.error.message}</Notice>
      ) : !query.data && query.isFetching ? (
        <p>正在核对岗位授权…</p>
      ) : !query.data?.items.length ? (
        <p className="text-body-sm text-muted-foreground">
          暂无可见的已发布接口。可在公共或项目 Bot 的档案中发布。
        </p>
      ) : (
        <div className="divide-y wrap-anywhere">
          {query.data.items.slice(0, expanded ? undefined : 12).map((i) => (
            <div key={i.id} className="flex flex-wrap items-center gap-3 py-2 text-body-sm">
              <Badge variant="outline">{i.kind === "project" ? "项目" : "公共"}</Badge>
              <strong>{i.name}</strong>
              <span>
                {i.title}
                <span className="mx-2 text-muted-foreground">v{i.version}</span>
                <Badge variant="outline">{i.active ? "已发布" : "已停用"}</Badge>
              </span>
              <Link
                className="ms-auto text-link"
                to={`${botPath(i.bot)}?panel=specs&spec=${encodeURIComponent(i.id)}`}
              >
                查看规范接口
              </Link>
            </div>
          ))}
          {query.data.items.length > 12 && (
            <Button
              size="sm"
              variant="text"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "收起" : `查看全部（${query.data.items.length} 项）`}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
