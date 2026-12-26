import type { VisualStudioCardBlock } from "@rakazo/contracts";
import type { VisualCard } from "@rakazo/contracts/visual-studio";
import { VisualCardSchema } from "@rakazo/contracts/visual-studio";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SectionHeading,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useCompanionHost } from "../../shell-v3/workbench/companion-host-adapter";
import { cardKey, useVisualConversation } from "../../shell-v3/workbench/companion-session";
import { getVisualSession, isMonotonicVisualUpdate } from "./api";
import { VisualFinalPreview } from "./VisualFinalPreview";
import { VisualPreview } from "./VisualPreview";

export type VisualStudioCardProps = {
  block?: VisualStudioCardBlock;
  visualCard?: VisualCard;
  onOpenCompanion?: (sessionId: string) => void;
  onOpenAsset?: (asset: { entryId?: string; docAssetId?: string }) => void;
  onReuseStyle?: (sessionId: string) => void;
};

function asCard(block?: VisualStudioCardBlock, visualCard?: VisualCard): VisualCard | null {
  const source = visualCard ?? (block ? withoutKind(block) : undefined);
  if (!source) return null;
  const parsed = VisualCardSchema.safeParse(source);
  return parsed.success ? parsed.data : null;
}

export function mergeVisualStudioCard(prev: VisualCard, next: VisualCard): VisualCard {
  if (prev.sessionId !== next.sessionId) return next;
  return isMonotonicVisualUpdate(prev, next) ? next : prev;
}

export function VisualStudioCard({
  block,
  visualCard,
  onOpenCompanion,
  onOpenAsset,
  onReuseStyle,
}: VisualStudioCardProps) {
  const incoming = asCard(block, visualCard);
  const [displayed, setDisplayed] = useState<VisualCard | null>(incoming);
  const incomingKey = incoming
    ? `${incoming.sessionId}:${incoming.currentRoundNo}:${incoming.stateVersion}:${incoming.status}`
    : "";

  useEffect(() => {
    if (!incoming) return;
    setDisplayed((prev) => (prev ? mergeVisualStudioCard(prev, incoming) : incoming));
  }, [incomingKey]);

  if (!displayed) return null;
  const approved = displayed.status === "approved";
  const tags = approved ? [] : (displayed.elementTags?.slice(0, 3) ?? []);
  const open = () =>
    approved
      ? onOpenAsset?.(
          displayed.finalEntryId
            ? { entryId: displayed.finalEntryId }
            : { docAssetId: displayed.finalDocAssetId },
        )
      : onOpenCompanion?.(displayed.sessionId);
  const action = approved ? "在微盘查看高清终版" : "打开视觉工作台";
  const picture = "block size-full object-contain";
  return (
    <article
      className="w-full min-w-0 max-w-[480px] overflow-hidden rounded-2xl border border-border bg-card text-foreground"
      data-testid="visual-studio-card"
      data-session-id={displayed.sessionId}
      data-round={displayed.currentRoundNo}
      data-status={displayed.status}
      data-state-version={displayed.stateVersion}
    >
      {approved || displayed.previewUrl ? (
        <button
          type="button"
          className="grid aspect-video max-h-[270px] w-full cursor-pointer place-items-center overflow-hidden border-b border-border bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-accent"
          onClick={open}
          aria-label={approved ? "查看终版大图" : "查看草稿大图"}
        >
          {approved ? (
            <VisualFinalPreview
              key={displayed.sessionId}
              entryId={displayed.finalEntryId}
              docAssetId={displayed.finalDocAssetId}
              alt={displayed.title}
              className={picture}
            />
          ) : displayed.previewUrl ? (
            <VisualPreview
              src={displayed.previewUrl}
              alt={displayed.title}
              className={picture}
              data-testid="visual-studio-card-thumb"
            />
          ) : null}
        </button>
      ) : null}
      <div className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
        <div className="flex min-w-0 items-center gap-2">
          <SectionHeading variant="title" className="min-w-0 truncate">
            {displayed.title}
          </SectionHeading>
          <span
            className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-label ${approved ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"}`}
          >
            {approved
              ? "已通过终版"
              : displayed.currentRoundNo
                ? `预览稿 v${displayed.currentRoundNo}`
                : "待生成"}
          </span>
          {tags.length ? (
            <span className="min-w-0 truncate text-label text-muted-foreground">
              {tags.join("、")}
            </span>
          ) : null}
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant={approved ? "default" : "outline"}
            className="min-w-0"
            data-testid={approved ? "visual-studio-open-final" : "visual-studio-open-pane"}
            onClick={open}
          >
            <span className="truncate">{action}</span>
          </Button>
          {approved ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button type="button" variant="ghost" size="sm" aria-label="更多" />}
              >
                更多
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onClick={() => onReuseStyle?.(displayed.sessionId)}>
                  复用同款风格
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function withoutKind({ kind: _, ...card }: VisualStudioCardBlock) {
  return card;
}

export function ConnectedVisualCard({ card }: { card: VisualCard }) {
  const host = useVisualConversation();
  const store = useCompanionHost();
  const [notice, setNotice] = useState("");
  const { sessionId } = card;
  const result = useQuery({
    queryKey: host ? cardKey(host.conversation, sessionId) : ["visual-studio", "disabled"],
    enabled: !!host,
    initialData: card,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      if (!host) throw new Error("未选择会话");
      const next = await getVisualSession(host.conversation, sessionId);
      const { scope } = next;
      if (
        (scope.scopeType === "managed_group" ? scope.groupId : scope.threadId) !==
          host.conversation.scopeId ||
        scope.scopeType !== host.conversation.scopeType ||
        next.sessionId !== sessionId
      )
        throw new Error("会话已变更");
      return VisualCardSchema.strip().parse(next);
    },
  });
  const current = mergeVisualStudioCard(card, result.data);
  async function open(recipe: boolean) {
    const entryId = recipe ? current.recipeEntryId : current.finalEntryId;
    const docAssetId = recipe ? current.recipeDocAssetId : current.finalDocAssetId;
    try {
      const asset = entryId ? { entryId, recipe } : docAssetId ? { docAssetId, recipe } : null;
      if (asset) await store?.openAsset(asset);
      setNotice("");
    } catch {
      setNotice("无法打开微盘文件，请核对访问权限");
    }
  }
  return (
    <>
      <VisualStudioCard
        visualCard={current}
        onOpenCompanion={host?.open}
        onOpenAsset={() => void open(false)}
        onReuseStyle={() => void open(true)}
      />
      {notice ? <span role="status">{notice}</span> : null}
    </>
  );
}
