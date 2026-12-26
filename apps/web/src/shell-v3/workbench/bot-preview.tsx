import { useTimeout } from "@rakazo/chat-ui/hooks";
import { BotAvatar } from "@rakazo/ui-web";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEventListener } from "../../lib/use-event-listener";
import { useKeepAliveActive } from "../KeepAliveHost";
import { previewText } from "./service-previews";
import type { Card } from "./target";

function duty(card: Card) {
  if (card.mode === "private")
    return card.leader ? "协助安排个人事务与跟进任务" : "协助处理私人空间的专项任务";
  if (card.mode === "organization")
    return card.leader ? "统筹组织分工与任务进度" : "参与组织协作并执行分配的任务";
  return card.label === "项目岗" ? "协助推进项目任务与交付" : "为企业成员提供公共服务";
}

export function BotPreview({
  id,
  card,
  anchor,
  keyboard,
  dismiss,
}: {
  id: string;
  card: Card;
  anchor: HTMLAnchorElement;
  keyboard: boolean;
  dismiss: () => void;
}) {
  const slotActive = useKeepAliveActive();
  const [hovered, setHovered] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useTimeout(() => setHovered(true), keyboard ? null : 120);
  const visible = hovered || keyboard;
  const position = () => {
    const popup = ref.current;
    const rail = anchor.closest("aside");
    if (!popup || !rail) return;
    const tile = anchor.getBoundingClientRect();
    const bounds = rail.getBoundingClientRect();
    const region = anchor.closest("[data-workbench-scroll]")?.getBoundingClientRect();
    popup.hidden =
      !!region && (!tile.width || tile.bottom < region.top || tile.top > region.bottom);
    const { width, height } = popup.getBoundingClientRect();
    const clamp = (v: number, limit: number) => Math.max(8, Math.min(v, limit - 8));
    // Stay next to the tile while extending beyond even a fully widened directory.
    const left = Math.max(tile.right + 6, bounds.right + 64 - width);
    popup.style.left = `${clamp(left, window.innerWidth - width)}px`;
    const maxTop = Math.max(8, window.innerHeight - height - 104);
    popup.style.top = `${Math.max(8, Math.min(tile.top + (tile.height - height) / 2, maxTop))}px`;
  };
  useLayoutEffect(() => {
    const popup = ref.current;
    if (!popup) return;
    position();
    const observer = new ResizeObserver(position);
    observer.observe(anchor);
    observer.observe(popup);
    return () => observer.disconnect();
  }, [anchor, visible]);
  useEventListener(slotActive ? window : null, "resize", position);
  useEventListener(slotActive ? window : null, "scroll", dismiss, true);
  useEventListener(slotActive ? window : null, "pointerdown", dismiss);
  useEventListener(slotActive ? window : null, "blur", dismiss);
  useEventListener(slotActive ? window : null, "keydown", (e) => {
    if (e.key === "Escape") dismiss();
  });
  if (!visible) return null;
  const time = card.lastVisibleActivityAt;
  return createPortal(
    <div
      ref={ref}
      id={id}
      role="tooltip"
      className="pointer-events-none fixed z-[70] w-80 max-w-[calc(100vw-16px)] rounded-xl border border-foreground/15 bg-popover px-3 py-2.5 text-popover-foreground shadow-xl"
    >
      <div className="flex items-center gap-1.5">
        <BotAvatar
          activity="idle"
          size={22}
          identity={card.botId}
          color={card.color}
          avatarSet={card.avatarSet}
          className="overflow-hidden rounded-full"
        />
        <strong className="min-w-0 flex-1 text-body-sm font-semibold [overflow-wrap:anywhere]">
          {card.name}
        </strong>
        <span className="shrink-0 rounded-md bg-secondary px-1.5 text-caption text-secondary-foreground">
          {card.mode === "organization" && card.leader ? "AI 组织负责人" : card.label}
        </span>
        {time && (
          <time
            dateTime={time}
            className="shrink-0 text-caption tabular-nums text-muted-foreground"
          >
            {new Date(time).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
          </time>
        )}
      </div>
      {card.workspace && (
        <p className="mt-1 text-caption text-muted-foreground">{card.workspace}</p>
      )}
      <p className="mt-1 line-clamp-2 text-body-sm text-muted-foreground [overflow-wrap:anywhere]">
        {previewText(card.preview) || duty(card)}
      </p>
    </div>,
    document.body,
  );
}
