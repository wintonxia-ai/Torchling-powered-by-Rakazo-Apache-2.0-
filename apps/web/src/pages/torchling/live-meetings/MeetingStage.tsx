import type { LiveMeetingSeat, LiveMeetingSeatState } from "@rakazo/contracts/live-meetings";

const stateLabel: Record<LiveMeetingSeatState, string> = {
  joining: "正在入会",
  admitted: "已入会",
  listening: "静默听会中",
  queued: "整理观点中",
  inferring: "整理观点中",
  speaking: "发言中",
  interrupted: "已停止",
  evicted: "已请出",
  left: "已离开",
};

export function MeetingStage({
  seats,
  ownerNames,
  activeSpeaker,
  sharing,
  compact = false,
}: {
  seats: LiveMeetingSeat[];
  ownerNames?: Record<string, string>;
  activeSpeaker?: string | null;
  sharing?: boolean;
  compact?: boolean;
}) {
  const humans = seats.filter((seat) => seat.kind === "human");
  const bots = seats.filter((seat) => seat.kind === "bot");
  const focus =
    humans.find((seat) => seat.kind === "human" && seat.userId === activeSpeaker) ?? humans[0];
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3" data-testid="meeting-stage">
      <div className="min-h-40 flex-1 rounded-xl border bg-muted/30 p-4">
        {sharing ? (
          <p className="font-medium">屏幕共享主画面</p>
        ) : (
          <p className="font-medium">
            {focus && focus.kind === "human" ? focus.name : "等待发言人"}
          </p>
        )}
        <p className="mt-2 text-caption text-muted-foreground">默认关闭摄像头，按需开启。</p>
      </div>
      {!compact && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
          {humans.map((seat) =>
            seat.kind === "human" ? (
              <div key={seat.seatId} className="rounded-lg border bg-card px-3 py-2 text-body-sm">
                {seat.name}
              </div>
            ) : null,
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2" data-testid="bot-seats">
        {bots.map((bot) =>
          bot.kind === "bot" ? (
            <div
              key={bot.seatId}
              className={
                "rounded-full border px-3 py-1 text-caption " +
                (bot.state === "speaking" ? "border-primary" : "")
              }
            >
              {bot.name} · 归属人：{ownerNames?.[bot.broughtByUserId] ?? bot.broughtByUserId} 的助手
              · {stateLabel[bot.state]}
              {bot.state === "speaking" ? " · 声波环" : ""}
            </div>
          ) : null,
        )}
      </div>
    </section>
  );
}
