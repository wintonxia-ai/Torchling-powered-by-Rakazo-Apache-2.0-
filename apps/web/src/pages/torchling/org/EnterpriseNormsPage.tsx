import type { PolicyTuning } from "@rakazo/contracts/stage-a";
import { defaultStandardBody } from "@rakazo/contracts/stage-a";
import { Badge, Button, Card, SectionHeading } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { composerDraftKey, replaceComposerDraft } from "../../../lib/composer/composer-draft";
import { authorizedList } from "../../../shell-v3/navigation-cache";
import { NormFallback } from "./CurrentNorm";
import { NormCustomizer } from "./NormCustomizer";
import {
  cleanNormTitle,
  DEFAULT_NORM_SCOPE,
  DEFAULT_NORM_TITLE,
  NORM_AI_PROMPT,
  nextNormVersion,
  usedNormVersions,
} from "./norm-display";
import type { Publication } from "./studio";
import { orgRequest, useRoster, useStudio } from "./studio";

type ManagedPublication = Publication & { publisher?: string; tuning?: PolicyTuning | null };
type Standard = {
  publication: ManagedPublication | null;
  history: Pick<Publication, "revision" | "title" | "version">[];
};

function publishedAt(value: string) {
  return new Date(value).toLocaleString("zh-CN");
}

export function EnterpriseNormsPage() {
  const { uid, home, admin } = useStudio();
  const roster = useRoster();
  const cache = useQueryClient();
  const navigate = useNavigate();
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [picked, pick] = useState<number>();
  const latest = useQuery({
    queryKey: ["org-studio", uid, home, "enterprise-norms", admin],
    ...authorizedList,
    enabled: !!home,
    queryFn: ({ signal }) =>
      orgRequest<Standard>(
        admin ? "enterprise-standards?manage=1" : "enterprise-standards",
        home,
        undefined,
        signal,
      ),
  });
  const historyItem = useQuery({
    queryKey: ["org-studio", uid, home, "enterprise-norms", "revision", picked],
    enabled: admin && !!picked && !!home,
    ...authorizedList,
    queryFn: ({ signal }) =>
      orgRequest<Standard>(
        `enterprise-standards?manage=1&revision=${picked}`,
        home,
        undefined,
        signal,
      ),
  });
  const current = latest.data?.publication;
  const history = latest.data?.history ?? [];
  const used = usedNormVersions(current?.version, history);
  const nextVersion = nextNormVersion(current?.version, used);
  const refresh = () => cache.invalidateQueries({ queryKey: ["org-studio", uid, home] });
  const toggle = useMutation({
    mutationFn: (publication: ManagedPublication) =>
      orgRequest("enterprise-standards", home, {
        baseRevision: publication.revision,
        enabled: !publication.enabled,
      }),
    onSuccess: refresh,
  });
  const publish = useMutation({
    mutationFn: (draft: {
      title: string;
      scope: string;
      content: string;
      version: string;
      baseRevision: number;
      tuning?: PolicyTuning;
    }) => orgRequest("enterprise-standards", home, draft),
    onSuccess: async () => {
      setRestoreOpen(false);
      pick(undefined);
      await refresh();
    },
  });
  const mainBot = roster.data?.bots.find((bot) => bot.main && bot.kind === "private");
  function adjustWithAi() {
    if (mainBot) {
      replaceComposerDraft(composerDraftKey({ botId: mainBot.id }), NORM_AI_PROMPT, []);
      navigate(`/w/workbench/${encodeURIComponent(mainBot.id)}`);
      return;
    }
    void navigator.clipboard?.writeText(NORM_AI_PROMPT);
    navigate("/w/workbench");
  }
  function restoreFactory() {
    publish.mutate({
      baseRevision: current?.revision ?? 0,
      title: DEFAULT_NORM_TITLE,
      scope: DEFAULT_NORM_SCOPE,
      content: defaultStandardBody,
      version: nextVersion,
    });
  }
  async function rollback(revision: number) {
    const full =
      picked === revision && historyItem.data?.publication
        ? historyItem.data.publication
        : (await orgRequest<Standard>(`enterprise-standards?manage=1&revision=${revision}`, home))
            .publication;
    if (!full) throw Error("找不到这个历史版本");
    publish.mutate({
      baseRevision: current?.revision ?? 0,
      title: cleanNormTitle(full.title),
      scope: full.scope.trim() || DEFAULT_NORM_SCOPE,
      content: full.content,
      version: nextVersion,
      ...(full.tuning ? { tuning: full.tuning } : {}),
    });
  }
  return (
    <main className="min-w-0 flex-1 space-y-6 overflow-y-auto p-5 md:p-7">
      <header className="flex min-w-0 flex-wrap items-center gap-3">
        <SectionHeading as="h2" variant="heading">
          企业规范
        </SectionHeading>
        <p className="text-body-sm text-muted-foreground">同一时间只生效一个现行版本。</p>
        {!admin && <Badge variant="outline">只读浏览</Badge>}
      </header>
      {latest.isError ? (
        <Notice tone="error">{latest.error.message}</Notice>
      ) : latest.isPending ? (
        <p>正在读取现行规范…</p>
      ) : (
        <>
          <Card className="min-w-0 space-y-4 p-5" role="region" aria-label="现行企业规范">
            {current ? (
              <article className="space-y-4">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <SectionHeading variant="heading">{cleanNormTitle(current.title)}</SectionHeading>
                  <Badge variant="outline">{current.version}</Badge>
                  <Badge variant="outline">{current.enabled ? "现行" : "已停用"}</Badge>
                </div>
                <div className="space-y-1 text-body-sm text-muted-foreground">
                  <p>适用范围　{current.scope.trim() || DEFAULT_NORM_SCOPE}</p>
                  <p>
                    发布人　{current.publisher?.trim() || "管理员"} · 发布时间　
                    {publishedAt(current.publishedAt)}
                  </p>
                </div>
                <div className="whitespace-pre-wrap break-words border-t pt-4 text-body leading-relaxed">
                  {current.content}
                </div>
              </article>
            ) : (
              <NormFallback publication={current} management={admin} />
            )}
          </Card>
          {admin && (
            <section className="flex min-w-0 flex-wrap items-center gap-3" aria-label="规范管理">
              <Button onClick={adjustWithAi}>用 AI 调整企业规范</Button>
              <NormCustomizer />
              <Button variant="outline" onClick={() => setRestoreOpen(true)}>
                恢复出厂默认
              </Button>
              {current && (
                <Button
                  variant="outline"
                  disabled={toggle.isPending || latest.isFetching}
                  onClick={() => toggle.mutate(current)}
                >
                  {current.enabled ? "停用现行规范" : "重新启用规范"}
                </Button>
              )}
            </section>
          )}
          {admin && (current || history.length > 0) && (
            <details className="rounded-xl border p-4">
              <summary className="cursor-pointer text-body-sm text-link">历史版本</summary>
              <div className="mt-3 flex flex-wrap gap-2">
                {[current, ...history]
                  .filter((item): item is NonNullable<typeof item> => !!item)
                  .map((item) => (
                    <Button
                      key={item.revision}
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        pick(item.revision === current?.revision ? undefined : item.revision)
                      }
                    >
                      {item.version}
                      <span className="ms-2">{cleanNormTitle(item.title)}</span>
                    </Button>
                  ))}
              </div>
              {historyItem.isError ? (
                <Notice tone="error">{historyItem.error.message}</Notice>
              ) : picked && historyItem.data?.publication ? (
                <article className="mt-3 space-y-2 text-body-sm">
                  <strong>
                    {historyItem.data.publication.version}　
                    {cleanNormTitle(historyItem.data.publication.title)}
                  </strong>
                  <p className="whitespace-pre-wrap break-words">
                    {historyItem.data.publication.content}
                  </p>
                  <Button
                    size="sm"
                    disabled={publish.isPending}
                    onClick={() => void rollback(picked)}
                  >
                    回滚到此版本
                  </Button>
                </article>
              ) : null}
              {publish.isError && <Notice tone="error">{publish.error.message}</Notice>}
            </details>
          )}
          {toggle.isError && <Notice tone="error">{toggle.error.message}</Notice>}
        </>
      )}
      {restoreOpen && (
        <TorchlingModal
          open={restoreOpen}
          title="恢复出厂默认"
          busy={publish.isPending}
          onClose={() => {
            if (!publish.isPending) setRestoreOpen(false);
          }}
          footer={
            <>
              <Button
                variant="outline"
                disabled={publish.isPending}
                onClick={() => setRestoreOpen(false)}
              >
                取消
              </Button>
              <Button disabled={publish.isPending} onClick={restoreFactory}>
                确认恢复
              </Button>
            </>
          }
        >
          <p>将以版本号 {nextVersion} 重新发布系统默认企业规范。现行版本会保留在历史记录中。</p>
        </TorchlingModal>
      )}
    </main>
  );
}
