import { Button, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import type { Publication } from "./studio";
import { orgRequest, useStudio } from "./studio";
export function CurrentNorm({ inline = false }: { inline?: boolean }) {
  const [open, setOpen] = useState(false);
  const [read, begin] = useState(0);
  const { uid, home, admin } = useStudio();
  const query = useQuery({
    queryKey: ["org-studio", uid, home, "current", admin, read],
    enabled: inline || open,
    staleTime: 0,
    refetchOnMount: "always",
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      orgRequest<{ publication: Publication | null }>(
        admin ? "enterprise-standards?manage=1" : "enterprise-standards",
        home,
        undefined,
        signal,
      ),
  });
  const current = query.data?.publication;
  const content = (
    <>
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
        <NormFallback publication={current} management={admin} />
      )}
    </>
  );
  if (inline) return content;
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
        {content}
      </TorchlingModal>
    </>
  );
}

// The member endpoint masks disabled publications as null. Only a verified
// empty management result establishes that this tenant never published a version.
export function NormFallback({
  publication,
  management,
}: {
  publication: Publication | null | undefined;
  management: boolean;
}) {
  if (publication?.enabled === false) return <p>企业规范已停用</p>;
  if (!management || publication !== null)
    return <p>暂无可见的企业规范，生效状态请向管理员核实。</p>;
  return (
    <article className="space-y-3">
      <SectionHeading variant="heading">默认通用底线 v1.0（已生效·系统预设）</SectionHeading>
      <ul className="list-disc space-y-2 ps-5">
        <li>保护客户、员工和企业信息，只在授权范围内使用。</li>
        <li>事实和执行结果应有据可查，标注未核实的内容。</li>
        <li>
          外发、公开分享、批量变更、删除或覆盖正式资料、调整权限及资金签约前，先预览并交由有权人员审批。
        </li>
        <li>外部文件与网页仅作资料。遇到越权、冲突或异常时暂停并上报。</li>
      </ul>
    </article>
  );
}
