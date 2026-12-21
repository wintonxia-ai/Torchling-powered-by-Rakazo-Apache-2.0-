import { Button } from "@rakazo/ui-web";
import { useState } from "react";
import type { Conflict, SavePayload } from "./types";
import { anchorLabel, visibleLabel } from "./types";

export type Merge = { conflict: Conflict; local?: SavePayload; latest?: string };
function version(r: Conflict["baseRevision"]) {
  return (
    "第 " +
    r.revisionNo +
    " 版 · " +
    (r.actorName ? `${visibleLabel(r.actorName)} · ` : "") +
    new Date(r.createdAt).toLocaleString("zh-CN")
  );
}
// The server returns changed fragments, never use one as the entire new document.
export function ConflictMergeModal({
  merge,
  back,
  reload,
  submit,
  pending,
}: {
  merge: Merge;
  back: () => void;
  reload: () => void;
  submit: (body: SavePayload) => void;
  pending: boolean;
}) {
  const { conflict, local, latest } = merge;
  const [body, edit] = useState(latest ?? "");
  const { baseRevision, currentRevision, threeWayDiff } = conflict;
  return (
    <section className="doc-scroll bg-card p-5 sm:p-8" aria-label="版本冲突">
      <h2 className="mb-2 text-heading2 font-semibold">文档已有新版本</h2>
      <p className="mb-5 text-muted-foreground">核对三方差异后，在当前版全文中合并修改。</p>
      <div className="grid gap-4 sm:grid-cols-3">
        {(["baseText", "currentText", "proposedText"] as const).map((key, i) => (
          <div key={key} className="min-w-0 space-y-3">
            <h3 className="font-semibold">{["基版", "当前版", "我的拟改"][i]}</h3>
            <p className="text-label text-muted-foreground">
              {i === 2 ? "尚未提交" : version(i === 0 ? baseRevision : currentRevision)}
            </p>
            {threeWayDiff.map((d, j) => (
              <div key={j} className="border-t py-3">
                <p className="mb-1 text-label text-muted-foreground">{anchorLabel(d.anchor)}</p>
                <p className="whitespace-pre-wrap break-words">{visibleLabel(d[key])}</p>
              </div>
            ))}
          </div>
        ))}
      </div>
      {local && latest !== undefined && (
        <>
          <details>
            <summary className="cursor-pointer py-2">查看本地全文</summary>
            <pre className="whitespace-pre-wrap break-all">{local.bodyUtf8}</pre>
          </details>
          <label className="mt-4 block font-medium">
            合并后的全文
            <textarea
              className="mt-2 block w-full resize-none rounded-lg bg-muted p-4 font-mono text-body-sm"
              rows={Math.min(150, Math.max(8, body.split("\n").length + 1))}
              value={body}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
        </>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {local && latest !== undefined && conflict.nextActions.includes("merge_and_resubmit") && (
          <Button
            disabled={pending || body === latest}
            onClick={() =>
              submit({
                ...local,
                bodyUtf8: body,
                baseRevisionId: currentRevision.revisionId,
                baseEtag: currentRevision.etag,
              })
            }
          >
            合并并提交新版
          </Button>
        )}
        <Button variant="secondary" disabled={pending} onClick={back}>
          返回编辑
        </Button>
        <Button variant="ghost" disabled={pending} onClick={reload}>
          放弃本地修改并加载当前版
        </Button>
      </div>
    </section>
  );
}
