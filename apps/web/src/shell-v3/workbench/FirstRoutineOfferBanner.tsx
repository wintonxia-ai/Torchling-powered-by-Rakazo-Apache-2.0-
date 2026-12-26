import { useLingui } from "@lingui/react/macro";
import type { ProductEvent } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { useRef, useState } from "react";
import { useQueryUserId, useSave } from "../../lib/query/query";
import {
  navigationKey,
  navigationSignal,
  reportNavigationStatus,
  useNavigationAccess,
} from "../navigation-cache";

type Target = Pick<ProductEvent, "botId" | "spaceId" | "threadId"> & { runId: string };
type OfferProps = {
  event: Pick<ProductEvent, "type" | "botId" | "spaceId" | "threadId" | "payload"> | null;
  /** Open the prefilled draft and resolve true only after the user confirms creation. */
  onEnable: (target: Target) => Promise<boolean>;
};

export function FirstRoutineOfferBanner({ event, onEnable }: OfferProps) {
  const uid = useQueryUserId();
  const access = useNavigationAccess();
  if (!uid || access.blocked || (access.uid && access.uid !== uid) || event?.type !== "thread.meta")
    return null;
  const { notice, patternHash, runId } = event.payload;
  if (
    notice !== "first-routine-offer" ||
    typeof patternHash !== "string" ||
    patternHash.length < 16 ||
    patternHash.length > 128 ||
    typeof runId !== "string" ||
    !runId
  )
    return null;
  const { spaceId, botId, threadId } = event;
  const scope = navigationKey(uid, spaceId);
  const marker = `torchling:routine-offer:${JSON.stringify([scope.org, uid, botId, patternHash])}`;
  return (
    <Offer
      key={JSON.stringify([marker, scope.sessionEpoch])}
      marker={marker}
      patternHash={patternHash}
      target={{ botId, spaceId, threadId, runId }}
      onEnable={onEnable}
    />
  );
}

// The server issues each fingerprint once. Suppress replays of the same thread event too.
function answered(marker: string) {
  try {
    return localStorage.getItem(marker) === "1";
  } catch {
    return false;
  }
}

function Offer({
  marker,
  target,
  patternHash,
  onEnable,
}: {
  marker: string;
  target: Target;
  patternHash: string;
  onEnable: OfferProps["onEnable"];
}) {
  const { t } = useLingui();
  const [hidden, setHidden] = useState(() => answered(marker));
  const created = useRef(false);
  const { sessionEpoch } = useNavigationAccess();
  const reply = useSave({
    save: async (status: "accepted" | "declined") => {
      const signal = navigationSignal();
      if (status === "accepted" && !created.current) {
        created.current = await onEnable(target);
        if (!created.current) return false;
      }
      signal?.throwIfAborted();
      const response = await fetch("/api/torchling/proactive/routine-offer/respond", {
        method: "POST",
        credentials: "same-origin",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ botId: target.botId, patternHash, status }),
      });
      signal?.throwIfAborted();
      if (response.status === 503) return true;
      if (!response.ok) {
        reportNavigationStatus(response.status, sessionEpoch);
        if (response.status !== 404 || (await response.json()).code !== "OFFER_NOT_FOUND")
          throw new Error();
      } else if ((await response.json()).status !== status) throw new Error();
      try {
        localStorage.setItem(marker, "1");
      } catch {
        // The server's terminal state still prevents repeat offers when storage is blocked.
      }
      return true;
    },
    onSaved: (done) => setHidden(done),
    failed: t`例行提示未保存，请重试`,
  });
  if (hidden) return null;
  return (
    <div className="flex min-w-0 items-center gap-1 rounded-lg bg-muted/50 px-2 py-1 text-body-sm text-muted-foreground">
      <span className="me-auto">{t`设为定期例行？`}</span>
      <Button
        type="button"
        size="xs"
        variant="secondary"
        disabled={reply.pending}
        onClick={() => reply.run("accepted")}
      >
        {created.current ? t`重试保存` : t`开启`}
      </Button>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={reply.pending || created.current}
        onClick={() => reply.run("declined")}
      >{t`不再提示`}</Button>
    </div>
  );
}
