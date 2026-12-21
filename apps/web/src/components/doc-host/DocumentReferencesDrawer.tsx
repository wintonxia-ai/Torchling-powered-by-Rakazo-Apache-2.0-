import { bestEffort } from "@rakazo/logging/best-effort";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { ArrowUpRight, FileCheck2, Folder, Goal, Link2, ListChecks, Trash2, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Notice } from "../Notice";
import { useTorchlingConfirm } from "../TorchlingModal";
import type { FileReference } from "./types";
import { visibleLabel } from "./types";

const Host = lazy(() =>
  import("./DocumentHostModal").then((m) => ({ default: m.DocumentHostModal })),
);
export function DocumentHostModal(props: { file: FileReference; close: () => void }) {
  // Overlap local plugin loading with the host’s ticket request. The registry owns selection and fallback.
  useEffect(() => {
    if (/\.(xlsx|csv)$/i.test(props.file.name))
      bestEffort("载入本机表格", import("./adapters/univer-sheet-adapter"));
    else if (/\.(docx|pptx)$/i.test(props.file.name))
      bestEffort("载入本机文稿", import("./adapters/docx-pptx-wopi-adapter"));
  }, [props.file.name]);
  return (
    <Suspense fallback={<span role="status">正在打开文档…</span>}>
      <Host {...props} />
    </Suspense>
  );
}
export const referenceLabels = {
  private_bookmark: "私人收藏",
  file_space_folder: "微盘目录",
  work_order_input: "任务输入",
  work_delivery_t32: "任务交付",
  goal_evidence: "目标证据",
  milestone: "里程碑",
  workflow: "工作流",
  skill: "技能",
  knowledge_source: "知识来源",
  local_engineering: "本机工程",
  enterprise_standard_version: "企业规范",
  ai_org_charter: "组织纲领",
};
type Reference = {
  referenceId: string;
  docId: string;
  targetKind: keyof typeof referenceLabels;
  pinnedRevisionId?: string;
  pinnedRevisionNo?: number;
  targetLabel?: string;
  targetId?: string;
  label?: string;
  kindLabel?: string;
  revisionNo?: number;
  businessVersion?: number;
  batchNo?: number;
  canRemove?: boolean;
};
type Props = {
  docId: string;
  name?: string;
  space?: string | null;
  close?: () => void;
  onRemoved?: () => void;
  canDelete?: boolean;
};
export function DocumentReferencesDrawer(props: Props) {
  return <References key={JSON.stringify([props.space, props.docId])} {...props} />;
}
function References({
  docId,
  name = "关联文档",
  space,
  close,
  onRemoved,
  canDelete = false,
}: Props) {
  const [rows, setRows] = useState<Reference[]>();
  const [message, notify] = useState("");
  const [error, fail] = useState("");
  const [file, open] = useState<FileReference>();
  const [attempt, reload] = useState(0);
  const [busy, wait] = useState(false);
  const { confirmAction, confirmationModal } = useTorchlingConfirm();
  const path = `/api/v1/torchling/documents/${encodeURIComponent(docId)}`;
  const active = useRef<AbortController | null>(null);
  const headers = new Headers();
  if (space) headers.set("x-rakazo-space-id", space);
  useEffect(() => {
    const request = new AbortController();
    const load = async () => {
      fail("");
      setRows(undefined);
      const response = await fetch(`${path}/references`, {
        signal: request.signal,
        headers: space ? { "x-rakazo-space-id": space } : {},
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
      });
      if (!response.ok) throw Error();
      const data: { references: Reference[] } = await response.json();
      if (!request.signal.aborted)
        setRows(
          data.references
            .filter((r) => r.docId === docId && Object.hasOwn(referenceLabels, r.targetKind))
            .map((r) => ({
              ...r,
              targetLabel:
                r.targetLabel ??
                (r.label && visibleLabel(r.label) !== "…" && r.label !== r.targetId
                  ? r.label
                  : undefined),
              pinnedRevisionNo: r.pinnedRevisionNo ?? r.revisionNo,
            })),
        );
    };
    void load().catch(() => {
      if (!request.signal.aborted) fail("暂时无法读取关联，请重新核对权限。");
    });
    return () => request.abort();
  }, [attempt, path, docId, space]);
  useEffect(() => () => active.current?.abort(), []);
  async function remove() {
    const scope = new AbortController();
    active.current = scope;
    wait(true);
    fail("");
    try {
      const response = await fetch(path, {
        method: "DELETE",
        signal: scope.signal,
        headers,
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (
        !result.ok ||
        result.docId !== docId ||
        result.globalAssetDeleted !== false ||
        !Array.isArray(result.removedScopes)
      )
        throw Error();
      scope.signal.throwIfAborted();
      notify("已移除有权管理的关联，其他引用与历史记录保留。");
      reload((n) => n + 1);
      onRemoved?.();
    } catch {
      if (!scope.signal.aborted) {
        setRows(undefined);
        fail("未能确认移除结果，请重新读取。");
      }
    } finally {
      wait(false);
    }
  }
  return (
    <aside
      aria-label="文档关联"
      className="flex min-h-0 min-w-0 flex-col bg-dialog text-foreground"
    >
      <header className="flex items-center gap-2 px-5 py-4">
        <Link2 className="size-4 text-primary" />
        <SectionHeading variant="title">文档关联</SectionHeading>
        {close && (
          <Button
            type="button"
            className="ms-auto"
            variant="ghost"
            size="icon-sm"
            aria-label="关闭关联"
            onClick={close}
          >
            <X />
          </Button>
        )}
      </header>
      <div className="min-h-0 overflow-auto px-5">
        {error ? (
          <Notice tone="error">
            {error}
            <Button type="button" size="xs" variant="ghost" onClick={() => reload((n) => n + 1)}>
              重试
            </Button>
          </Notice>
        ) : !rows ? (
          <span role="status">正在读取关联…</span>
        ) : !rows.length ? (
          <p className="py-4 text-body-sm text-muted-foreground">暂无可见关联</p>
        ) : null}
        {message && (
          <p role="status" className="text-body-sm">
            {message}
          </p>
        )}
        <ul className="divide-y divide-border">
          {rows?.map((r) => {
            const delivery = r.targetKind === "work_delivery_t32";
            const Icon = delivery
              ? FileCheck2
              : r.targetKind === "goal_evidence"
                ? Goal
                : r.targetKind === "work_order_input"
                  ? ListChecks
                  : Folder;
            return (
              <li key={r.referenceId} className="flex items-center gap-3 py-4">
                <Icon className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 text-body-sm">
                  <p className="truncate font-medium">
                    {visibleLabel(r.targetLabel || referenceLabels[r.targetKind])}
                  </p>
                  <p className="mt-1 text-label text-muted-foreground">
                    {r.targetLabel && referenceLabels[r.targetKind]}
                    {delivery && r.batchNo && r.businessVersion
                      ? ` · 第 ${r.batchNo} 批 · 标准 v${r.businessVersion}`
                      : ""}
                    {r.pinnedRevisionNo ? ` · 文档 v${r.pinnedRevisionNo}` : ""}
                  </p>
                </div>
                {r.pinnedRevisionId && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      open({ name, size: 0, space, docId, revisionId: r.pinnedRevisionId })
                    }
                  >
                    查看固定版
                    <ArrowUpRight />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        {canDelete && rows?.some((r) => r.canRemove === true) && (
          <Button
            type="button"
            className="my-4"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() =>
              confirmAction(
                "移除本人有权管理的关联？其他引用、已提交交付和历史依据将保留。",
                () => void remove(),
              )
            }
          >
            <Trash2 />
            移除关联
          </Button>
        )}
      </div>
      {confirmationModal}
      {file && <DocumentHostModal file={file} close={() => open(undefined)} />}
    </aside>
  );
}
export default DocumentReferencesDrawer;

type Target = {
  kind: "work_order_input" | "work_delivery_t32" | "goal_evidence";
  id: string;
  space: string;
  workId?: string;
  batch?: number;
  version?: number;
};
export function TargetDocuments(props: Target) {
  return <TargetLinks key={JSON.stringify(props)} {...props} />;
}
function TargetLinks({ kind, id, space, workId, batch, version }: Target) {
  const [rows, setRows] = useState<Reference[]>([]);
  const [file, open] = useState<FileReference>();
  const [links, inspect] = useState<string>();
  useEffect(() => {
    const abort = new AbortController();
    async function load(targetId: string) {
      const query = new URLSearchParams({ targetKind: kind, targetId });
      const res = await fetch("/api/v1/torchling/documents/references?" + query, {
        signal: abort.signal,
        headers: { "x-rakazo-space-id": space },
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
      });
      if (!res.ok) return [];
      const data: { references: Reference[] } = await res.json();
      return data.references.filter(
        (r) =>
          r.targetId === targetId &&
          r.targetKind === kind &&
          r.docId &&
          r.pinnedRevisionId &&
          (kind !== "work_delivery_t32" || (r.businessVersion === version && r.batchNo === batch)),
      );
    }
    void Promise.all([load(id), ...(workId && workId !== id ? [load(workId)] : [])])
      .then((groups) => {
        if (!abort.signal.aborted) setRows(groups.flat());
      })
      .catch(() => {
        if (!abort.signal.aborted) setRows([]);
      });
    return () => abort.abort();
  }, [space, id, kind, workId, batch, version]);
  if (!rows.length) return null;
  const name = referenceLabels[kind];
  return (
    <div className="my-2 space-y-1">
      {rows.map((r, i) => (
        <div className="flex flex-wrap items-center gap-2" key={r.referenceId}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              open({ docId: r.docId, revisionId: r.pinnedRevisionId, space, name, size: 0 })
            }
          >
            <FileCheck2 />
            {name}
            {rows.length > 1 ? " " + (i + 1) : ""} · 第 {r.pinnedRevisionNo} 版
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => inspect(links === r.docId ? undefined : r.docId)}
          >
            <Link2 />
            查看引用
          </Button>
        </div>
      ))}
      {links && (
        <DocumentReferencesDrawer
          docId={links}
          name={name}
          space={space}
          close={() => inspect(undefined)}
        />
      )}
      {file && <DocumentHostModal file={file} close={() => open(undefined)} />}
    </div>
  );
}
