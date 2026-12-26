import { useNow } from "@rakazo/chat-ui/hooks";
import type { LiveMeetingSeat, LiveMeetingSummary } from "@rakazo/contracts/live-meetings";
import { Button } from "@rakazo/ui-web";
import { useState } from "react";

function durationLabel(startedAt: string | null, now: number) {
  if (!startedAt) return "00:00";
  const elapsed = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const ss = String(elapsed % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

export function LiveMeetingTopBar({
  meeting,
  seats,
  ownerNames,
}: {
  meeting: LiveMeetingSummary;
  seats: LiveMeetingSeat[];
  ownerNames?: Record<string, string>;
}) {
  const now = useNow(1000);
  const [open, setOpen] = useState(false);
  const bots = seats.filter((seat) => seat.kind === "bot");
  return (
    <header className="flex flex-wrap items-center gap-2 border-b bg-card px-3 py-2 text-body-sm">
      <h1 className="min-w-0 truncate font-semibold">{meeting.title}</h1>
      <span className="tabular-nums text-muted-foreground">
        {durationLabel(meeting.startedAt, now)}
      </span>
      <Button
        size="sm"
        variant="outline"
        onClick={() => void navigator.clipboard?.writeText(meeting.meetingNumber)}
      >
        复制会议号 {meeting.meetingNumber}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        data-testid="shared-transcript-badge"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        共享转写运行中 · {bots.length} 位 Bot 静默听会
      </Button>
      {open && (
        <ul className="w-full rounded-lg border bg-background p-2" data-testid="in-room-bots">
          {bots.length === 0 ? (
            <li className="text-muted-foreground">当前没有 Bot 在房听会。</li>
          ) : (
            bots.map((bot) =>
              bot.kind === "bot" ? (
                <li key={bot.seatId}>
                  {bot.name} · 归属人：{ownerNames?.[bot.broughtByUserId] ?? bot.broughtByUserId}
                </li>
              ) : null,
            )
          )}
        </ul>
      )}
    </header>
  );
}
