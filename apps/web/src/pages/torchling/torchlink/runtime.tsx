import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BotCommunicationPassportCard,
  HttpDataAdapter,
  TorchlingMount,
} from "../../../vendor/torchlink-mount";
import type { MailBridge } from "./mail-bridge";
import "../../../vendor/torchlink-mount/style.css";
import { BotMailboxProvisionBar } from "./BotMailboxProvisionBar";
import { adapterOptions, apiBaseUrl } from "./connection";

function useAdapter(spaceId?: string) {
  return useMemo(() => new HttpDataAdapter(adapterOptions(spaceId)), [spaceId]);
}

export type MailState = "ready" | "failed" | "authorization" | "forbidden";
type Startup = (result: MailState) => void;

function mailOptions(
  spaceId: string,
  signal: AbortSignal,
  settle: Startup,
  reads: { current: AbortController },
) {
  const options = adapterOptions(spaceId, signal);
  return {
    ...options,
    fetchImpl: async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      const signal =
        method.toUpperCase() === "GET"
          ? AbortSignal.any([reads.current.signal, ...(init?.signal ? [init.signal] : [])])
          : init?.signal;
      const response = await options.fetchImpl(input, { ...init, signal });
      if (response.ok) return response;
      // The embedded client prints upstream messages verbatim, even after startup.
      const path = new URL(input instanceof Request ? input.url : String(input), location.origin)
        .pathname;
      const isInternalForward = path === `${apiBaseUrl}/mail/actions/internal-forward`;
      if (response.status === 401 || (response.status === 403 && !isInternalForward))
        settle(response.status === 401 ? "authorization" : "forbidden");
      return Response.json(
        {
          message:
            path === apiBaseUrl + "/mail/drafts"
              ? "草稿未保存，请重试。"
              : isInternalForward
                ? response.status === 403
                  ? "无权向该 Bot 内部转发，请确认其属于当前企业与空间。"
                  : "内部转发失败，请稍后重试。"
                : "企业邮箱暂时不可用，请稍后重试。",
        },
        { status: response.status },
      );
    },
  };
}

// Observe startup reads as a fallback without issuing
// a second session request or inspecting rendered text.
type HostBot = {
  id: string;
  internalId: string;
  name: string;
  status: "active";
  org: string;
  role: string;
  mailbox: string;
  approver: string;
  since: string;
  nationalAicSlot: { status: "unassigned"; note: string };
  acpsSandbox: { formatValid: false; note: string };
  e2PublicCard: {
    publisherDomain: string;
    verificationLevel: "E0";
    selfAssertedNote: string;
    knownRevocationHistory: string[];
  };
  allowed: string[];
  forbidden: string[];
  changes: string[];
};

function asHostBot(id: string, name: string, org: string): HostBot {
  return {
    id,
    internalId: id,
    name,
    status: "active",
    org,
    role: org,
    mailbox: `${id}@torchling.local`,
    approver: org,
    since: "2026-01-01",
    nationalAicSlot: { status: "unassigned", note: "" },
    acpsSandbox: { formatValid: false, note: "" },
    e2PublicCard: {
      publisherDomain: "torchling.local",
      verificationLevel: "E0",
      selfAssertedNote: "",
      knownRevocationHistory: [],
    },
    allowed: [],
    forbidden: [],
    changes: [],
  };
}

async function listHostBots(uid: string, spaceId: string, signal?: AbortSignal) {
  try {
    const response = await fetch("/api/v1/torchling/workbench", {
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers: { "x-rakazo-space-id": spaceId },
    });
    if (!response.ok) return [];
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || !("uid" in data) || data.uid !== uid) return [];
    const roster = data as {
      personal?: { botId?: string; name?: string; spaceId?: string; label?: string }[];
      organizations?: {
        name?: string;
        bots?: { botId?: string; name?: string; label?: string }[];
      }[];
    };
    const cards = [
      ...(roster.personal ?? []),
      ...(roster.organizations ?? []).flatMap((team) =>
        (team.bots ?? []).map((bot) => ({ ...bot, label: bot.label || team.name })),
      ),
    ];
    return cards.flatMap((card) =>
      card.botId && card.name ? [asHostBot(card.botId, card.name, card.label || "本企业 Bot")] : [],
    );
  } catch {
    return [];
  }
}

type ForwardedNotice = { botId: string; botName: string; message: string };

class MailAdapter extends HttpDataAdapter {
  private mailboxId?: string;
  private readonly pending = new Set(["session", "control", "sync"]);
  constructor(
    spaceId: string,
    signal: AbortSignal,
    private readonly settle: Startup,
    private readonly uid: string,
    private readonly reads = { current: new AbortController() },
    private readonly onForwardedToBot?: (notice: ForwardedNotice) => void,
    private readonly onMailboxReady?: (mailboxId: string) => void,
  ) {
    super(mailOptions(spaceId, signal, settle, reads));
    this.spaceId = spaceId;
  }
  private readonly spaceId: string;
  hasMailbox() {
    return Boolean(this.mailboxId);
  }
  override async listBots(
    query?: Parameters<HttpDataAdapter["listBots"]>[0],
    options?: Parameters<HttpDataAdapter["listBots"]>[1],
  ) {
    const remote = await super.listBots(query, options).catch(() => []);
    const host = await listHostBots(this.uid, this.spaceId, options?.signal);
    const seen = new Set(
      remote.flatMap((bot) => [bot.id, bot.internalId].filter((id): id is string => !!id)),
    );
    return [...remote, ...host.filter((bot) => !seen.has(bot.id) && !seen.has(bot.internalId))];
  }
  override async internalForwardToBot(
    input: Parameters<HttpDataAdapter["internalForwardToBot"]>[0],
  ) {
    const result = await super.internalForwardToBot(input);
    const payload =
      result && typeof result === "object"
        ? (result as {
            message?: string;
            thread?: { botName?: string; internalForwardMeta?: { targetBotName?: string } };
          })
        : undefined;
    const botName =
      payload?.thread?.internalForwardMeta?.targetBotName ?? payload?.thread?.botName ?? "目标 Bot";
    this.onForwardedToBot?.({
      botId: input.targetBotId,
      botName,
      message: payload?.message || `已内部转发给「${botName}」，已写入该 Bot 内部会话。`,
    });
    return result;
  }
  stopReads() {
    if (!this.mailboxId) return;
    this.reads.current.abort();
    this.reads.current = new AbortController();
  }

  private async observe(step: string, request: Promise<unknown>) {
    try {
      const result = await request;
      // The mount emits ready once per session. Check every subsequent heartbeat before it can render another mailbox.
      if (
        step === "session" &&
        result &&
        typeof result === "object" &&
        "mailboxId" in result &&
        typeof result.mailboxId === "string" &&
        result.mailboxId
      ) {
        if (this.mailboxId && this.mailboxId !== result.mailboxId) {
          this.settle("forbidden");
          throw Error("mailbox changed");
        }
        this.mailboxId = result.mailboxId;
        this.onMailboxReady?.(result.mailboxId);
      }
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

export function Mail({
  spaceId,
  uid,
  onStartup,
  bridge,
}: {
  spaceId: string;
  uid: string;
  onStartup: Startup;
  bridge?: MailBridge;
}) {
  const navigate = useNavigate();
  const [adapter, setAdapter] = useState<MailAdapter>();
  const [emptyBots, setEmptyBots] = useState(false);
  const [forwardedNotice, setForwardedNotice] = useState<ForwardedNotice | null>(null);
  const startup = useRef(onStartup);
  startup.current = onStartup;
  const onMailboxReady = useRef(bridge?.onMailboxReady);
  onMailboxReady.current = bridge?.onMailboxReady;
  const authenticatedMailbox = useRef(bridge?.authenticatedMailbox);
  authenticatedMailbox.current = bridge?.authenticatedMailbox;
  useEffect(() => {
    const controller = new AbortController();
    setForwardedNotice(null);
    setAdapter(
      new MailAdapter(
        spaceId,
        controller.signal,
        (result) => {
          if (!controller.signal.aborted) startup.current(result);
        },
        uid,
        undefined,
        (notice) => {
          if (!controller.signal.aborted) setForwardedNotice(notice);
        },
        (mailboxId) => {
          if (controller.signal.aborted) return;
          if (authenticatedMailbox.current) authenticatedMailbox.current.current = mailboxId;
          onMailboxReady.current?.(mailboxId);
        },
      ),
    );
    return () => {
      controller.abort();
      if (authenticatedMailbox.current) authenticatedMailbox.current.current = "";
    };
  }, [spaceId, uid]);
  const visible = bridge?.visible ?? true;
  const wasVisible = useRef(visible);
  useLayoutEffect(() => {
    const previouslyVisible = wasVisible.current;
    wasVisible.current = visible;
    if (!visible) {
      if (adapter?.hasMailbox()) adapter.stopReads();
      return;
    }
    if (!previouslyVisible && adapter && !adapter.hasMailbox()) {
      void bridge?.handle.current?.refresh();
    }
  }, [visible, adapter, bridge?.handle]);
  useEffect(() => {
    if (!adapter || !visible) return;
    let cancelled = false;
    void adapter.listBots().then(
      (bots) => {
        if (!cancelled) setEmptyBots(bots.length === 0);
      },
      () => {
        if (!cancelled) setEmptyBots(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [adapter, visible]);
  const openBot = useCallback(
    (botId?: string) =>
      navigate(
        botId && botId !== "." && botId !== ".."
          ? `/w/org/ai-orgs/bots/${encodeURIComponent(botId)}?panel=card`
          : "/w/org/ai-orgs",
      ),
    [navigate],
  );
  const mountHost = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = mountHost.current;
    if (!host) return;
    // The frozen mount renders its own navigation after mailbox startup.
    const syncLabel = () => {
      const tab = host.querySelector(
        '[data-testid="torchling-embedded-workspace-bar"] [role="tablist"][aria-label="邮箱视图"] > button[role="tab"]:first-child',
      );
      if (!tab) return;
      for (const node of tab.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim() === "邮件")
          node.nodeValue = "收件箱";
      }
    };
    syncLabel();
    const observer = new MutationObserver(syncLabel);
    observer.observe(host, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [adapter]);
  if (!adapter) return null;
  return (
    <>
      {emptyBots && visible ? (
        <p role="status" className="px-4 py-2 text-body-sm text-muted-foreground">
          当前没有可内部转发的授权 Bot。请确认主 Bot 或副 Bot 已开通后再试。
        </p>
      ) : null}
      {forwardedNotice && visible ? (
        <div
          role="status"
          data-testid="internal-forward-handoff"
          className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/50 px-4 py-2 text-body-sm"
        >
          <span>{forwardedNotice.message}</span>
          <div className="flex items-center gap-2">
            {forwardedNotice.botId &&
            forwardedNotice.botId !== "." &&
            forwardedNotice.botId !== ".." ? (
              <button
                type="button"
                className="font-medium text-action-fill underline-offset-4 hover:underline"
                onClick={() =>
                  navigate(
                    `/app/${encodeURIComponent(forwardedNotice.botId)}?${new URLSearchParams({ spaceId })}`,
                  )
                }
              >
                前往与 {forwardedNotice.botName} 对话
              </button>
            ) : null}
            <button
              type="button"
              className="text-caption text-muted-foreground hover:text-foreground"
              onClick={() => setForwardedNotice(null)}
            >
              关闭
            </button>
          </div>
        </div>
      ) : null}
      <div ref={mountHost} className="contents">
        <TorchlingMount
          ref={bridge?.handle}
          visible={bridge?.visible ?? true}
          hostCapabilities={bridge?.capabilities}
          onHostAction={bridge?.action}
          hostMode="torchling-embedded"
          apiBaseUrl={apiBaseUrl}
          adapter={adapter}
          onNavigateToHostOrgBot={openBot}
        />
      </div>
    </>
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
