import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BotCommunicationPassportCard,
  HttpDataAdapter,
  TorchlingMount,
} from "../../../vendor/torchlink-mount";
import "../../../vendor/torchlink-mount/style.css";
import { BotMailboxProvisionBar } from "./BotMailboxProvisionBar";
import { adapterOptions, apiBaseUrl } from "./connection";

function useAdapter(spaceId?: string) {
  return useMemo(() => new HttpDataAdapter(adapterOptions(spaceId)), [spaceId]);
}

type Startup = (result: "ready" | "failed") => void;

// The mount has no ready callback. Observe its own validated reads without issuing
// a second session request or inspecting rendered text. Leave access denials to the mount.
class MailAdapter extends HttpDataAdapter {
  private readonly pending = new Set(["session", "control", "sync"]);
  constructor(
    spaceId: string,
    signal: AbortSignal,
    private readonly settle: Startup,
  ) {
    super(adapterOptions(spaceId, signal));
  }

  private async observe(step: string, request: Promise<unknown>) {
    if (!this.pending.has(step)) return request;
    try {
      const result = await request;
      if (this.pending.delete(step) && !this.pending.size) this.settle("ready");
      return result;
    } catch (error) {
      if (this.pending.size) {
        this.pending.clear();
        const denied =
          error instanceof Error &&
          "code" in error &&
          (error.code === "401_UNAUTHENTICATED" || error.code === "403_FORBIDDEN");
        this.settle(denied ? "ready" : "failed");
      }
      throw error;
    }
  }

  override getSessionMe() {
    return this.observe("session", super.getSessionMe());
  }
  override getControlPlaneHealth(signal?: AbortSignal) {
    return this.observe("control", super.getControlPlaneHealth(signal));
  }
  override getMailboxSyncHealth(mailboxId: string) {
    return this.observe("sync", super.getMailboxSyncHealth(mailboxId));
  }
}

export function Mail({ spaceId, onStartup }: { spaceId: string; onStartup: Startup }) {
  const navigate = useNavigate();
  const [adapter, setAdapter] = useState<MailAdapter>();
  useEffect(() => {
    const controller = new AbortController();
    setAdapter(
      new MailAdapter(spaceId, controller.signal, (result) => {
        if (!controller.signal.aborted) onStartup(result);
      }),
    );
    return () => controller.abort();
  }, [spaceId, onStartup]);
  const openBot = useCallback(
    (botId?: string) =>
      navigate(
        botId && botId !== "." && botId !== ".."
          ? `/w/org/ai-orgs/bots/${encodeURIComponent(botId)}?panel=card`
          : "/w/org/ai-orgs",
      ),
    [navigate],
  );
  if (!adapter) return null;
  return (
    <TorchlingMount
      hostMode="torchling-embedded"
      apiBaseUrl={apiBaseUrl}
      adapter={adapter}
      onNavigateToHostOrgBot={openBot}
    />
  );
}
export function Passport({
  botId,
  spaceId,
  canEdit,
}: {
  botId: string;
  spaceId: string;
  canEdit: boolean;
}) {
  const [version, refresh] = useState(0);
  const onSynced = useCallback(() => refresh((v) => v + 1), []);
  return (
    <>
      <BotMailboxProvisionBar spaceId={spaceId} botId={botId} onSynced={onSynced} />
      <BotCommunicationPassportCard
        key={version}
        botId={botId}
        canEdit={canEdit}
        adapter={useAdapter(spaceId)}
      />
    </>
  );
}
