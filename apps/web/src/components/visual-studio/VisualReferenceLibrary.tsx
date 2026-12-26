import type { VisualReferenceItem } from "@rakazo/contracts/visual-studio";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Input,
  SectionHeading,
} from "@rakazo/ui-web";
import { useState } from "react";
import { VisualPreview } from "./VisualPreview";
import type { ElementDecision, VisualDraftScope } from "./visual-draft-store";
import { elementChoiceKey, useVisualDraft, visualDraftStore } from "./visual-draft-store";

export type VisualReferenceLibraryProps = {
  scope: VisualDraftScope;
  references: VisualReferenceItem[];
  onSearch?: (query: string) => void;
  onRestartUnderlay?: (refId: string) => void;
};

const DECISIONS: { value: ElementDecision; label: string }[] = [
  { value: "default", label: "默认" },
  { value: "want", label: "+要" },
  { value: "avoid", label: "-不要" },
];

export function VisualReferenceLibrary({
  scope,
  references,
  onSearch,
  onRestartUnderlay,
}: VisualReferenceLibraryProps) {
  const draft = useVisualDraft(scope);
  const [query, setQuery] = useState("");
  const [pendingRef, setPendingRef] = useState<string | null>(null);

  const requestRestart = (refId: string) => {
    if (draft.hasUnsentSketches) {
      setPendingRef(refId);
      return;
    }
    visualDraftStore.setReferenceId(scope, refId);
    onRestartUnderlay?.(refId);
  };

  return (
    <section className="flex min-h-0 flex-col gap-3" data-testid="visual-reference-library">
      <div className="flex gap-2">
        <Input
          value={query}
          onChange={(event) => {
            const next = event.target.value;
            setQuery(next);
            if (!next.trim()) onSearch?.("");
          }}
          placeholder="检索素材与元素"
          aria-label="检索素材与元素"
        />
        <Button type="button" variant="outline" onClick={() => onSearch?.(query)}>
          检索
        </Button>
      </div>
      <div className="flex flex-col gap-3 overflow-auto">
        {references.map((item) => (
          <article key={item.refId} className="rounded-lg border border-border bg-card p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <SectionHeading variant="title">{item.title}</SectionHeading>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => requestRestart(item.refId)}
              >
                以此参考图重起底图
              </Button>
            </div>
            {item.previewUrl ? (
              <VisualPreview
                src={item.previewUrl}
                alt={item.title}
                className="mb-2 max-h-40 w-full rounded-md object-contain"
              />
            ) : null}
            <ul className="flex flex-col gap-2">
              {item.elements.map((element) => {
                const key = elementChoiceKey(item.refId, element.id);
                const current = draft.decisions[key] ?? "default";
                return (
                  <li
                    key={element.id}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="text-body-sm text-foreground">{element.label}</span>
                    <div className="flex gap-1" data-testid={`visual-element-${element.id}`}>
                      {DECISIONS.map((option) => (
                        <Button
                          key={option.value}
                          type="button"
                          size="sm"
                          variant={current === option.value ? "secondary" : "ghost"}
                          data-decision={option.value}
                          onClick={() =>
                            visualDraftStore.setElementDecision(
                              scope,
                              key,
                              option.value,
                              element.label,
                            )
                          }
                        >
                          {option.label}
                        </Button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          </article>
        ))}
      </div>
      <AlertDialog open={pendingRef !== null} onOpenChange={(open) => !open && setPendingRef(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>重起底图将清空未发画笔</AlertDialogTitle>
            <AlertDialogDescription>
              当前画板上还有未发给助手的圈改。确认后会丢掉这些笔触，并改用所选参考图作为新底图。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>返回继续标注</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!pendingRef) return;
                visualDraftStore.clearSketches(scope);
                visualDraftStore.setReferenceId(scope, pendingRef);
                onRestartUnderlay?.(pendingRef);
                setPendingRef(null);
              }}
            >
              确认重起底图
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
