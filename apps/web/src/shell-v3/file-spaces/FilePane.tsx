import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button, Input, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import type { LucideIcon } from "lucide-react";
import {
  ArrowDownToLine,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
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
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { downloadBlob } from "../../components/doc-host/api";
import {
  DocumentHostModal,
  DocumentReferencesDrawer,
} from "../../components/doc-host/DocumentReferencesDrawer";
import { DownloadStatus } from "../../components/doc-host/DownloadStatus";
import {
  FileButton,
  ResumableUploadBar,
  useResumablePicker,
} from "../../components/doc-host/ResumableUploadBar";
import { visibleLabel } from "../../components/doc-host/types";
import { Notice } from "../../components/Notice";
import { TorchlingModal } from "../../components/TorchlingModal";
import { useMedia } from "../../lib/pages/pages";
import { titleIssue } from "../../lib/title-guard";
import { SpaceMembers } from "./BotDriveAccess";
import type { Item, Page, RequestFiles, Space } from "./client";
import { ancestors, client, failure, fileParams, formatSize } from "./client";
import { createDocHints, fileKind, middleEllipsis, officeDocScenes } from "./file-kind";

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
  clearSearch?: () => void;
  documentId?: string | null;
};
const actions = {
  mkdir: "新建文件夹",
  doc: "新建文档",
  rename: "重命名",
  move: "移动",
  trash: "移入回收站",
  restore: "恢复",
  purge: "彻底删除",
  menu: "文件操作",
};
type Mode = keyof typeof actions;
type Entry = Item & { docId?: string; revisionId?: string };
type Panel = { mode: Mode; item?: Entry };
type SortKey = "default" | "name" | "modified" | "size";
type SortDir = "asc" | "desc";

const sortOptions: { value: SortKey; label: string }[] = [
  { value: "default", label: "默认排序" },
  { value: "name", label: "按名称" },
  { value: "modified", label: "更新时间" },
  { value: "size", label: "文件大小" },
];

function sortRows(rows: Item[], sortKey: SortKey, sortDir: SortDir): Item[] {
  if (sortKey === "default") return rows;
  const factor = sortDir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (a.folder !== b.folder) return a.folder ? -1 : 1;
    let cmp = 0;
    if (sortKey === "name") {
      cmp = a.name.localeCompare(b.name, "zh-Hans-CN", { numeric: true, sensitivity: "base" });
    } else if (sortKey === "modified") {
      cmp = (a.modified ?? "").localeCompare(b.modified ?? "");
    } else {
      cmp = (a.size ?? 0) - (b.size ?? 0);
    }
    if (cmp !== 0) return cmp * factor;
    const nameCmp = a.name.localeCompare(b.name, "zh-Hans-CN", {
      numeric: true,
      sensitivity: "base",
    });
    return nameCmp !== 0 ? nameCmp : a.id.localeCompare(b.id);
  });
}
function Thumbnail({ item, space }: { item: Item; space: Space }) {
  const [url, set] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let src = "";
    void client(controller.signal)<Blob>("thumbnail", { ...fileParams(space), id: item.id })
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
    <FileKindIcon item={item} className="size-12" />
  );
}
function FileKindIcon({
  item,
  className,
}: {
  item: Pick<Item, "name" | "media" | "folder">;
  className: string;
}) {
  if (item.folder) return <Folder className={`${className} text-amber-600`} />;
  const kind = fileKind(item.name, item.media);
  const Icon = kind.Icon;
  return <Icon className={`${className} ${kind.color}`} data-file-kind={kind.id} />;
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
      if (mode === "doc" || mode === "rename" || mode === "mkdir") {
        const issue = titleIssue(name, 200, "名称");
        if (issue) throw Error(issue);
      }
      if (mode === "doc") {
        const trimmed = name.trim();
        const title = trimmed.replace(/\.torchdoc$/i, "").trim() || trimmed;
        const body =
          type === "md"
            ? `# ${trimmed}\n`
            : type === "torchdoc"
              ? JSON.stringify({
                  type: "doc",
                  content: [
                    {
                      type: "heading",
                      attrs: { level: 1 },
                      content: [{ type: "text", text: title }],
                    },
                    { type: "paragraph" },
                  ],
                })
              : "\n";
        const fileName = trimmed.toLowerCase().endsWith(`.${type}`)
          ? trimmed
          : `${trimmed}.${type}`;
        if (fileName.length > 200) throw Error("名称不能超过 200 个字符。");
        const file = new File([body], fileName, {
          type: type === "md" ? "text/markdown" : "text/plain",
        });
        picker?.add([file]);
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
      size={mode === "trash" || mode === "purge" ? "sm" : "md"}
      onClose={close}
      busy={busy}
      footer={
        mode !== "menu" ? (
          <>
            <Button variant="outline" disabled={busy} onClick={close}>
              取消
            </Button>
            <Button
              variant={mode === "purge" ? "destructive" : "default"}
              disabled={busy}
              onClick={() => void save()}
            >
              {mode === "purge" ? "确认彻底删除" : mode === "trash" ? "确认回收" : "确定"}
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
          {mode === "purge" && (
            <p className="text-body-sm">
              {item?.folder && <span className="block">文件夹内的所有内容将一并删除。</span>}
              彻底删除后无法恢复。
            </p>
          )}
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
            <>
              <OptionSelect
                aria-label="文档格式"
                value={type}
                options={createDocHints.map(({ value, label }) => ({ value, label }))}
                onValueChange={format}
              />
              <ul className="grid gap-2 text-body-sm text-muted-foreground">
                {createDocHints.map((item) => (
                  <li key={item.value}>
                    <span className="font-medium text-foreground">{item.label}</span>
                    {" · "}
                    {item.hint}
                  </li>
                ))}
              </ul>
              <ul className="grid gap-2 text-body-sm text-muted-foreground">
                {officeDocScenes.map((item) => (
                  <li key={item.label}>
                    <span className="font-medium text-foreground">{item.label}</span>
                    {" · "}
                    {item.hint}
                  </li>
                ))}
              </ul>
            </>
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
  const params = new URLSearchParams(window.location.search);
  const [closed, dismiss] = useState(false);
  const access =
    params.get("disk") === props.space.id && params.get("grantBot") && props.space.authority;
  return (
    <>
      <Disk key={JSON.stringify([props.space.id, props.parent, props.view])} {...props} />
      {access && !closed && (
        <TorchlingModal title="授予微盘读取权限" onClose={() => dismiss(true)}>
          <SpaceMembers space={props.space} request={props.request} />
        </TorchlingModal>
      )}
    </>
  );
}
function FirstUpload({ create, narrow }: { create: () => void; narrow: boolean }) {
  const picker = useResumablePicker();
  return (
    <SpaceGuide
      icon={Upload}
      title={narrow ? "选择文件上传" : "将文件拖到这里"}
      dropZone={!narrow}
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
      单个文件不超过 512 MB。
    </SpaceGuide>
  );
}

function Disk({
  space,
  page,
  view,
  parent,
  request,
  open,
  refresh,
  denied,
  searching,
  clearSearch,
  documentId,
}: Props) {
  const narrow = useMedia("(max-width: 639px)");
  const [grid, toggle] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("default");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [batchNotice, setBatchNotice] = useState<{ tone: "success" | "error"; text: string }>();
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [panel, show] = useState<Panel>();
  const [preview, inspect] = useState<Partial<Entry> & Pick<Entry, "name" | "size">>();
  const [refs, references] = useState<Entry>();
  const [error, fail] = useState("");
  const [busy, hold] = useState(false);
  const sortedRows = useMemo(
    () => sortRows(page.rows, sortKey, sortDir),
    [page.rows, sortKey, sortDir],
  );
  const visibleSelectedIds = useMemo(() => {
    const existing = new Set(page.rows.map((row) => row.id));
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (existing.has(id)) next.add(id);
    }
    return next;
  }, [page.rows, selectedIds]);
  const selectedItems = useMemo(
    () => sortedRows.filter((row) => visibleSelectedIds.has(row.id)),
    [sortedRows, visibleSelectedIds],
  );
  const allSelected = sortedRows.length > 0 && visibleSelectedIds.size === sortedRows.length;
  const someSelected = visibleSelectedIds.size > 0 && !allSelected;
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected;
  }, [someSelected]);
  useEffect(() => {
    if (!documentId) return;
    const hit = page.rows.find(
      (item) => item.id === documentId || (item as Entry).docId === documentId,
    );
    if (hit && !hit.folder) inspect(hit);
  }, [documentId, page.rows]);
  const [transfer, setTransfer] = useState<{
    text: string;
    done?: boolean;
    retry?: Pick<Entry, "name" | "id">;
  }>();
  useTimeout(() => setTransfer(undefined), transfer?.done ? 4000 : null, transfer);

  const manage = space.permission === "manage" && view !== "trash";
  const send = <T,>(op: string, data: object) => request<T>(op, { ...fileParams(space), ...data });
  const change = async (op: string, data: object) => {
    if (op === "purge") setBatchNotice(undefined);
    await send(op, { parent, ...data });
    if (op === "purge") setBatchNotice({ tone: "success", text: "已彻底删除。" });
    refresh();
  };
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const toggleSelectAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(sortedRows.map((row) => row.id)));
  };
  const toggleSortHeader = (key: SortKey) => {
    if (sortKey === key) setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  };
  const executeBatchTrash = async () => {
    if (!manage || !selectedItems.length || batchDeleting) return;
    setBatchDeleting(true);
    setBatchNotice(undefined);
    fail("");
    const targets = [...selectedItems];
    const failed: { id: string; name: string; reason: string }[] = [];
    let succeeded = 0;
    let cursor = 0;
    const worker = async () => {
      while (cursor < targets.length) {
        const item = targets[cursor++];
        if (!item) break;
        try {
          await send("trash", { parent, id: item.id });
          succeeded += 1;
        } catch (err) {
          failed.push({ id: item.id, name: item.name, reason: failure(err) });
        }
      }
    };
    const concurrency = Math.min(3, targets.length);
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    setBatchDeleting(false);
    setBatchConfirmOpen(false);
    setSelectedIds(new Set(failed.map((f) => f.id)));
    if (failed.length === 0) {
      setBatchNotice({ tone: "success", text: `已移入回收站 ${succeeded} 项。` });
    } else {
      const details = failed
        .slice(0, 5)
        .map((f) => `${visibleLabel(f.name)}（${f.reason}）`)
        .join("；");
      const suffix = failed.length > 5 ? `等 ${failed.length} 项` : "";
      setBatchNotice({
        tone: "error",
        text:
          succeeded > 0
            ? `已移入回收站 ${succeeded} 项，${failed.length} 项失败：${details}${suffix}`
            : `批量删除失败（${failed.length} 项）：${details}${suffix}`,
      });
    }
    if (succeeded > 0) refresh();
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
  const firstUpload = manage && !view && !searching && !page.rows.length && space.kind !== "ai-org";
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
      {preview && (
        <DocumentHostModal
          file={{
            url:
              "/api/v1/torchling/file-spaces/read?" +
              new URLSearchParams({
                space: space.id,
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
      )}
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        {manage && (
          <>
            {!firstUpload && <FileButton text label="上传" />}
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
        <div className="ms-auto flex min-w-0 flex-wrap items-center gap-1.5">
          {page.rows.length > 0 && (
            <>
              <select
                aria-label="排序方式"
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                className="h-8 rounded-md border border-input bg-background px-2 text-label text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                {sortOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="file-sort-dir"
                aria-label={sortDir === "asc" ? "当前升序，点击切换降序" : "当前降序，点击切换升序"}
                title={sortDir === "asc" ? "升序" : "降序"}
                onClick={() => {
                  if (sortKey === "default") {
                    setSortKey("name");
                    setSortDir("desc");
                  } else {
                    setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
                  }
                }}
              >
                {sortDir === "asc" ? (
                  <ArrowUpNarrowWide className="size-4" />
                ) : (
                  <ArrowDownWideNarrow className="size-4" />
                )}
                <span className="hidden sm:inline">{sortDir === "asc" ? "升序" : "降序"}</span>
              </Button>
            </>
          )}
          <span className="text-label text-muted-foreground">{page.rows.length} 项</span>
          <Button
            variant="ghost"
            size="sm"
            aria-label={grid ? "列表" : "大缩略图"}
            onClick={() => toggle(!grid)}
          >
            {grid ? <List /> : <LayoutGrid />}
          </Button>
        </div>
      </div>
      {manage && selectedItems.length > 0 && (
        <div
          data-testid="file-pane-batch-bar"
          className="flex flex-wrap items-center gap-2 border-b bg-muted/50 px-4 py-2 text-body-sm"
        >
          <span className="font-medium tabular-nums">已选 {selectedItems.length} 项</span>
          {grid && (
            <Button type="button" size="sm" variant="ghost" onClick={toggleSelectAll}>
              {allSelected ? "取消全选" : "全选"}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={batchDeleting}
            onClick={() => setBatchConfirmOpen(true)}
          >
            <Trash2 className="size-4" />
            批量删除
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={batchDeleting}
            onClick={() => setSelectedIds(new Set())}
          >
            取消选择
          </Button>
        </div>
      )}
      <DownloadStatus
        testId="file-pane-download-status"
        text={transfer?.text}
        busy={busy}
        retry={transfer?.retry ? () => transfer.retry && download(transfer.retry) : undefined}
        className="self-end px-4 py-2"
      />
      {busy && !transfer && <span role="status">正在传输文件…</span>}
      {batchNotice && (
        <div className="px-4 pt-2">
          <Notice tone={batchNotice.tone}>{batchNotice.text}</Notice>
        </div>
      )}
      {error && <Notice tone="error">{visibleLabel(error)}</Notice>}
      <section
        className="min-h-0 flex-1 overflow-auto px-4"
        aria-label={grid ? "缩略图网格" : "文件列表"}
      >
        {firstUpload ? (
          <FirstUpload create={() => show({ mode: "doc" })} narrow={narrow} />
        ) : !page.rows.length && searching ? (
          <SpaceGuide
            icon={Folder}
            title="没有匹配的文件"
            action={
              clearSearch ? (
                <Button onClick={clearSearch}>清空搜索，恢复全部文件</Button>
              ) : undefined
            }
          >
            请尝试其他关键词，或清空搜索后查看全部文件。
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
            data-file-pane-list=""
            className={
              grid
                ? "grid w-full min-w-0 grid-cols-2 gap-3 py-4 lg:grid-cols-3 xl:grid-cols-4"
                : "w-full min-w-0"
            }
          >
            {!grid && (
              <div className="flex items-center gap-3 border-b px-2 py-3 text-label text-muted-foreground">
                {manage && (
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    aria-label="全选当前目录"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="size-4 shrink-0 cursor-pointer accent-primary"
                  />
                )}
                <button
                  type="button"
                  className="flex-1 text-start hover:text-foreground"
                  onClick={() => toggleSortHeader("name")}
                >
                  名称{sortKey === "name" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                </button>
                <button
                  type="button"
                  className="hidden w-32 text-start hover:text-foreground lg:block"
                  onClick={() => toggleSortHeader("modified")}
                >
                  修改时间{sortKey === "modified" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                </button>
                <button
                  type="button"
                  className="hidden w-20 text-start hover:text-foreground md:block"
                  onClick={() => toggleSortHeader("size")}
                >
                  大小{sortKey === "size" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                </button>
                <span
                  className={view === "trash" ? "w-40 shrink-0 text-end" : "w-24 shrink-0 text-end"}
                >
                  操作
                </span>
              </div>
            )}
            {sortedRows.map((item) => {
              const label = visibleLabel(item.name);
              const shown = narrow ? middleEllipsis(label) : label;
              const isSelected = visibleSelectedIds.has(item.id);
              return (
                <article
                  key={item.id}
                  className={
                    grid
                      ? `relative flex min-w-0 flex-col rounded-xl border bg-card p-3 ${isSelected ? "border-primary bg-primary/5" : ""}`
                      : `flex items-center gap-3 border-b px-2 py-2 hover:bg-muted ${isSelected ? "bg-primary/5" : ""}`
                  }
                >
                  {manage && (
                    <input
                      type="checkbox"
                      aria-label={`选择 ${label}`}
                      checked={isSelected}
                      onChange={() => toggleSelect(item.id)}
                      className={
                        grid
                          ? "mb-1 size-4 shrink-0 cursor-pointer self-start accent-primary"
                          : "size-4 shrink-0 cursor-pointer accent-primary"
                      }
                    />
                  )}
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
                        {/^image\/(png|jpeg|gif|webp)$/i.test(item.media) && view !== "trash" ? (
                          <Thumbnail item={item} space={space} />
                        ) : (
                          <FileKindIcon item={item} className="size-12" />
                        )}
                      </div>
                    ) : (
                      <FileKindIcon item={item} className="size-5 shrink-0" />
                    )}
                    <span
                      className={
                        narrow ? "min-w-0 max-w-full break-all" : "min-w-0 max-w-full truncate"
                      }
                      title={label}
                    >
                      {shown}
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
                  <div
                    className={`flex min-h-8 flex-wrap justify-end gap-1 ${grid ? "mt-2" : view === "trash" ? "shrink-0 md:w-40" : "w-24 shrink-0"}`}
                  >
                    {view === "trash" ? (
                      space.permission === "manage" && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => show({ mode: "restore", item })}
                          >
                            恢复
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => show({ mode: "purge", item })}
                          >
                            彻底删除
                          </Button>
                        </>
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
      {batchConfirmOpen && (
        <TorchlingModal
          title="批量移入回收站"
          size="sm"
          busy={batchDeleting}
          onClose={() => {
            if (!batchDeleting) setBatchConfirmOpen(false);
          }}
          footer={
            <>
              <Button
                variant="outline"
                disabled={batchDeleting}
                onClick={() => setBatchConfirmOpen(false)}
              >
                取消
              </Button>
              <Button disabled={batchDeleting} onClick={() => void executeBatchTrash()}>
                {batchDeleting ? "正在处理…" : "确认移入回收站"}
              </Button>
            </>
          }
        >
          <p className="text-body-sm text-muted-foreground">
            确认将选中的 {selectedItems.length} 项移入回收站？移入后可在回收站恢复。
          </p>
        </TorchlingModal>
      )}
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
  const kinds: Record<string, "private_disk" | "project_disk" | "company_disk" | "ai_org_disk"> = {
    private: "private_disk",
    project: "project_disk",
    company: "company_disk",
    "ai-org": "ai_org_disk",
  };
  const ownerKind = kinds[space.kind];
  if (!ownerKind || !Object.hasOwn(kinds, space.kind)) return null;
  return (
    <ResumableUploadBar
      label={space.name}
      target={{ ownerKind, ownerObjectId: space.id, parent }}
      enabled={manage}
      onUploaded={({ docId }, file, _reply, meta) => {
        if ((!meta || meta.batchSize === 1) && /\.(md|txt|torchdoc)$/i.test(file.name)) {
          inspect({ docId, name: file.name, size: file.size });
        } else if (!meta) {
          refresh();
        }
      }}
      onBatchSettled={({ succeeded }) => {
        if (succeeded > 0) refresh();
      }}
    >
      {contents}
    </ResumableUploadBar>
  );
}
