import { Button } from "@rakazo/ui-web";
import { GitCompareArrows, History, LockKeyhole } from "lucide-react";
import { useEffect, useState } from "react";
import type { Action } from "./AiCollabSidebar";
import type { Client } from "./api";
import { referenceLabels } from "./DocumentReferencesDrawer";
import type { DocumentAnchor, Revision } from "./types";
import { anchorLabel, canEdit, visibleLabel } from "./types";

type Hunk = { anchor: DocumentAnchor; removed: string[]; added: string[] };
export function RevisionHistoryDrawer({
  api,
  run,
  dirty,
  pending,
  references,
  open,
}: {
  api: Client;
  run: Action;
  dirty: boolean;
  pending: boolean;
  references: boolean;
  open: (revisionId?: string) => void;
}) {
  const { t } = api;
  const [revisions, list] = useState<Revision[]>([]);
  const [refs, setRefs] = useState<{ label: string; kindLabel: string; revisionNo?: number }[]>([]);
  const [selected, select] = useState<string[]>([]);
  const [diff, compare] = useState<Hunk[]>();
  const [restore, confirm] = useState<string>();
  const [status, setStatus] = useState("正在读取…");
  useEffect(() => {
    let live = true;
    async function load() {
      if (references) {
        const { references: items } = await api.request<{ references: typeof refs }>("references");
        if (live) setRefs(items);
      } else {
        const items = await api.revisions();
        if (live) list(items);
      }
      if (live) setStatus("");
    }
    void load().catch(() => {
      if (live && !api.signal.aborted) setStatus("读取失败，请重新打开侧栏。");
    });
    return () => {
      live = false;
    };
  }, [api, references]);
  if (status) return <p role="status">{status}</p>;
  if (references)
    return refs.length ? (
      <ul>
        {refs.map((r, i) => (
          <li key={i} className="mb-4">
            <p className="font-medium">
              {Object.hasOwn(referenceLabels, r.kindLabel)
                ? referenceLabels[r.kindLabel as keyof typeof referenceLabels]
                : visibleLabel(r.kindLabel)}
            </p>
            <p className="text-muted-foreground">
              {visibleLabel(r.label) !== "…" &&
                r.kindLabel !== "private_bookmark" &&
                visibleLabel(r.label) + " · "}
              {r.revisionNo && `第 ${r.revisionNo} 版`}
            </p>
          </li>
        ))}
      </ul>
    ) : (
      <p>暂无可见引用</p>
    );
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-1">
        <Button
          variant="secondary"
          disabled={selected.length !== 2 || pending}
          onClick={() =>
            void run(async () => {
              const [from, to] = revisions
                .filter((r) => selected.includes(r.revisionId))
                .sort((a, b) => a.revisionNo - b.revisionNo);
              if (!from || !to) return;
              const response = await api.request<{ hunks: Hunk[]; untrustedContent: true }>(
                "ai/diff-revisions",
                { fromRevisionId: from.revisionId, toRevisionId: to.revisionId },
              );
              if (response.untrustedContent) compare(response.hunks);
            })
          }
        >
          <GitCompareArrows />
          对比两版
        </Button>
        {t.isPinnedHistoricalRevision && (
          <Button variant="ghost" onClick={() => open()}>
            返回最新版
          </Button>
        )}
      </div>
      {diff?.length === 0 && <p>两个版本内容相同</p>}
      {diff?.map((h, i) => (
        <section className="space-y-1 py-3" key={i}>
          <p className="text-muted-foreground">{anchorLabel(h.anchor)}</p>
          <del className="block whitespace-pre-wrap text-destructive">
            {visibleLabel(h.removed.join("\n"))}
          </del>
          <ins className="block whitespace-pre-wrap text-success no-underline">
            {visibleLabel(h.added.join("\n"))}
          </ins>
        </section>
      ))}
      {revisions.map((r) => {
        const id = r.revisionId,
          active = id === t.revisionId;
        return (
          <section key={id} className="space-y-2 border-t py-4">
            <label className="flex min-h-9 items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={selected.includes(id)}
                disabled={pending || (!selected.includes(id) && selected.length >= 2)}
                onChange={(e) => {
                  compare(undefined);
                  select(e.target.checked ? [...selected, id] : selected.filter((v) => v !== id));
                }}
              />
              第 {r.revisionNo} 版{" "}
              {active &&
                (t.isPinnedHistoricalRevision ? (
                  <>
                    <LockKeyhole className="size-4" />
                    历史锁版
                  </>
                ) : (
                  "· 当前最新版"
                ))}
            </label>
            <p className="text-muted-foreground">
              {visibleLabel(
                r.actorName ??
                  (r.actorType === "bot"
                    ? "协作助手"
                    : r.actorType === "system_convert"
                      ? "系统转换"
                      : "成员"),
              )}{" "}
              · {new Date(r.createdAt).toLocaleString("zh-CN")}
            </p>
            {!active && (
              <div className="flex flex-wrap gap-1">
                <Button disabled={dirty || pending} variant="ghost" onClick={() => open(id)}>
                  查看此版
                </Button>
                {canEdit(t) && (
                  <Button
                    variant="secondary"
                    disabled={dirty || pending}
                    onClick={() => confirm(id)}
                  >
                    <History />
                    恢复为新版
                  </Button>
                )}
              </div>
            )}
            {restore === id && (
              <div className="space-y-2">
                <p>将第 {r.revisionNo} 版恢复为新版本，保留当前版和全部历史。</p>
                <Button
                  disabled={pending || dirty}
                  onClick={() =>
                    void run(async () => {
                      await api.restore(id);
                    }, true)
                  }
                >
                  确认恢复
                </Button>
                <Button variant="ghost" onClick={() => confirm(undefined)}>
                  取消
                </Button>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
