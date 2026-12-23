import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button, Input, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import type { LucideIcon } from "lucide-react";
import {
  ArrowDownToLine,
  FileText,
  Folder,
  FolderPlus,
  LayoutGrid,
  List,
  MoreHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import type { ReactNode } from "react";
import { lazy, Suspense, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { downloadBlob } from "../../components/doc-host/api";
import {
  DocumentHostModal,
  DocumentReferencesDrawer,
} from "../../components/doc-host/DocumentReferencesDrawer";
import { DownloadStatus } from "../../components/doc-host/DownloadStatus";
import {
  ExternalFileButton,
  FileButton,
  ResumableUploadBar,
  useResumablePicker,
} from "../../components/doc-host/ResumableUploadBar";
import { visibleLabel } from "../../components/doc-host/types";
import { Notice } from "../../components/Notice";

import { TorchlingModal } from "../../components/TorchlingModal";
import type { Item, Page, RequestFiles, Space } from "./client";
import { ancestors, client, failure, fileParams, formatSize, payload } from "./client";

const GlbPreviewViewer = lazy(() => import("./GlbPreviewViewer"));

type Props = {
  searching?: boolean;
  space: Space;
  page: Page;
  view: string;
  parent: string | null;
  request: RequestFiles;
  open: (folder: string | null) => void;
  refresh: () => void;
  denied: () => void;
};
const actions = {
  mkdir: "新建文件夹",
  doc: "新建文档",
  rename: "重命名",
  move: "移动",
  trash: "移入回收站",
  restore: "恢复",
  menu: "文件操作",
};
type Mode = keyof typeof actions;
type Entry = Item & { docId?: string; revisionId?: string };
type Panel = { mode: Mode; item?: Entry };
function Thumbnail({ item, space }: { item: Item; space: Space }) {
  const [url, set] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let src = "";
    void client(controller.signal)<Blob>(
      "thumbnail",
      { ...fileParams(space), id: item.id },
      space.kind === "drive",
    )
      .then((blob) => {
        if (!controller.signal.aborted) {
          src = URL.createObjectURL(blob);
          set(src);
        }
      })
      .catch(() => set(""));
    return () => {
      controller.abort();
      URL.revokeObjectURL(src);
    };
  }, [item.id, space]);
  return url ? (
    <img src={url} alt="" className="size-full object-contain" />
  ) : (
    <FileText className="size-12" />
  );
}
function FileOperation({
  panel,
  close,
  perform,
  space,
  page,
  change,
}: {
  panel: Panel;
  close: () => void;
  perform: (op: string, data: object) => Promise<void>;
  space: Space;
  page: Page;
  change: (panel: Panel) => void;
}) {
  const { mode, item } = panel;
  const picker = useResumablePicker();
  const [name, set] = useState(mode === "rename" ? (item?.name ?? "") : "");

  const [type, format] = useState("md");
  const [to, move] = useState("root");
  const [error, fail] = useState("");
  const [busy, disable] = useState(false);
  const save = async () => {
    try {
      disable(true);
      if (mode === "doc") {
        if (!name.trim()) throw Error("请输入文件名");
        const file = new File(
          [type === "md" ? `# ${name.trim()}\n` : "\n"],
          name.endsWith(`.${type}`) ? name : `${name}.${type}`,
          { type: type === "md" ? "text/markdown" : "text/plain" },
        );
        if (space.kind === "drive")
          await perform("upload", {
            name: file.name,
            media: file.type,
            content: await payload(file),
          });
        else picker?.add([file]);
      } else
        await perform(mode, {
          id: item?.id,
          name: ["rename", "mkdir"].includes(mode) ? name : undefined,
          ...(mode === "move" ? { parent: to === "root" ? null : to } : {}),
        });
      close();
    } catch (e) {
      fail(failure(e));
    } finally {
      disable(false);
    }
  };
  const targets = page.folders.filter(
    (f) => f.id !== item?.id && !ancestors(page.folders, f.id).some((a) => a.id === item?.id),
  );
  return (
    <TorchlingModal
      title={[actions[mode], visibleLabel(item?.name ?? "")].join(" ")}
      size={mode === "trash" ? "sm" : "md"}
      onClose={close}
      busy={busy}
      footer={
        mode !== "menu" ? (
          <>
            <Button variant="outline" disabled={busy} onClick={close}>
              取消
            </Button>
            <Button disabled={busy} onClick={() => void save()}>
              {mode === "trash" ? "确认回收" : "确定"}
            </Button>
          </>
        ) : null
      }
    >
      {mode === "menu" ? (
        <div className="grid gap-2">
          {(["rename", "move", "trash"] as const).map((op) => (
            <Button variant="ghost" key={op} onClick={() => change({ item, mode: op })}>
              {actions[op]}
            </Button>
          ))}
        </div>
      ) : (
        <>
          {["rename", "doc", "mkdir"].includes(mode) && (
            <Input
              autoFocus
              aria-label="名称"
              placeholder="输入名称"
              value={name}
              onChange={(e) => set(e.target.value)}
            />
          )}
          {mode === "doc" && (
            <OptionSelect
              aria-label="文档格式"
              value={type}
              options={[
                { value: "md", label: "Markdown" },
                { value: "txt", label: "纯文本" },
              ]}
              onValueChange={format}
            />
          )}
          {mode === "move" && (
            <OptionSelect
              aria-label="目标目录"
              value={to}
              options={[
                { value: "root", label: space.name },
                ...targets.map((t) => ({
                  value: t.id,
                  label: ancestors(page.folders, t.id)
                    .map((p) => p.name)
                    .join(" / "),
                })),
              ]}
              onValueChange={move}
            />
          )}
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </TorchlingModal>
  );
}
export function SpaceGuide({
  icon: Icon,
  title,
  children,
  action,
  dropZone = false,
}: {
  dropZone?: boolean;
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-full w-full items-center justify-center py-6">
      <section
        role="status"
        className={`flex w-full min-w-0 flex-col items-center gap-3 rounded-2xl border bg-card px-5 py-8 text-center wrap-anywhere sm:px-10 sm:py-10 ${dropZone ? "max-w-2xl border-dashed border-muted-foreground/50 2xl:max-w-3xl 2xl:py-16" : "max-w-xl"}`}
      >
        <div className="rounded-xl bg-muted p-3 text-muted-foreground">
          <Icon className="size-6" aria-hidden="true" />
        </div>
        <SectionHeading variant="title">{title}</SectionHeading>
        <div className="max-w-sm text-balance text-body-sm leading-relaxed text-muted-foreground">
          {children}
        </div>
        {action && <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>}
      </section>
    </div>
  );
}

export function FilePane(props: Props) {
  return <Disk key={JSON.stringify([props.space.id, props.parent, props.view])} {...props} />;
}
function FirstUpload({ create }: { create: () => void }) {
  const picker = useResumablePicker();
  return (
    <SpaceGuide
      icon={Upload}
      title="将文件拖到这里"
      dropZone
      action={
        <>
          <Button disabled={!picker?.enabled} onClick={picker?.choose}>
            <Upload />
            上传第一个文件
          </Button>
          <Button variant="outline" onClick={create}>
            <FileText />
            新建文档
          </Button>
        </>
      }
    >
      单个文件不超过 512 MiB。
    </SpaceGuide>
  );
}

function Disk({ space, page, view, parent, request, open, refresh, denied, searching }: Props) {
  const [grid, toggle] = useState(false);
  const [panel, show] = useState<Panel>();
  const [preview, inspect] = useState<Partial<Entry> & Pick<Entry, "name" | "size">>();
  const [refs, references] = useState<Entry>();
  const [error, fail] = useState("");
  const [busy, hold] = useState(false);
  const [transfer, setTransfer] = useState<{
    text: string;
    done?: boolean;
    retry?: Pick<Entry, "name" | "id">;
  }>();
  useTimeout(() => setTransfer(undefined), transfer?.done ? 4000 : null, transfer);

  const manage = space.permission === "manage" && view !== "trash";
  const send = <T,>(op: string, data: object) =>
    request<T>(op, { ...fileParams(space), ...data }, space.kind === "drive");
  const change = async (op: string, data: object) => {
    await send(op, { parent, ...data });
    refresh();
  };
  const run = async (work: () => Promise<void>) => {
    try {
      fail("");
      hold(true);
      await work();
    } catch (e) {
      fail(failure(e));
      if (failure(e).includes("权限")) denied();
    } finally {
      hold(false);
    }
  };
  const download = (item: Pick<Entry, "name" | "id">) => {
    if (busy) return;
    flushSync(() => setTransfer({ text: "正在准备下载…" }));
    void run(async () => {
      try {
        downloadBlob(await send<Blob>("read", { id: item.id }), item.name);
        setTransfer({ text: "已开始下载", done: true });
      } catch (error) {
        if (failure(error).includes("权限")) {
          setTransfer({ text: "下载权限已失效，请刷新。" });
          denied();
        } else setTransfer({ text: "下载未完成，请检查网络连接。", retry: item });
      }
    });
  };
  const local = space.kind !== "drive";
  const firstUpload =
    manage && !view && !searching && !page.rows.length && local && space.kind !== "ai-org";
  const contents = (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {refs?.docId && (
        <DocumentReferencesDrawer
          docId={refs.docId}
          name={refs.name}
          close={() => references(undefined)}
          canDelete={manage}
          onRemoved={refresh}
        />
      )}
      {preview?.id && /\.glb$/i.test(preview.name) ? (
        <Suspense fallback={<span role="status">正在打开模型…</span>}>
          <GlbPreviewViewer
            key={preview.id}
            id={preview.id}
            name={preview.name}
            size={preview.size}
            space={space}
            close={() => inspect(undefined)}
            download={() => download({ id: preview.id ?? "", name: preview.name })}
          />
        </Suspense>
      ) : (
        preview && (
          <DocumentHostModal
            file={{
              url:
                (local
                  ? "/api/v1/torchling/file-spaces/read?"
                  : "/api/v1/torchling/storage/read?") +
                new URLSearchParams({
                  [local ? "space" : "version"]: space.id,
                  id: preview.id ?? "",
                }),
              space: space.native ?? undefined,
              name: preview.name,
              docId: preview.docId,
              revisionId: preview.revisionId,
              size: preview.size,
            }}
            close={() => {
              inspect(undefined);
              refresh();
            }}
          />
        )
      )}
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        {manage && (
          <>
            {firstUpload ? null : local ? (
              <FileButton text label="上传" />
            ) : (
              <ExternalFileButton
                disabled={busy}
                upload={(file) =>
                  void run(async () =>
                    change("upload", {
                      name: file.name,
                      media: file.type,
                      content: await payload(file),
                    }),
                  )
                }
              />
            )}
            <Button size="sm" variant="outline" onClick={() => show({ mode: "mkdir" })}>
              <FolderPlus />
              新建文件夹
            </Button>
            {!firstUpload && (
              <Button size="sm" variant="outline" onClick={() => show({ mode: "doc" })}>
                <FileText />
                新建文档
              </Button>
            )}
          </>
        )}
        <span className="ms-auto text-label text-muted-foreground">{page.rows.length} 项</span>
        <Button
          variant="ghost"
          size="sm"
          aria-label={grid ? "列表" : "大缩略图"}
          onClick={() => toggle(!grid)}
        >
          {grid ? <List /> : <LayoutGrid />}
        </Button>
      </div>
      <DownloadStatus
        testId="file-pane-download-status"
        text={transfer?.text}
        busy={busy}
        retry={transfer?.retry ? () => transfer.retry && download(transfer.retry) : undefined}
        className="self-end px-4 py-2"
      />
      {busy && !transfer && <span role="status">正在传输文件…</span>}
      {error && <Notice tone="error">{visibleLabel(error)}</Notice>}
      <section
        className="min-h-0 flex-1 overflow-auto px-4"
        aria-label={grid ? "缩略图网格" : "文件列表"}
      >
        {firstUpload ? (
          <FirstUpload create={() => show({ mode: "doc" })} />
        ) : !page.rows.length && searching ? (
          <SpaceGuide icon={Folder} title="没有匹配的文件">
            请尝试其他关键词。
          </SpaceGuide>
        ) : !page.rows.length ? (
          <SpaceGuide
            icon={view === "trash" ? Trash2 : Folder}
            title={
              view === "trash"
                ? "回收站为空"
                : view === "recent"
                  ? "暂无最近查看的文件"
                  : "暂无文件"
            }
            action={
              view || parent ? (
                <Button variant="outline" onClick={() => open(null)}>
                  打开空间根目录
                </Button>
              ) : manage ? (
                <Button variant="outline" onClick={() => show({ mode: "mkdir" })}>
                  <FolderPlus />
                  新建文件夹
                </Button>
              ) : undefined
            }
          >
            {view === "trash"
              ? "移入回收站的文件会显示在这里。"
              : view === "recent"
                ? "打开空间中的文件后，可以在这里快速找回。"
                : manage
                  ? "上传第一份资料，或按协作主题整理文件夹。"
                  : "当前目录只读。请联系空间负责人添加文件或调整权限。"}
          </SpaceGuide>
        ) : (
          <div
            className={
              grid
                ? "grid grid-cols-2 gap-3 py-4 lg:grid-cols-3 xl:grid-cols-4"
                : "w-full max-w-3xl"
            }
          >
            {!grid && (
              <div className="flex gap-3 border-b px-2 py-3 text-label text-muted-foreground">
                <span className="flex-1">名称</span>
                <span className="hidden w-32 lg:block">修改时间</span>
                <span className="hidden w-20 md:block">大小</span>
                <span className="w-24 shrink-0 text-end">操作</span>
              </div>
            )}
            {page.rows.map((item) => {
              const Icon = item.folder ? Folder : FileText;
              return (
                <article
                  key={item.id}
                  className={
                    grid
                      ? "flex min-w-0 flex-col rounded-xl border bg-card p-3"
                      : "flex items-center gap-3 border-b px-2 py-2 hover:bg-muted"
                  }
                >
                  <button
                    type="button"
                    disabled={view === "trash"}
                    className={
                      "flex min-w-0 flex-1 items-center gap-2 text-body-sm " +
                      (grid ? "flex-col" : "text-start")
                    }
                    onClick={() => (item.folder ? open(item.id) : inspect(item))}
                  >
                    {grid ? (
                      <div className="flex h-28 w-full items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
                        {item.media.startsWith("image/") && view !== "trash" ? (
                          <Thumbnail item={item} space={space} />
                        ) : (
                          <Icon className="size-12" />
                        )}
                      </div>
                    ) : (
                      <Icon className="size-5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 max-w-full truncate" title={visibleLabel(item.name)}>
                      {visibleLabel(item.name)}
                    </span>
                  </button>
                  {!grid && (
                    <>
                      <span className="hidden w-32 text-label text-muted-foreground lg:block">
                        {item.modified?.slice(0, 10)}
                      </span>
                      <span className="hidden w-20 text-label text-muted-foreground md:block">
                        {!item.folder && formatSize(item.size)}
                      </span>
                    </>
                  )}
                  <div className={`flex min-h-8 justify-end ${grid ? "mt-2" : "w-24 shrink-0"}`}>
                    {view === "trash" ? (
                      space.permission === "manage" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => show({ mode: "restore", item })}
                        >
                          恢复
                        </Button>
                      )
                    ) : (
                      <>
                        {!item.folder && !(item as Entry).docId && (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`下载 ${visibleLabel(item.name)}`}
                            disabled={busy}
                            onClick={() => download(item)}
                          >
                            <ArrowDownToLine />
                          </Button>
                        )}
                        {(item as Entry).docId && (
                          <Button variant="ghost" size="sm" onClick={() => references(item)}>
                            关联
                          </Button>
                        )}
                        {manage && (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`操作 ${visibleLabel(item.name)}`}
                            onClick={() => show({ mode: "menu", item })}
                          >
                            <MoreHorizontal />
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
      {panel && (
        <FileOperation
          key={panel.mode}
          panel={panel}
          close={() => show(undefined)}
          change={show}
          perform={change}
          space={space}
          page={page}
        />
      )}
    </div>
  );
  if (space.kind === "drive") return contents;
  const kinds = {
    private: "private_disk",
    project: "project_disk",
    company: "company_disk",
    "ai-org": "ai_org_disk",
  } as const;
  return (
    <ResumableUploadBar
      label={space.name}
      target={{ ownerKind: kinds[space.kind], ownerObjectId: space.id, parent }}
      enabled={manage}
      onUploaded={({ docId }, file) => {
        // Refresh unmounts this pane. For text files the modal refreshes on close.
        if (/\.(md|txt)$/i.test(file.name)) inspect({ docId, name: file.name, size: file.size });
        else refresh();
      }}
    >
      {contents}
    </ResumableUploadBar>
  );
}
