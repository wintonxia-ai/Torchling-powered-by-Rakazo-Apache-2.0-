import type { LiveMeetingTranscript, LiveMeetingVisualCard } from "@rakazo/contracts/live-meetings";
import { Button } from "@rakazo/ui-web";
import { useState } from "react";

export type MeetingCardItem = {
  turnId: string;
  botName: string;
  card: LiveMeetingVisualCard;
  tools?: { tool: string; status: string }[];
};

export function MeetingSidePanel({
  transcripts,
  cards,
  chat,
  compact = false,
}: {
  transcripts: LiveMeetingTranscript[];
  cards: MeetingCardItem[];
  chat?: { id: string; author: string; text: string }[];
  compact?: boolean;
}) {
  const [tab, setTab] = useState<"transcript" | "cards" | "chat">(
    compact ? "transcript" : "transcript",
  );
  return (
    <aside
      className={`flex min-h-0 min-w-0 flex-col border-s bg-card ${compact ? "w-full" : "w-80 shrink-0"}`}
      data-testid="meeting-side-panel"
    >
      <div className="flex gap-1 border-b p-2">
        {(
          [
            ["transcript", "实时听记"],
            ["cards", "Bot 卡片"],
            ["chat", "聊天"],
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            size="sm"
            variant={tab === id ? "secondary" : "ghost"}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 text-body-sm">
        {tab === "transcript" &&
          (transcripts.length === 0 ? (
            <p className="text-muted-foreground">等待分人字幕…</p>
          ) : (
            <ol className="space-y-2">
              {transcripts.map((row) => (
                <li key={row.seq}>
                  <span className="text-caption text-muted-foreground">
                    [{row.speakerName} {new Date(row.startedAtMs).toLocaleTimeString()}]
                  </span>{" "}
                  {row.text}
                </li>
              ))}
            </ol>
          ))}
        {tab === "cards" &&
          (cards.length === 0 ? (
            <p className="text-muted-foreground">还没有 Bot 卡片。</p>
          ) : (
            cards.map((item) => (
              <article key={item.turnId} className="mb-3 rounded-lg border p-3">
                <h3 className="font-medium">
                  {item.botName} · {item.card.title}
                </h3>
                {item.tools?.map((tool) => (
                  <p key={tool.tool + tool.status} className="text-caption text-muted-foreground">
                    只读工具 {tool.tool} · {tool.status}
                  </p>
                ))}
                <p className="mt-2 whitespace-pre-wrap">{item.card.body}</p>
                {item.card.references.map((ref) => (
                  <p key={ref.fileId} className="text-caption">
                    微盘 · {ref.label}
                  </p>
                ))}
              </article>
            ))
          ))}
        {tab === "chat" &&
          (chat?.length ? (
            chat.map((row) => (
              <p key={row.id}>
                <strong>{row.author}</strong> {row.text}
              </p>
            ))
          ) : (
            <p className="text-muted-foreground">会中文字聊天仅作补充，不驱动 Bot 发言。</p>
          ))}
      </div>
    </aside>
  );
}
