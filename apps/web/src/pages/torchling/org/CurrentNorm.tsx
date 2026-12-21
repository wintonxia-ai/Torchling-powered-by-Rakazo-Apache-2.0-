import { Button, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import type { Publication } from "./studio";
import { orgRequest, useStudio } from "./studio";
export function CurrentNorm() {
  const [open, setOpen] = useState(false);
  const [read, begin] = useState(0);
  const { uid, home } = useStudio();
  const query = useQuery({
    queryKey: ["org-studio", uid, home, "current", read],
    enabled: open,
    staleTime: 0,
    refetchOnMount: "always",
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      orgRequest<{ publication: Publication | null }>(
        "enterprise-standards",
        home,
        undefined,
        signal,
      ),
  });
  const current = query.data?.publication;
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          begin((n) => n + 1);
          setOpen(true);
        }}
      >
        现行企业规范
      </Button>
      <TorchlingModal open={open} title="现行企业规范" onClose={() => setOpen(false)}>
        {query.isError ? (
          <Notice tone="error">{query.error.message}</Notice>
        ) : query.isFetching ? (
          <p>正在核验生效版本…</p>
        ) : current?.enabled ? (
          <article className="space-y-4">
            <SectionHeading variant="heading">{current.title}</SectionHeading>
            <div className="space-y-1 text-body-sm text-muted-foreground">
              <p>版本号　{current.version}</p>
              <p>适用范围　{current.scope}</p>
              <p>发布时间　{new Date(current.publishedAt).toLocaleString("zh-CN")}</p>
            </div>
            <div className="whitespace-pre-wrap break-words border-t pt-4 text-body leading-relaxed">
              {current.content}
            </div>
          </article>
        ) : (
          <p>当前没有生效的企业规范。</p>
        )}
      </TorchlingModal>
    </>
  );
}
