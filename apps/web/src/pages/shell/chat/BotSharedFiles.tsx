import {
  Badge,
  Button,
  Empty,
  EmptyDescription,
  EmptyMedia,
  EmptyTitle,
  SectionHeading,
} from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText } from "lucide-react";
import { useEffect, useRef } from "react";
import { FileButton, ResumableUploadBar } from "../../../components/doc-host/ResumableUploadBar";
import { visibleLabel } from "../../../components/doc-host/types";
import { Notice } from "../../../components/Notice";
import { FileCard } from "../../../components/rich-preview/RichFilePreviewModal";
import { useTorchlingConfirm } from "../../../components/TorchlingModal";
import { downloadArtifactBytes } from "../../../lib/pages/artifact-open";
import { useQueryUserId, useSave } from "../../../lib/query/query";
import { withSpaceHeaders } from "../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import { useEventListener } from "../../../lib/use-event-listener";

import { BotFileReaders } from "./BotFileReaders";

type SharedFile = {
  docId?: string;
  revisionId?: string;
  id: string;
  name: string;
  bytes: number;
  createdAt: string;
};
type Listing = SharedFile[] | "publish-only" | null;
type Change = { remove: SharedFile };

export function BotSharedFiles({
  url,
  canEdit,
  onDenied,
  sharedSpace = false,
  canManageReaders = false,
}: {
  url: string;
  canEdit: boolean;
  onDenied?: () => void;
  sharedSpace?: boolean;
  canManageReaders?: boolean;
}) {
  const { confirmAction, confirmationModal } = useTorchlingConfirm();
  const uid = useQueryUserId();
  const space = useBoundSpaceId();

  const refusal = useRef(403);
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [uid, space, url],
  );
  const client = useQueryClient();
  const listingUrl = sharedSpace ? `${url}?view=shared` : url;
  const queryKey = ["torchling", "bot-files", uid, space, listingUrl];
  // A denied file operation also invalidates any older listing still in flight.
  function clearFiles() {
    void client.cancelQueries({ queryKey, exact: true });
    client.setQueryData<Listing>(queryKey, null);
  }
  async function request(path: string, options: RequestInit) {
    const r = await fetch(path, {
      ...options,
      cache: "no-store",
      headers: withSpaceHeaders(options.headers, space),
    });
    if (
      r.status === 403 &&
      path === listingUrl &&
      !options.method &&
      canEdit &&
      r.headers.get("X-Torchling-Can-Publish") === "1"
    )
      return r;
    if (!r.ok) {
      if ([401, 403, 404].includes(r.status)) {
        if (options.signal?.aborted) return null;
        refusal.current = r.status;
        if (options.signal !== pending.current?.signal) pending.current?.abort();
        // File ACLs are independent. Only a session challenge warrants a chat recheck.
        if (r.status === 401) onDenied?.();
        return null;
      }
      throw Error("文件不可用，请重新核实访问权限");
    }
    return r;
  }
  const list = useQuery({
    queryKey,
    gcTime: 0,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }): Promise<Listing> => {
      const r = await request(listingUrl, { signal });
      if (!r) return null;
      if (r.status === 403) return "publish-only";
      return (await r.json()).files;
    },
  });
  useEventListener(window, "focus", () => void list.refetch());
  useEventListener(window, "pageshow", (event) => {
    if (event.persisted) void list.refetch();
  });
  // A transient list failure need not block a manager's first upload. An explicit
  // refusal clears the listing to null and always closes writes until a successful read.
  const canPublish =
    canEdit && !list.isFetching && list.data !== null && (!!list.data || list.isError);
  const change = useSave<Change, boolean>({
    save: async (action) => {
      if (!canPublish) throw Error("无权修改文件");

      return Boolean(
        await request(`${url}/${encodeURIComponent(action.remove.id)}`, { method: "DELETE" }),
      );
    },
    onSaved: (accepted) => {
      if (!accepted) return clearFiles();
      return client.invalidateQueries({ queryKey, exact: true });
    },
    failed: "文件更新失败",
  });
  const download = useSave<SharedFile, void>({
    save: async (file) => {
      const controller = new AbortController();
      pending.current = controller;
      const r = await request(`${url}/${encodeURIComponent(file.id)}`, {
        signal: controller.signal,
      });
      if (!r) {
        if (pending.current === controller) clearFiles();
        return;
      }
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (!controller.signal.aborted)
        downloadArtifactBytes(file.name, "application/octet-stream", bytes, "immediate");
    },
    failed: "下载失败",
  });
  const listing = (
    <section
      aria-label="岗位共享文件"
      className="mx-auto w-full min-w-0 max-w-4xl space-y-4 px-4 py-5"
    >
      {confirmationModal}
      <div className="flex flex-wrap items-center gap-3">
        <SectionHeading className="me-auto">共享文件</SectionHeading>
        {!list.isError && list.data && (
          <Badge variant={canEdit ? "jade" : "sky"}>
            {list.data === "publish-only" ? "可发布" : canEdit ? "可管理" : "只读"}
          </Badge>
        )}
        {canEdit && <FileButton text label="发布文件" />}
      </div>
      {canEdit && (
        <p className="text-label text-muted-foreground">发布后仅本人和获授权成员可下载。</p>
      )}
      {list.data === null && !list.isError ? (
        <p role="status" className="rounded-xl border bg-card p-5 text-muted-foreground">
          {refusal.current === 403
            ? "暂无该岗位共享文件查看权限。如需查阅，请联系管理员或岗位负责人授权。"
            : refusal.current === 401
              ? "登录状态已失效，请重新登录。"
              : "该共享文件或岗位已不可用。"}
        </p>
      ) : list.isError ? (
        <Notice tone="error">
          {navigator.onLine ? "暂时无法读取岗位共享文件。" : "当前网络离线，无法加载文件。"}{" "}
          <Button size="sm" variant="outline" onClick={() => void list.refetch()}>
            重试
          </Button>
        </Notice>
      ) : list.isFetching || !list.data ? (
        <p role="status">正在读取文件…</p>
      ) : list.data === "publish-only" ? (
        <p role="status" className="rounded-xl border bg-card p-5 text-muted-foreground">
          暂无该岗位共享文件查看权限。你可以发布新文件，如需查阅其他文件，请联系管理员或岗位负责人授权。
        </p>
      ) : !list.data.length ? (
        <Empty role="status">
          <EmptyMedia variant="icon">
            <FileText />
          </EmptyMedia>
          <EmptyTitle>暂无共享文件</EmptyTitle>
          <EmptyDescription>
            {canEdit
              ? "在此发布文件后，可单独设置成员权限。"
              : "岗位负责人发布的资料会显示在这里。"}
          </EmptyDescription>
        </Empty>
      ) : (
        <div className="torch-card-elevated overflow-hidden">
          <Table aria-label="岗位共享文件">
            <TableHeader>
              <TableRow>
                {["文件名", "大小", "发布时间", "操作"].map((name) => (
                  <TableHead key={name} scope="col">
                    {name}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.data.map((f) => (
                <TableRow key={f.id}>
                  <TableCell className="min-w-40 max-w-md whitespace-normal break-all">
                    <FileCard
                      name={visibleLabel(f.name)}
                      docId={f.docId}
                      revisionId={f.revisionId}
                      size={f.bytes}
                      url={`${url}/${encodeURIComponent(f.id)}`}
                      space={space}
                      compact
                    />
                  </TableCell>
                  <TableCell>{f.bytes.toLocaleString()} B</TableCell>
                  <TableCell>
                    <time dateTime={f.createdAt}>
                      {new Date(f.createdAt).toLocaleDateString("zh-CN")}
                    </time>
                  </TableCell>
                  <TableCell>
                    {!f.docId && (
                      <Button
                        aria-label={`下载 ${visibleLabel(f.name)}`}
                        size="sm"
                        variant="ghost"
                        disabled={download.pending}
                        onClick={() => download.run(f)}
                      >
                        <Download />
                        下载
                      </Button>
                    )}
                    {canManageReaders && (
                      <BotFileReaders
                        name={visibleLabel(f.name)}
                        url={`${url}/${encodeURIComponent(f.id)}/readers`}
                      />
                    )}
                    {canEdit && (
                      <Button
                        aria-label={`撤下 ${visibleLabel(f.name)}`}
                        variant="destructive-secondary"
                        size="sm"
                        disabled={change.pending}
                        onClick={() => {
                          confirmAction(`从本岗位撤下「${visibleLabel(f.name)}」？`, () =>
                            change.run({ remove: f }),
                          );
                        }}
                      >
                        撤下
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
  return (
    <ResumableUploadBar
      target={{
        ownerKind: "bot_knowledge",
        ownerObjectId: decodeURIComponent(url.match(/company-bots\/([^/]+)/)?.[1] ?? ""),
        actor: uid,
        space,
      }}
      label="岗位共享文件"
      className="relative min-h-full"
      enabled={canPublish}
      onDenied={clearFiles}
      publishSmall={async (file, signal) => {
        const response = await request(url, {
          method: "POST",
          signal,
          headers: {
            "content-type": "application/octet-stream",
            "x-file-name": encodeURIComponent(file.name),
          },
          body: file,
        });
        if (signal.aborted) return false;
        if (!response) clearFiles();
        else await client.invalidateQueries({ queryKey, exact: true });
        return !!response;
      }}
      onUploaded={() => void client.invalidateQueries({ queryKey, exact: true })}
    >
      {listing}
    </ResumableUploadBar>
  );
}
