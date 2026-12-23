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

export type MailState = "ready" | "failed" | "authorization" | "forbidden";
type Startup = (result: MailState) => void;

function mailOptions(spaceId: string, signal: AbortSignal, settle: Startup) {
  const options = adapterOptions(spaceId, signal);
  return {
    ...options,
    fetchImpl: async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await options.fetchImpl(input, init);
      if (response.ok) return response;
      // The embedded client prints upstream messages verbatim, even after startup.
      const path = new URL(input instanceof Request ? input.url : String(input), location.origin)
        .pathname;
      const admission = path === apiBaseUrl + "/session/me" || path === apiBaseUrl + "/bootstrap";
      if (admission && (response.status === 401 || response.status === 403))
        settle(response.status === 401 ? "authorization" : "forbidden");
      return Response.json(
        {
          message:
            path === apiBaseUrl + "/mail/drafts"
              ? "草稿未保存，请重试。"
              : "企业邮箱暂时不可用，请稍后重试。",
        },
        { status: response.status },
      );
    },
  };
}

// The mount has no ready callback. Observe its own validated reads without issuing
// a second session request or inspecting rendered text.
class MailAdapter extends HttpDataAdapter {
  private readonly pending = new Set(["session", "control", "sync"]);
  constructor(
    spaceId: string,
    signal: AbortSignal,
    private readonly settle: Startup,
  ) {
    super(mailOptions(spaceId, signal, settle));
  }

  private async observe(step: string, request: Promise<unknown>) {
    try {
      const result = await request;
      if (this.pending.delete(step) && !this.pending.size) this.settle("ready");
      return result;
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      const denied =
        step === "session" && (code === "401_UNAUTHENTICATED" || code === "403_FORBIDDEN");
      if (denied || this.pending.size) {
        this.pending.clear();
        this.settle(denied ? (code === "403_FORBIDDEN" ? "forbidden" : "authorization") : "failed");
      }
      throw new Error("企业邮箱暂时不可用，请稍后重试。");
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
