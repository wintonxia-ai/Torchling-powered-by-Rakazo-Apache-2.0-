import { Trans, useLingui } from "@lingui/react/macro";
import { useLinkPrompt } from "@rakazo/chat-ui/web";
import type { MessageBlock } from "@rakazo/contracts";
import { appConnectedInput, appConnectRequest, appConnectState, waitForSignIn } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BuiCard, SuccessPop } from "../../../components/ai/primitives";
import { ErrorNotice } from "../../../components/ErrorNotice";
import { OptionRow } from "../../../components/messages/OptionRow";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { connectMcpOauth } from "../../../lib/integrations/mcp-connect";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import { chartViewport } from "../../../lib/pages/chart-viewport";
import { useArtifactImage } from "../../../lib/pages/use-artifact-image";
import { importChunk } from "../../../lib/platform/preload-recovery";
import { queryClient, useQueryUserId, useSave, useSpaceQueries } from "../../../lib/query/query";
import { rpc } from "../../../lib/query/rpc";
import { useBoundSpaceId, useSpaceRpc } from "../../../lib/query/space-rpc";
import type { ErrorDetails } from "../../../lib/query/user-error";
import { errorDetails, errorText } from "../../../lib/query/user-error";
import { useEventListener } from "../../../lib/use-event-listener";
import { useNearViewport } from "../../../lib/use-near-viewport";
import { DecisionInlineReceipt } from "../../torchling/tasks/decisions/DecisionInlineReceipt";
import { useThreadDecisions } from "../../torchling/tasks/decisions/decisions-api";
import type { WorkCardRef } from "../../torchling/tasks/types";
import {
  anchorKey,
  DynamicWorkCard,
  TranscriptWorkCard,
} from "../../torchling/tasks/wave5/DynamicWorkCard";
import { galleryImageKey, ImageLightbox, useOpenImage } from "./image-gallery";

type Desk = {
  botId: string;
  spaceId: string;
  assignmentId: string | null;
};

// SpaceTasks exposes the bound thread even when the visible window contains no work cards.
// Keep one observer for virtual rows and never use a work-card anchor as a receipt slot.
function ThreadReceipts({ uid, spaceId, botId, assignmentId }: Desk & { uid: string }) {
  const [visible, setVisible] = useState(() => ({
    threadId: "",
    rows: new Map<string, HTMLElement>(),
  }));
  useEffect(() => {
    function scan() {
      const marker = document.querySelector<HTMLElement>('[data-testid="space-tasks"]')?.dataset;
      const root = document.querySelector<HTMLElement>('[data-testid="shell-root"]');
      const threadId =
        marker?.workUid === uid &&
        marker.workBot === botId &&
        marker.workSpace === spaceId &&
        marker.workAssignment === (assignmentId ?? "") &&
        root?.dataset.target === (assignmentId ?? botId)
          ? (marker.workThread ?? "")
          : "";
      const rows = new Map<string, HTMLElement>();
      if (root && threadId) {
        const selector = assignmentId
          ? '[data-testid="supervision-flow"] [data-turn-id]'
          : "[data-message-id]";
        for (const row of root.querySelectorAll<HTMLElement>(selector)) {
          const id = assignmentId ? row.dataset.turnId : row.dataset.messageId;
          if (id && !row.closest('[data-testid="composer-bar"]')) rows.set(id, row);
        }
      }
      setVisible((old) =>
        old.threadId === threadId &&
        old.rows.size === rows.size &&
        [...rows].every(([id, row]) => old.rows.get(id) === row)
          ? old
          : { threadId, rows },
      );
    }
    const observer = new MutationObserver((mutations) => {
      const relevant = mutations.some((mutation) => {
        const el =
          mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
        return !el?.closest('[data-testid="composer-bar"], [data-composer-stack]');
      });
      if (relevant) scan();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        "data-target",
        "data-message-id",
        "data-turn-id",
        "data-work-uid",
        "data-work-bot",
        "data-work-space",
        "data-work-thread",
        "data-work-assignment",
      ],
    });
    scan();
    return () => observer.disconnect();
  }, [uid, spaceId, botId, assignmentId]);
  const { items } = useThreadDecisions(spaceId, visible.threadId, [...visible.rows.keys()]);
  return items.map((decision) => {
    const source = decision.source;
    const row = visible.rows.get(source.messageId);
    if (
      !row ||
      source.botId !== botId ||
      (source.assignmentId ?? null) !== assignmentId ||
      (assignmentId
        ? source.hostKind !== "supervision" && source.hostKind !== "service_message"
        : source.hostKind !== "workbench" && source.hostKind !== "native_group")
    )
      return null;
    return createPortal(<DecisionInlineReceipt decision={decision} />, row, decision.decisionId);
  });
}

export function WorkMessageCards({
  cards,
  botId,
  spaceId,
  assignmentId,
}: Desk & { cards: WorkCardRef[] }) {
  const uid = useQueryUserId();
  return (
    <>
      {cards.map((card) => {
        if (
          (card.kind && card.kind !== "work_card") ||
          card.spaceId !== spaceId ||
          card.botId !== botId ||
          (card.assignmentId ?? null) !== assignmentId ||
          (assignmentId
            ? card.hostKind !== "supervision" && card.hostKind !== "service_message"
            : card.hostKind !== "workbench" && card.hostKind !== "native_group")
        )
          return null;
        return (
          <TranscriptWorkCard key={anchorKey(card)} card={card}>
            <DynamicWorkCard card={card} />
          </TranscriptWorkCard>
        );
      })}
      {uid && (
        <ThreadReceipts
          key={JSON.stringify([uid, spaceId, botId, assignmentId])}
          uid={uid}
          spaceId={spaceId}
          botId={botId}
          assignmentId={assignmentId}
        />
      )}
    </>
  );
}

export function ChoiceCard({
  botId,
  block,
  onBotChanged,
}: {
  botId: string;
  block: Extract<MessageBlock, { kind: "choice" }>;
  onBotChanged: () => Promise<void>;
}) {
  const { t } = useLingui();
  const [locallyDismissed, setLocallyDismissed] = useState(false);
  const dismissed = locallyDismissed || block.answerId === "_dismissed";
  const answer = useSave({
    save: (input: { optionId: string } | { dismiss: true }, rpc) =>
      "optionId" in input
        ? rpc.onboarding.choose({ botId, optionId: input.optionId })
        : rpc.onboarding.dismissFocus({ botId }),
    // An answered card takes no second answer; the thread brings the answer back.
    closesScreen: true,
    onSaved: async (_saved, input) => {
      if ("optionId" in input) return onBotChanged();
      setLocallyDismissed(true);
      void onBotChanged().catch(() => undefined);
    },
  });
  const pending = answer.pending;
  const error = answer.error
    ? errorText(
        answer.error,
        answer.input && "optionId" in answer.input
          ? t`Could not save this choice`
          : t`Could not dismiss`,
      )
    : null;

  if (dismissed) return null;

  return (
    <div className="flex justify-start">
      <BuiCard className="relative w-[420px] max-w-full px-[18px] py-[14px]">
        {!block.answerId ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t`Dismiss`}
            disabled={pending}
            onClick={() => answer.run({ dismiss: true })}
            className="absolute end-2 top-2 text-muted-foreground"
          >
            <X size={16} strokeWidth={1.8} />
          </Button>
        ) : null}
        <div className="pe-8 text-body-lg text-foreground/90">
          <OnboardingFocusQuestion question={block.question} />
        </div>
        {block.subtitle ? (
          <div className="mt-0.5 text-body-sm text-foreground/75">{block.subtitle}</div>
        ) : null}
        <div className="mt-2.5 space-y-0.5">
          {block.options.map((option) => (
            <OptionRow
              key={option.id}
              letter={option.letter}
              selected={block.answerId ? block.answerId === option.id : undefined}
              disabled={Boolean(block.answerId) || pending}
              onClick={() => answer.run({ optionId: option.id })}
            >
              <OnboardingFocusOptionLabel
                id={option.id}
                label={option.label}
                question={block.question}
              />
            </OptionRow>
          ))}
        </div>
        {error ? <p className="mt-2 text-label text-destructive">{error}</p> : null}
      </BuiCard>
    </div>
  );
}

const FOCUS_QUESTION = "What do you want me on first?";

/** First-run Chief focus card: API stores English; UI locale catalogs translate it. */
function OnboardingFocusQuestion({ question }: { question: string }) {
  if (question === FOCUS_QUESTION) {
    return <Trans>What do you want me on first?</Trans>;
  }
  return question;
}

function OnboardingFocusOptionLabel({
  id,
  label,
  question,
}: {
  id: string;
  label: string;
  question: string;
}) {
  if (question !== FOCUS_QUESTION) return label;
  switch (id) {
    case "day":
      return <Trans>Day-to-day work</Trans>;
    case "inbox":
      return <Trans>Inbox & email</Trans>;
    case "research":
      return <Trans>Research & writing</Trans>;
    case "everything":
      return <Trans>A bit of everything</Trans>;
    default:
      return label;
  }
}

export function AppConnectCard({
  botId,
  threadId,
  messageId,
  block,
}: {
  botId: string;
  threadId: string;
  messageId?: string;
  block: Extract<MessageBlock, { kind: "app_connect" }>;
}) {
  const { t } = useLingui();
  const [busy, setBusy] = useState(false);
  const [localStatus, setLocalStatus] = useState<"pending" | "connected">(block.status);
  const [error, setError] = useState<string | null>(null);
  const connectionAttempt = useRef<AbortController | null>(null);
  const readOnReturn = useRef<(() => void) | null>(null);
  const queries = useSpaceQueries();
  const connections = useQuery(
    queries.connections.list.queryOptions({ enabled: Boolean(block.organizationConnectionId) }),
    queryClient,
  ).data;
  const { canAuthorize, status } = appConnectState(block, connections, localStatus);
  useEffect(() => () => connectionAttempt.current?.abort(), []);
  useEventListener(window, "focus", () => readOnReturn.current?.());

  async function authorize() {
    if (!canAuthorize) return;
    connectionAttempt.current?.abort();
    const controller = new AbortController();
    connectionAttempt.current = controller;
    setBusy(true);
    setError(null);
    try {
      const request = appConnectRequest(block);
      const started =
        request.procedure === "connections/reconnectOrganization"
          ? await rpc.connections.reconnectOrganization(request.input)
          : await rpc.connections.begin(request.input);
      if (started.authorizationUrl) {
        window.open(started.authorizationUrl, "rakazo-app-connect", "popup,width=560,height=720");
      }
      const result = await waitForSignIn(
        started.connectionId,
        (input) => rpc.connections.complete(input, { signal: controller.signal }),
        {
          signal: controller.signal,
          onSlow: () => setBusy(false),
          whenBack: (read) => {
            readOnReturn.current = read;
            return () => {
              if (readOnReturn.current === read) readOnReturn.current = null;
            };
          },
        },
      );
      if (result.status === "connected") {
        setLocalStatus("connected");
        await rpc.onboarding
          .appConnected(appConnectedInput(botId, threadId, block, messageId))
          .catch(() => undefined);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(errorText(error, t`Could not authorize this app`));
      }
    } finally {
      if (connectionAttempt.current === controller) {
        connectionAttempt.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <BuiCard
      role="group"
      aria-label={t`${block.name} connection`}
      className="w-full max-w-[440px] px-4 py-3.5"
    >
      <div className="flex items-center gap-3.5">
        {block.logo ? (
          <img
            src={block.logo}
            alt=""
            className="h-10 w-10 rounded-md bg-favicon-plate object-contain p-1"
          />
        ) : (
          <span className="grid h-10 w-10 place-items-center rounded-md bg-muted text-body-lg text-foreground">
            {Array.from(block.name)[0]?.toUpperCase()}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-body-lg font-medium text-foreground">{block.name}</span>
          <span className="block truncate text-body-sm text-muted-foreground">
            {block.organizationConnectionId ? <Trans>Organization</Trans> : block.description}
          </span>
        </span>
        {status === "connected" ? (
          <SuccessPop label={t`Connected`} />
        ) : canAuthorize ? (
          <Button disabled={busy} onClick={() => void authorize()}>
            {busy ? t`Waiting…` : block.organizationConnectionId ? t`Reconnect` : t`Connect`}
          </Button>
        ) : (
          <span className="text-body-sm text-muted-foreground">
            <Trans>Needs sign-in</Trans>
          </span>
        )}
      </div>
      {error ? <p className="mt-2 text-label text-destructive">{error}</p> : null}
    </BuiCard>
  );
}

function ChartCanvas({
  spec,
  data,
  width,
  height,
}: {
  spec: Record<string, unknown>;
  data: unknown[];
  width: number;
  height?: number;
}) {
  const { t } = useLingui();
  const ref = useRef<HTMLDivElement>(null);
  const linkDialog = useLinkPrompt(ref);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<{
    title?: string;
    swatches: { label: string; color: string }[];
  }>({ swatches: [] });
  useEffect(() => {
    let cancelled = false;
    // Plot loads lazily so threads without charts never pay for the library.
    void (async () => {
      try {
        const { buildPlotParts } = await importChunk(() => import("@rakazo/core/plot"));
        if (cancelled || !ref.current) return;
        // Hover inspection by default: give the first mark a tooltip unless
        // the spec already asks for one somewhere.
        const marks = Array.isArray((spec as { marks?: unknown[] }).marks)
          ? ((spec as { marks: { options?: Record<string, unknown> }[] }).marks ?? [])
          : [];
        const hasTip = marks.some((mark) => mark.options && "tip" in mark.options);
        const liveSpec = hasTip
          ? spec
          : {
              ...spec,
              marks: marks.map((mark, index) =>
                index === 0 ? { ...mark, options: { ...(mark.options ?? {}), tip: true } } : mark,
              ),
            };
        const parts = buildPlotParts(liveSpec as never, data, document, { width, height });
        setMeta({ title: parts.title, swatches: parts.swatches });
        setError(null);
        ref.current.replaceChildren(parts.plotted);
      } catch (err) {
        if (!cancelled) setError(errorText(err, t`Could not render chart`));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [spec, data, width, height, t]);
  if (error)
    return (
      <div className="text-body-sm text-destructive">
        <Trans>Chart failed to render: {error}</Trans>
      </div>
    );
  return (
    <div className="text-foreground/75">
      {meta.title ? (
        <div className="mb-1 text-body-lg font-semibold text-foreground">{meta.title}</div>
      ) : null}
      {meta.swatches.length > 0 ? (
        <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1">
          {meta.swatches.map((swatch) => (
            <span
              key={swatch.label}
              className="flex items-center gap-1.5 text-label text-muted-foreground"
            >
              {/* Series colours are data-driven and intentionally distinct. */}
              <span
                className="h-[10px] w-[10px] rounded-[3px]"
                style={{ background: swatch.color }}
              />
              {swatch.label}
            </span>
          ))}
        </div>
      ) : null}
      <div ref={ref} className="overflow-hidden [contain:paint] [&_svg]:max-w-full" />
      {linkDialog}
    </div>
  );
}

type McpApprovalState = "pending" | "connecting" | "connected" | "dismissed";

/** Approval card for an agent-created MCP server: the user completes browser
 * OAuth (or confirms no authorization is needed) without leaving the chat.
 * The decision persists on the block, so the card keeps showing it after the
 * thread remounts. */
export function McpApprovalCard({
  botId,
  threadId,
  messageId,
  block,
}: {
  botId: string | undefined;
  threadId: string | undefined;
  messageId?: string;
  block: Extract<MessageBlock, { kind: "mcp_approval" }>;
}) {
  const { t } = useLingui();
  const client = useSpaceRpc();
  const spaceId = useBoundSpaceId();
  const { name, serverId, transport, endpoint, needsOAuth, status: savedStatus } = block;
  const [localStatus, setLocalStatus] = useState<McpApprovalState>("pending");
  const [error, setError] = useState<ErrorDetails | null>(null);
  const [busy, setBusy] = useState(false);
  // A removal repaints the block to pending. Drop an in-session connected
  // override so the card does not keep the old decision.
  useEffect(() => {
    if (savedStatus === "connected" || savedStatus === "dismissed") return;
    setLocalStatus((current) =>
      current === "connected" || current === "dismissed" ? "pending" : current,
    );
  }, [savedStatus]);
  // Blocks saved before the status field existed have none and count as pending.
  const state =
    savedStatus === "connected" || savedStatus === "dismissed" ? savedStatus : localStatus;

  async function authorize() {
    if (!botId || busy) {
      if (!botId) setError(errorDetails(t`This server cannot be assigned without a bot.`));
      return;
    }
    setBusy(true);
    setLocalStatus("connecting");
    setError(null);
    try {
      if (needsOAuth) {
        const result = await connectMcpOauth(
          serverId,
          spaceId,
          threadId && messageId ? { botId, threadId, messageId } : undefined,
        );
        if (result === "cancelled") {
          setLocalStatus("pending");
          return;
        }
      }
      await client.mcp.assignments.approve({ botId, serverId, threadId, messageId });
      setLocalStatus("connected");
    } catch (err) {
      setError(errorDetails(err, t`Could not approve this server`));
      setLocalStatus("pending");
    } finally {
      setBusy(false);
    }
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (botId) {
        await client.mcp.assignments.dismiss({ botId, serverId, threadId, messageId });
      }
      setLocalStatus("dismissed");
    } catch (err) {
      setLocalStatus("pending");
      setError(errorDetails(err, t`Could not dismiss this server`));
    } finally {
      setBusy(false);
    }
  }

  const summary = endpoint ?? `stdio (${transport})`;
  return (
    <BuiCard data-testid="mcp-approval-card" className="w-full min-w-0 max-w-xl p-4">
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-muted text-label text-foreground">
          M
        </span>
        <span className="text-body-lg font-medium text-foreground">
          <Trans>Connect MCP server “{name}”</Trans>
        </span>
      </div>
      <p className="mt-1.5 truncate text-label text-muted-foreground">{summary}</p>
      {state === "pending" || state === "connecting" ? (
        <>
          <p className="mt-2 text-body-sm leading-[1.5] text-foreground/75">
            {needsOAuth
              ? t`Authorize this server so agents can use its tools. A popup opens.`
              : t`Approve this server to let your agent use its tools.`}
          </p>
          {error ? (
            <div className="mt-2">
              <ErrorNotice error={error} />
            </div>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button disabled={state !== "pending" || busy} onClick={() => void authorize()}>
              {state === "connecting" ? t`Connecting…` : needsOAuth ? t`Authorize` : t`Approve`}
            </Button>
            <Button
              variant="secondary"
              disabled={state !== "pending" || busy}
              onClick={() => void dismiss()}
            >
              <Trans>Not now</Trans>
            </Button>
          </div>
        </>
      ) : null}
      {state === "connected" ? (
        <div className="mt-3">
          <SuccessPop label={t`Connected`} />
        </div>
      ) : null}
      {state === "dismissed" ? (
        <p className="mt-2 text-body-sm text-muted-foreground">
          <Trans>Dismissed. Reconnect anytime from MCP settings.</Trans>
        </p>
      ) : null}
    </BuiCard>
  );
}

export function ChartBlockView({
  name,
  spec,
  data,
}: {
  name: string;
  spec: Record<string, unknown>;
  data: unknown[];
}) {
  const { t } = useLingui();
  const [expanded, setExpanded] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const measureViewport = () =>
    setViewport({ width: window.innerWidth, height: window.innerHeight });
  useEffect(() => {
    if (expanded) measureViewport();
  }, [expanded]);
  useEventListener(expanded ? window : null, "resize", measureViewport);
  const expandedViewport = chartViewport(viewport.width, viewport.height);
  return (
    <>
      <div className="group relative w-[552px] max-w-full rounded-2xl bg-muted p-4">
        <ChartCanvas spec={spec} data={data} width={520} />
        <Button
          variant="outline"
          size="xs"
          onClick={() => setExpanded(true)}
          className="absolute end-3 top-3 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
        >
          <Trans>Expand</Trans>
        </Button>
      </div>
      <TorchlingModal
        size="xl"
        title={name}
        closeLabel={t`Close chart`}
        open={expanded}
        onClose={() => setExpanded(false)}
      >
        <ChartCanvas
          spec={spec}
          data={data}
          width={expandedViewport.width}
          height={expandedViewport.height}
        />
      </TorchlingModal>
    </>
  );
}

export function ArtifactImage({
  target,
  artifactId,
  name,
}: {
  target: ArtifactTarget;
  artifactId: string;
  name: string;
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const visible = useNearViewport(container);
  const src = useArtifactImage(target, artifactId, visible);
  const openImage = useOpenImage();

  return (
    <div ref={container}>
      {src ? (
        <button
          type="button"
          onClick={() => {
            if (openImage) openImage({ artifactId, name, target });
            else setOpen(true);
          }}
          className="max-w-[240px] overflow-hidden rounded-2xl"
        >
          <img src={src} alt={name} className="max-h-48 w-full object-cover" />
        </button>
      ) : (
        <div className="rounded-2xl bg-muted px-4 py-3 text-body text-muted-foreground">{name}</div>
      )}
      {src && open && !openImage ? (
        <ImageLightbox
          images={[{ artifactId, name, target }]}
          selectedKey={galleryImageKey({ artifactId, name, target })}
          onSelect={() => undefined}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
