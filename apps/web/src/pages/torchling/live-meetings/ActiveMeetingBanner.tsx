import { useState } from "react";
import { Link } from "react-router-dom";
import { useEventListener } from "../../../lib/use-event-listener";
import { liveMeetingRoomPath } from "./client";
import { PreJoinDialog } from "./PreJoinDialog";

function typingInField(target: EventTarget | null) {
  if (!(target instanceof HTMLElement) && !(document.activeElement instanceof HTMLElement)) {
    return false;
  }
  const el = (document.activeElement as HTMLElement | null) ?? (target as HTMLElement | null);
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function ActiveMeetingBanner({
  meetingId,
  spaceId,
  title,
  visible,
  enabled = true,
}: {
  meetingId: string;
  spaceId: string;
  title: string;
  visible: boolean;
  enabled?: boolean;
}) {
  const [joinOpen, setJoinOpen] = useState(false);
  useEventListener(window, "keydown", (event) => {
    if (!enabled) return;
    if (!(event.ctrlKey || event.metaKey) || (event.key !== "k" && event.key !== "K")) return;
    if (typingInField(event.target)) return;
    event.preventDefault();
    setJoinOpen(true);
  });
  return (
    <>
      {visible && (
        <div
          className="sticky top-0 z-50 flex items-center justify-between gap-2 bg-primary px-3 py-2 text-body-sm text-primary-foreground"
          data-testid="active-meeting-banner"
        >
          <span>正在会议中 · {title}</span>
          <Link
            className="rounded-md bg-secondary px-3 py-1 text-secondary-foreground"
            to={liveMeetingRoomPath(meetingId, spaceId)}
          >
            回到会议
          </Link>
        </div>
      )}
      {joinOpen && (
        <PreJoinDialog spaceId={spaceId} mode="join" onClose={() => setJoinOpen(false)} />
      )}
    </>
  );
}
