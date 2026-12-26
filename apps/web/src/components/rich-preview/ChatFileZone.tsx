import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useQueryUserId } from "../../lib/query/query";
import { authorizedList, keepScopedData } from "../../shell-v3/navigation-cache";
import { UploadZone } from "./FileDropOverlay";
import { FileCard } from "./RichFilePreviewModal";

type Entry = {
  id: string;
  name: string;
  size: number;
  mime: string;
  docId?: string;
  revisionId?: string;
  conversationId?: string;
  botId?: string;
  space?: string;
};
export function ChatFileZone({
  url,
  target,
  space,
  previewSpace,
  children,
  draftOnly = false,
  available = true,
}: {
  url: string;
  space?: string;
  previewSpace?: string;
  target: string;
  children: ReactNode;
  available?: boolean;
  draftOnly?: boolean;
}) {
  const uid = useQueryUserId();
  const list = useQuery({
    queryKey: ["torchling", "chat-files", uid, space, url, previewSpace],
    enabled: available,
    ...authorizedList,
    placeholderData: <T,>(
      previousData: T | undefined,
      previousQuery?: { queryKey: readonly unknown[] },
    ) => {
      if (space) {
        return keepScopedData(
          uid,
          space,
          url,
          ...(previewSpace ? [previewSpace] : []),
        )(previousData, previousQuery);
      }
      const kept = keepScopedData(uid, url)(previousData, previousQuery);
      return kept !== undefined && previousQuery?.queryKey[3] == null ? kept : undefined;
    },
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }): Promise<Entry[]> => {
      const response = await fetch(url, {
        cache: "no-store",
        headers: space ? { "x-rakazo-space-id": space } : {},
        signal,
      });
      if (!response.ok) throw Error("会话文件不可用");
      const files = (await response.json()).files;
      if (!Array.isArray(files)) throw Error("会话文件不可用");
      return files;
    },
  });
  if (!available) return <>{children}</>;
  const content = (
    <>
      {!list.isError && list.data?.length ? (
        <section
          className="flex shrink-0 items-center gap-2 overflow-x-auto px-4 py-1"
          aria-label="会话附件"
        >
          {list.data.map((f) => (
            <FileCard
              key={JSON.stringify([
                uid,
                space,
                previewSpace,
                url,
                f.id,
                f.revisionId,
                f.conversationId,
              ])}
              {...f}
              space={space ?? f.space ?? previewSpace}
              url={
                f.docId
                  ? undefined
                  : `${url + (url.includes("?") ? "&" : "?")}file=${encodeURIComponent(f.id)}`
              }
            />
          ))}
        </section>
      ) : null}
      {children}
    </>
  );
  if (draftOnly)
    return <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">{content}</div>;
  return (
    <UploadZone
      key={JSON.stringify([uid, url, space])}
      target={target}
      url={url}
      space={space}
      enabled={!list.isError}
      onUploaded={() => void list.refetch()}
    >
      {content}
    </UploadZone>
  );
}

export function DeskFiles({
  className,
  active,
  company,
  children,
}: {
  className: string;
  active?: { id: string; name: string; spaceId: string } | null;
  company: boolean;
  children: ReactNode;
}) {
  if (!active) return <div className={className}>{children}</div>;
  const bot = encodeURIComponent(active.id);
  return (
    <div className={className}>
      <ChatFileZone
        draftOnly={!company}
        url={
          company
            ? `/api/v1/torchling/company-bots/${bot}/private-chat/uploads`
            : `/api/v1/torchling/desk-files/${bot}`
        }
        space={company ? undefined : active.spaceId}
        target={active.name}
      >
        {children}
      </ChatFileZone>
    </div>
  );
}
