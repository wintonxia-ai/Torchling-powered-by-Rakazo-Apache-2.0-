import { Button } from "@rakazo/ui-web";
import {
  Check,
  MapPin,
  MessageSquarePlus,
  ScanText,
  SpellCheck,
  TextQuote,
  WandSparkles,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Client } from "./api";
import type { Annotation, DocumentAnchor, Suggestion } from "./types";
import {
  anchorLabel,
  annotationKey,
  annotationText,
  base,
  canComment,
  canEdit,
  visibleLabel,
} from "./types";

export type Selection = { anchor: DocumentAnchor; excerpt?: string };
export type Action = (job: () => Promise<void>, reload?: boolean) => Promise<void>;
export function AiCollabSidebar({
  api,
  selection,
  annotations,
  update,
  highlight,
  run,
  pending,
  dirty,
}: {
  api: Client;
  selection?: Selection;
  annotations: Annotation[];
  update: (a: Annotation[]) => void;
  highlight: (anchor: DocumentAnchor) => void;
  run: Action;
  pending: boolean;
  dirty: boolean;
}) {
  const { t } = api;
  const [draft, write] = useState("");
  const [answer, respond] = useState("");
  const [patches, setPatches] = useState<Suggestion[]>([]);
  const [failure, warn] = useState(false);
  const active = useRef(selection);
  const propose = t.canAiPropose && canComment(t) && !t.collab;
  const mayApply = canEdit(t) && !t.collab;
  useEffect(() => {
    let alive = true;
    if (propose || mayApply)
      void api
        .request<{ patches: Suggestion[] }>("patches?status=proposed")
        .then((r) => {
          if (alive) setPatches(r.patches.filter((p) => p.baseRevisionId === t.revisionId));
        })
        .catch(() => {
          if (alive && !api.signal.aborted) warn(true);
        });
    return () => {
      alive = false;
    };
  }, [api, propose, t, mayApply]);
  useEffect(() => {
    active.current = selection;
    respond("");
    write("");
    return () => {
      active.current = undefined;
    };
  }, [selection]);
  const actions = [
    ["summarize", "总结", ScanText],
    ["check", "查错", SpellCheck],
    ["rewrite", "改写", WandSparkles],
    ["annotate", "批注", TextQuote],
  ] as const;
  const disabled = pending || !selection || dirty;
  return (
    <div className="flex flex-col gap-5">
      <section>
        <h3 className="mb-2 flex items-center gap-2 font-semibold">
          <MapPin className="size-4 text-primary" />
          {selection ? anchorLabel(selection.anchor) : "选择正文或页面"}
        </h3>
        {selection?.excerpt && (
          <blockquote className="mb-3 line-clamp-4 border-s-2 border-primary ps-3 text-muted-foreground">
            {visibleLabel(selection.excerpt)}
          </blockquote>
        )}
        {dirty && <p className="mb-2 text-muted-foreground">请先保存本次修改，再处理选区。</p>}
        <div className="grid grid-cols-2 gap-1.5">
          {actions.map(
            ([action, label, Icon]) =>
              (action !== "rewrite" || propose) &&
              (action !== "annotate" || canComment(t)) && (
                <Button
                  key={action}
                  variant="secondary"
                  disabled={disabled}
                  onClick={() =>
                    void run(async () => {
                      if (!selection) return;
                      const result = await api.assist(selection.anchor, action);
                      if (active.current !== selection) return;
                      respond(result.text);
                      if (action === "annotate") write(result.text);
                      if (action === "rewrite" && result.proposal && propose) {
                        const { ops, rationale } = result.proposal;
                        if (!Array.isArray(ops) || ops.length < 1 || ops.length > 200 || !rationale)
                          throw Error("建议不完整");
                        const proposal = { ...base(t), ops, rationale };
                        const reply = await api.request<{
                          patchId: string;
                          status: string;
                          currentRevisionId: string;
                          mainRevisionMutated: false;
                        }>("ai/propose-patch", proposal);
                        if (
                          reply.status !== "proposed" ||
                          reply.currentRevisionId !== t.revisionId ||
                          reply.mainRevisionMutated !== false ||
                          !reply.patchId
                        )
                          throw Error("建议状态已变化");
                        setPatches((old) => [{ ...proposal, patchId: reply.patchId }, ...old]);
                      }
                    })
                  }
                >
                  <Icon />
                  {label}
                </Button>
              ),
          )}
        </div>
        {answer && <p className="mt-3 whitespace-pre-wrap">{visibleLabel(answer)}</p>}
      </section>
      {canComment(t) && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (disabled || !selection || !draft.trim()) return;
            void run(async () => {
              const result = await api.annotate(selection.anchor, draft.trim());
              if (!result.annotation || !annotationKey(result.annotation))
                throw Error("批注提交未确认");
              update([...annotations, result.annotation]);
              write("");
            });
          }}
        >
          <textarea
            aria-label="批注内容"
            placeholder="为选区写批注…"
            rows={3}
            maxLength={4000}
            className="w-full resize-none rounded-lg bg-muted p-3"
            value={draft}
            onChange={(e) => write(e.target.value)}
          />
          <Button
            type="submit"
            variant={t.derivedPerm === "comment" ? "default" : "secondary"}
            disabled={disabled || !draft.trim()}
            className="mt-2 w-full"
          >
            <MessageSquarePlus />
            提交批注
          </Button>
        </form>
      )}
      {failure && <p role="status">暂时无法读取修订建议。</p>}
      {patches.map((p) => (
        <article key={p.patchId} className="space-y-3 border-t pt-4">
          <h3 className="font-semibold">修订建议</h3>
          <p className="whitespace-pre-wrap text-muted-foreground">{visibleLabel(p.rationale)}</p>
          {p.ops.map((op, i) => (
            <div key={i} className="space-y-2">
              <Button variant="ghost" className="max-w-full" onClick={() => highlight(op.anchor)}>
                <MapPin />
                <span className="truncate">{anchorLabel(op.anchor)}</span>
              </Button>
              <del className="block text-destructive">{visibleLabel(op.beforeText)}</del>
              <ins className="block text-success no-underline">{visibleLabel(op.afterText)}</ins>
            </div>
          ))}
          {mayApply && (
            <div className="flex gap-2">
              <Button
                variant="secondary"
                disabled={dirty || pending}
                onClick={() =>
                  void run(async () => {
                    await api.review(p, true);
                  }, true)
                }
              >
                <Check />
                采纳
              </Button>
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() =>
                  void run(async () => {
                    await api.review(p, false);
                    setPatches((old) => old.filter((x) => x.patchId !== p.patchId));
                  })
                }
              >
                <X />
                拒绝
              </Button>
            </div>
          )}
        </article>
      ))}
      {annotations.length > 0 && (
        <section className="space-y-3 border-t pt-4">
          <h3 className="font-semibold">批注 · {annotations.length}</h3>
          {annotations.map((note) => (
            <button
              key={annotationKey(note)}
              type="button"
              className="block w-full rounded-md py-2 text-left hover:bg-accent"
              onClick={() => highlight(note.anchor)}
            >
              <span className="mb-1 block text-label text-muted-foreground">
                {visibleLabel(note.actorName ?? "审阅人")} · {anchorLabel(note.anchor)}
              </span>
              <span className="block whitespace-pre-wrap">
                {visibleLabel(annotationText(note))}
              </span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
