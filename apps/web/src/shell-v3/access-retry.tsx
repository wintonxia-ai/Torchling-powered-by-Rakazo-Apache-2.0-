import { Button } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { Notice } from "../components/Notice";
import { navigationAccess } from "./navigation-cache";

export const verificationTimeout = 10000;

export function sameSession(uid: string, epoch: number) {
  const current = navigationAccess();
  return !current.blocked && current.uid === uid && current.sessionEpoch === epoch;
}

export function retryDirectory(uid: string, epoch: number, failures: number, error: Error) {
  return failures === 0 && error.name === "TimeoutError" && sameSession(uid, epoch);
}

// This component has no send callback. It can only refresh the roster and
// thread. The parent keeps the composer unmounted until the target matches.
export function WaitingForTarget({ refresh }: { refresh: () => void }) {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (expired) return;
    const timer = setTimeout(() => setExpired(true), verificationTimeout);
    return () => clearTimeout(timer);
  }, [expired]);
  if (!expired)
    return (
      <p role="status" className="p-4 text-body-sm text-muted-foreground">
        正在核对指定 Bot 的会话，暂时无法发送。
      </p>
    );
  return (
    <Notice tone="warning">
      会话核对超时，仍无法发送。
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          setExpired(false);
          refresh();
        }}
      >
        重新核对
      </Button>
    </Notice>
  );
}
