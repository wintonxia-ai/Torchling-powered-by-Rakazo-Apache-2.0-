import { Sheet, SheetContent, SheetTitle } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useState } from "react";
import { useEventListener } from "../../lib/use-event-listener";

export function useConversationPanel(defaultOpen = true) {
  const [media] = useState(() => window.matchMedia?.("(max-width: 1279px)"));
  const [compact, setCompact] = useState(Boolean(media?.matches));
  const [pinned, setPinned] = useState(defaultOpen);
  const [drawer, setDrawer] = useState(false);
  useEventListener(media, "change", (event) => {
    setCompact(event.matches);
    setDrawer(false);
  });
  return { compact, open: compact ? drawer : pinned, setOpen: compact ? setDrawer : setPinned };
}
export function ConversationPanel({
  panel,
  title,
  children,
}: {
  panel: ReturnType<typeof useConversationPanel>;
  title: string;
  children: ReactNode;
}) {
  if (!panel.compact) return panel.open ? children : null;
  return (
    <Sheet open={panel.open} onOpenChange={panel.setOpen}>
      <SheetContent className="overflow-y-auto bg-dialog motion-reduce:transition-none [&>aside]:w-full [&>aside]:border-0">
        <SheetTitle className="sr-only">{title}</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  );
}
export function Identity({ name, bot = false }: { name: string; bot?: boolean }) {
  return (
    <span
      aria-hidden
      className={
        "grid size-8 shrink-0 place-items-center font-semibold text-body-sm " +
        (bot
          ? "rounded-xl bg-tone-violet/15 text-tone-violet"
          : "rounded-full bg-tone-sky/10 text-tone-sky")
      }
    >
      {Array.from(name.trim())[0] || "?"}
    </span>
  );
}
export const bubble = (mine: boolean) =>
  "max-w-full w-fit whitespace-pre-wrap [overflow-wrap:anywhere] rounded-2xl border px-4 py-2.5 text-body leading-relaxed shadow-xs " +
  (mine
    ? "rounded-tr-sm bg-chat-user text-chat-user-foreground border-tone-jade/25"
    : "rounded-tl-sm bg-card border-border");
export function Timestamp({ date }: { date: string }) {
  return (
    <time className="text-caption tabular-nums text-muted-foreground" dateTime={date}>
      {new Date(date).toLocaleString("zh-CN", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })}
    </time>
  );
}
