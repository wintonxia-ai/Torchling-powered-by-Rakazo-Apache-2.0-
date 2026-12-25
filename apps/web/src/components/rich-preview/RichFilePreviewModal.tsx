import { FileSpreadsheet, FileText, Presentation, Video } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useWorkbenchDocPane } from "../../shell-v3/workbench/doc-pane-context";
import type { FileReference } from "../doc-host/types";
import { visibleLabel } from "../doc-host/types";
import { fileSize } from "./FileDropOverlay";

const DocumentHostModal = lazy(() =>
  import("../doc-host/DocumentHostModal").then((m) => ({ default: m.DocumentHostModal })),
);
type FileInfo = FileReference;
export type PageProps = {
  blob: Blob;
  page: number;
  go: (n: number) => void;
  count: (n: number) => void;
  zoom: number;
};
function ext(name: string) {
  return name.split(".").at(-1)?.toLowerCase() ?? "";
}
export function FileCard({ compact = false, ...file }: FileInfo & { compact?: boolean }) {
  const [open, show] = useState(false);
  const docPane = useWorkbenchDocPane();
  const type = ext(visibleLabel(file.name));
  const Icon = /^ppt/.test(type)
    ? Presentation
    : /^(xls|csv)/.test(type)
      ? FileSpreadsheet
      : /^(mp4|mov|webm|ogg)$/.test(type)
        ? Video
        : FileText;
  return (
    <div
      className={
        compact
          ? "min-w-0"
          : "flex max-w-full shrink-0 items-center gap-1 rounded-xl border bg-card px-2 py-1 shadow-sm"
      }
    >
      <button
        type="button"
        title={visibleLabel(file.name)}
        aria-label={`预览 ${visibleLabel(file.name)}`}
        className="flex min-w-0 max-w-full items-center gap-2 rounded-lg p-1 text-left text-body-sm hover:bg-accent"
        onClick={() => {
          if (docPane?.openDoc(file)) return;
          show(true);
        }}
      >
        <Icon className="size-8 shrink-0 rounded-lg bg-sidebar-accent p-1.5 text-primary" />
        <span className="min-w-0">
          <span className="block max-w-56 truncate font-medium">{visibleLabel(file.name)}</span>
          {!compact && (
            <span className="block text-caption text-muted-foreground">
              {fileSize(file.size)} <span className="ml-2">预览</span>
            </span>
          )}
        </span>
      </button>
      {open && <RichFilePreviewModal file={file} close={() => show(false)} />}
    </div>
  );
}
export function RichFilePreviewModal({ file, close }: { file: FileInfo; close: () => void }) {
  return (
    <Suspense fallback={<span role="status">正在打开文档…</span>}>
      <DocumentHostModal file={file} close={close} />
    </Suspense>
  );
}
