import { Button, Popover, PopoverContent, PopoverTrigger } from "@rakazo/ui-web";
import { useEffect } from "react";
import { useCompanionHost } from "../../shell-v3/workbench/companion-host-adapter";
import { chipToneClass } from "./palette";
import type { VisualDraftScope } from "./visual-draft-store";
import { useVisualDraft, visualDraftStore } from "./visual-draft-store";

export type CompanionDraftTrayProps = {
  scope: VisualDraftScope;
  viewportHeight?: number;
  humanMentionOnly?: boolean;
};

export function companionReviewFirst(hasActionableChanges: boolean): boolean {
  return hasActionableChanges;
}

export function companionAllowsEmptySubmit(
  hasActionableChanges: boolean,
  humanMentionOnly = false,
): boolean {
  return hasActionableChanges && !humanMentionOnly;
}

export function CompanionDraftTray({
  scope,
  viewportHeight,
  humanMentionOnly = false,
}: CompanionDraftTrayProps) {
  const draft = useVisualDraft(scope);
  const height = viewportHeight ?? (typeof window === "undefined" ? 900 : window.innerHeight);
  const capClass = height <= 760 ? "max-h-[40px]" : "max-h-[76px]";

  if (!draft.hasActionableChanges) {
    return (
      <div
        data-testid="companion-draft-tray"
        data-empty="true"
        aria-hidden="true"
        className="h-0 max-h-0 overflow-hidden"
        style={{ height: 0, maxHeight: 0 }}
      />
    );
  }

  if (humanMentionOnly) {
    return (
      <div
        data-testid="companion-draft-tray"
        data-stashed="true"
        className={`${capClass} overflow-hidden rounded-md bg-muted px-2 py-1 text-label text-muted-foreground`}
      >
        仅群内沟通，画板草稿已暂存
      </div>
    );
  }

  const chips = draft.summaryChips;
  const visible = chips.slice(0, height <= 760 ? 3 : 6);
  const hidden = chips.slice(visible.length);

  return (
    <div
      data-testid="companion-draft-tray"
      data-empty="false"
      className={`${capClass} flex flex-wrap items-center gap-1 overflow-hidden`}
    >
      {visible.map((chip) => (
        <fieldset
          key={`${chip.kind}:${chip.id}`}
          data-testid={`companion-chip-${chip.kind}-${chip.id}`}
          className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-label text-foreground"
          onMouseEnter={() => {
            if (chip.kind === "sketch") visualDraftStore.setHoverGroup(scope, chip.id);
          }}
          onMouseLeave={() => {
            if (chip.kind === "sketch") visualDraftStore.setHoverGroup(scope, null);
          }}
        >
          {chip.kind === "sketch" && chip.colorToken ? (
            <span
              className={`inline-block size-2 rounded-full ${chipToneClass(chip.colorToken)}`}
            />
          ) : null}
          {chip.label}
          {chip.kind === "conflict" ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => visualDraftStore.resolveConflict(scope, chip.id, "replace")}
              >
                留新弃旧
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => visualDraftStore.resolveConflict(scope, chip.id, "keep_both")}
              >
                两处都要
              </Button>
            </>
          ) : null}
          {chip.removable ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={`移除 ${chip.label}`}
              onClick={() => {
                if (chip.kind === "sketch") visualDraftStore.removeGroup(scope, chip.id);
                else visualDraftStore.setElementDecision(scope, chip.id, "default", chip.label);
              }}
            >
              ×
            </Button>
          ) : null}
        </fieldset>
      ))}
      {hidden.length > 0 ? (
        <Popover>
          <PopoverTrigger render={<Button type="button" variant="ghost" size="xs" />}>
            {`+${hidden.length} 项`}
          </PopoverTrigger>
          <PopoverContent>
            <ul className="flex flex-col gap-1">
              {hidden.map((chip) => (
                <li key={`${chip.kind}:${chip.id}`} className="text-label text-foreground">
                  {chip.label}
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => visualDraftStore.clearAll(scope)}
      >
        清空草稿
      </Button>
    </div>
  );
}

export function ConnectedDraftTray(props: CompanionDraftTrayProps) {
  const { scope } = props;
  const draft = useVisualDraft(scope);
  const host = useCompanionHost();
  useEffect(() => {
    const old = host?.getSnapshot().draftContext;
    if (
      !old ||
      old.sessionId !== scope.sessionId ||
      old.hasActionableChanges === draft.hasActionableChanges
    )
      return;
    host?.setDraftContext({
      ...old,
      hasActionableChanges: draft.hasActionableChanges,
      hasUnsentSketches: draft.hasUnsentSketches,
      summaryChips: draft.summaryChips,
    });
  }, [draft, host, scope.sessionId]);
  return <CompanionDraftTray {...props} />;
}
