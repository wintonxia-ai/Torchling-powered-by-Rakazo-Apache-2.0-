import type { LiveMeetingSummary } from "@rakazo/contracts/live-meetings";
import { Button } from "@rakazo/ui-web";
import { Video } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { LiveMeetingCardPayload } from "./client";
import { liveMeetingRoomPath } from "./client";
import { PreJoinDialog } from "./PreJoinDialog";

export function GroupLiveMeetingButton({ spaceId, groupId }: { spaceId: string; groupId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        aria-label="发起在线会议"
        data-testid="group-live-meeting-button"
        onClick={() => setOpen(true)}
      >
        <Video className="size-4" />
        在线会议
      </Button>
      {open && (
        <PreJoinDialog
          spaceId={spaceId}
          groupId={groupId}
          mode="create"
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

export function GroupMeetingCard({
  card,
  spaceId,
}: {
  card: LiveMeetingCardPayload | LiveMeetingSummary;
  spaceId: string;
}) {
  const ended = card.state === "ended";
  const meetingId = "meetingId" in card ? card.meetingId : "";
  const todos = "todoCount" in card ? card.todoCount : 0;
  return (
    <article
      className="w-full max-w-md rounded-xl border bg-card p-3 text-body-sm"
      data-testid="group-meeting-card"
    >
      <p className="font-medium">{card.title}</p>
      {ended ? (
        <p>会议已结束 · 查看纪要与 {todos} 项待办</p>
      ) : (
        <p className="text-muted-foreground">
          在会 {card.humanCount} 人 · {card.botCount} 位 Bot
        </p>
      )}
      <Link className="mt-2 inline-block underline" to={liveMeetingRoomPath(meetingId, spaceId)}>
        {ended ? "查看纪要" : "加入会议"}
      </Link>
    </article>
  );
}
