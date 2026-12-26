import type { MessageBlock } from "@rakazo/contracts";
import type { ActionApprovalRule } from "@rakazo/core";
import {
  BACKGROUND_HELPER_TRIGGER,
  connectorKindFromToolName,
  HELPER_RESULT_TRIGGER,
  inboundRoutinePrompts,
  isQuestionAskBlock,
  resolveAskChoice,
  SITE_SENDING_TOOLS,
  siteAlwaysAllowed,
} from "@rakazo/core";
import { sitesInText, urlSite } from "@rakazo/core/egress";
import { liveMail } from "@rakazo/core/node/torchlink-assertion";
import type { PrismaClient } from "@rakazo/db";
import {
  companyWorkspaceOrg,
  findAutoReviewPreference,
  listApprovalRules,
  readJsonColumn,
  readMessageBlocks,
  storedBatchActions,
  storedMessageBlocks,
} from "@rakazo/db";
import { z } from "zod";
import {
  boundDirectApprovalDetails,
  catalogApprovalDetails,
} from "../../approvals/approval-effect.js";
import {
  REVIEW_OWNER_MESSAGES,
  REVIEW_OWNER_MESSAGES_WINDOW_MS,
} from "../../approvals/review-owner-messages.js";
import type { EffectiveModelRole } from "../../models/model-roles.js";
import { effectiveModelRole } from "../../models/model-roles.js";
import { routineTaskInstructions } from "../../routines/routine-watch.js";
import { isOutsideRead } from "../../stage-a/composition/personal-tools.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { CATALOG_APPROVAL_TOOL, PASSED_EFFECT_STATUSES } from "../lifecycle/run-effects.js";
import { loadRunOrigin } from "../lifecycle/run-origin.js";
import { BUILTIN_AGENT_TOOL_NAMES } from "../tools/run-tool-selection.js";
import { modelCreditBillingEnabled } from "../turn/run-model.js";

/**
 * The connection a connector call reaches, for read trust. Installed APIs are told apart by their
 * resource, since their tool names share a prefix; other connectors by their tool-name kind.
 */
function connectorTrustKey(
  route: { connectorId?: string; resourceId?: string } | undefined,
  connectorKind: string,
): string {
  return route?.connectorId && route.resourceId
    ? `resource:${route.connectorId}:${route.resourceId}`
    : `kind:${connectorKind}`;
}

/**
 * Read trust for each app a batch reaches, since every batch shares one tool: a Gmail batch must
 * not make a later Slack read trusted, nor one server's batch a batch on another server. An action
 * outside every connected app keys by its own name.
 */
export function connectorTrustKeys(
  batchActions: readonly string[] | undefined,
  route: { connectorId?: string; resourceId?: string } | undefined,
  connectorKind: string,
  providers: string[],
): string[] {
  const connection = connectorTrustKey(route, connectorKind);
  if (!batchActions?.length) return [connection];
  const apps = providers.map((provider) => provider.toLowerCase());
  return batchActions.map((name) => {
    const action = name.toLowerCase();
    const app = apps
      .filter((kind) => action === kind || action.startsWith(`${kind}_`))
      .sort((left, right) => right.length - left.length)[0];
    return `${connection}:${app ?? action}`;
  });
}

const toolOrigin = z.object({ name: z.string() });

// A failed reply may never have saved toolHistory. Bound the lookup by the same
// topic ledger and validated compaction cursor as replay, even outside its text window.
export async function priorOutsideRead(
  prisma: Pick<PrismaClient, "run" | "event">,
  org: string,
  run: { id: string; spaceId: string; userId: string; botId: string; threadId: string },
  first: number,
  before: number,
  excluded: ReadonlySet<string>,
) {
  if (before <= first) return;
  const { spaceId, userId, botId, threadId } = run;
  const scope = { spaceId, botId, threadId, space: { organizationId: org } };
  // Scope by the originating message, not a later error/approval card. No
  // success filter: an attempted read without a completion is still evidence.
  const prior = await prisma.run.findMany({
    where: {
      ...scope,
      userId,
      id: { not: run.id },
      sourceMessage: { threadId, seq: { gte: first, lt: before } },
    },
    select: { id: true, sourceMessageId: true },
  });
  const ids = prior.flatMap(({ id, sourceMessageId }) =>
    sourceMessageId && !excluded.has(sourceMessageId) ? [id] : [],
  );
  let source: "external_mail" | "outside" | undefined;
  for (let i = 0; i < ids.length; i += 500) {
    const events = {
      ...scope,
      runId: { in: ids.slice(i, i + 500) },
      type: { in: ["agent.tool.called", "agent.tool.completed"] },
    };
    // Event.name lives in the sealed payload. Let the application read layer
    // open it and project only the tool name. Never send a receipt to the model.
    const rows = await prisma.event.findMany({
      where: events,
      select: { id: true, payload: true },
    });
    for (const row of rows) {
      const { name } = readJsonColumn(
        toolOrigin,
        row.payload,
        { table: "events", column: "payload", id: row.id },
        "reject",
      );
      if (name === "torchling_mail_list") return "external_mail";
      if (isOutsideRead(name)) source = "outside";
    }
  }
  return source;
}

/** Approval and trust lookups a run's tool calls share, each loaded at most once. */
export function createRunTrustLoaders(
  deps: ExecutorDeps,
  input: {
    run: {
      userId: string;
      spaceId: string;
      trigger: string;
      delegatedFromRunId?: string | null;
      threadId?: string;
      sourceMessageId?: string | null;
    };
    runId: string;
    botId: string;
    taskPrompt: string;
    inheritedMail?: boolean;
    ownerStartedRun: boolean;
    messagingChannelRun: boolean;
    sourceMessage: { id: string; role: string; blocks: unknown } | null;
    /** The owner's own chat-app message that started a messaging run; absent for anyone else. */
    ownerChatMessageBlocks?: MessageBlock[];
    connectedPlugins: readonly { provider: string }[];
  },
) {
  const {
    run,
    runId,
    botId,
    taskPrompt,
    ownerStartedRun,
    messagingChannelRun,
    sourceMessage,
    ownerChatMessageBlocks,
    connectedPlugins,
  } = input;
  let approvalRulesPromise: Promise<ActionApprovalRule[]> | undefined;
  const loadApprovalRules = () => {
    approvalRulesPromise ??= listApprovalRules(deps.prisma, {
      userId: run.userId,
      spaceId: run.spaceId,
    }).then((rules) => rules as ActionApprovalRule[]);
    return approvalRulesPromise;
  };
  let approvalModelPromise: Promise<EffectiveModelRole> | undefined;
  const loadApprovalModel = () =>
    (approvalModelPromise ??= (
      companyWorkspaceOrg() ? Promise.resolve(false) : modelCreditBillingEnabled(deps)
    ).then((includedApproval) =>
      effectiveModelRole(deps.prisma, { userId: run.userId, spaceId: run.spaceId }, "approval", {
        includedApproval,
      }),
    ));
  let autoReviewPreferencePromise:
    | Promise<{ enabled: boolean; skipApprovals: boolean }>
    | undefined;
  const loadAutoReviewPreference = () => {
    autoReviewPreferencePromise ??= findAutoReviewPreference(deps.prisma, {
      userId: run.userId,
      spaceId: run.spaceId,
    }).then((row) => ({
      enabled: row?.enabled ?? true,
      skipApprovals: row?.skipApprovals ?? false,
    }));
    return autoReviewPreferencePromise;
  };
  const startingOwnerWords = async () => {
    if (externalMail) return "";
    // The executor passes chat-app blocks only for the owner's own message.
    const ownerBlocks =
      ownerStartedRun && !messagingChannelRun && sourceMessage?.role === "user"
        ? storedMessageBlocks(sourceMessage)
        : run.trigger === "messaging"
          ? ownerChatMessageBlocks
          : undefined;
    if (ownerBlocks) {
      return ownerBlocks.flatMap((block) => (block.kind === "text" ? [block.text] : [])).join("\n");
    }
    // Saved when the routine fired, so a later edit cannot change what this run judges.
    if (run.trigger === "routine") return routineTaskInstructions(taskPrompt);
    if (run.trigger === "webhook") {
      const routines = await deps.prisma.routine.findMany({
        where: { botId: botId, spaceId: run.spaceId, userId: run.userId },
        select: { name: true, prompt: true },
      });
      return inboundRoutinePrompts(taskPrompt, routines).join("\n\n");
    }
    return "";
  };
  // What the owner typed into this run's own question cards, which only the run's user can
  // answer. A picked option is the bot's wording, so only typed answers count.
  const ownerTypedAnswers = async () => {
    if (!run.threadId) return [];
    const messages = await deps.prisma.message.findMany({
      where: { threadId: run.threadId, runId, role: "bot" },
      orderBy: { seq: "asc" },
      select: { id: true, blocks: true },
    });
    return messages.flatMap((message) =>
      storedMessageBlocks(message).flatMap((block) =>
        block.kind === "ask" &&
        isQuestionAskBlock(block) &&
        block.status === "answered" &&
        !block.dismissed &&
        !block.expired &&
        block.answer?.trim() &&
        !resolveAskChoice(block.answer, block.actions)
          ? [block.answer]
          : [],
      ),
    );
  };
  // The owner's own words for this run: the message they sent (in Rakazo or their own chat app),
  // or the instructions of the routine that started it, then what they typed into its cards. Never a bot, channel or webhook message,
  // or a tool result. These name the sites a run is given, and are all Auto Review sees of a new
  // site's run and of a memory save after outside content.
  let ownerWordsPromise: Promise<string> | undefined;
  const loadOwnerWords = () => {
    ownerWordsPromise ??= (async () => {
      if (run.trigger === BACKGROUND_HELPER_TRIGGER || run.trigger === HELPER_RESULT_TRIGGER) {
        // Delegation inherits privacy; outside speakers cannot authorize owner actions.
        if (messagingChannelRun) return "";
        const origin = await loadRunOrigin(deps.prisma, {
          ...run,
          id: runId,
          botId,
          delegatedFromRunId: run.delegatedFromRunId ?? null,
        });
        const message = origin?.sourceMessage;
        if (
          message?.role !== "user" ||
          message.authorUserId !== run.userId ||
          message.threadId !== origin?.threadId
        )
          return "";
        return storedMessageBlocks(message)
          .flatMap((block) => (block.kind === "text" ? [block.text] : []))
          .join("\n");
      }
      const started = await startingOwnerWords();
      if (!ownerStartedRun || messagingChannelRun) return started;
      return [started, ...(await ownerTypedAnswers())].filter((text) => text.trim()).join("\n\n");
    })();
    return ownerWordsPromise;
  };
  // The owner's own earlier messages in the chat their message started this run from, oldest
  // first. Only their own chat messages count: never a bot's, a channel member's or a tool's.
  let earlierOwnerMessagesPromise: Promise<string[]> | undefined;
  const loadEarlierOwnerMessages = () => {
    earlierOwnerMessagesPromise ??= (async () => {
      // A chat-app run's message is not loaded with the run, so it is read here by the same checks.
      const sourceId =
        sourceMessage?.id ?? (run.trigger === "messaging" ? run.sourceMessageId : undefined);
      if (
        !run.threadId ||
        !ownerStartedRun ||
        messagingChannelRun ||
        !sourceId ||
        run.trigger === BACKGROUND_HELPER_TRIGGER ||
        run.trigger === HELPER_RESULT_TRIGGER
      )
        return [];
      const source = await deps.prisma.message.findUnique({
        where: { id: sourceId },
        select: { seq: true, threadId: true, authorUserId: true, role: true, createdAt: true },
      });
      if (
        source?.role !== "user" ||
        source.threadId !== run.threadId ||
        source.authorUserId !== run.userId
      )
        return [];
      const rows = await deps.prisma.message.findMany({
        where: {
          threadId: run.threadId,
          role: "user",
          authorUserId: run.userId,
          seq: { lt: source.seq },
          createdAt: {
            gte: new Date(source.createdAt.getTime() - REVIEW_OWNER_MESSAGES_WINDOW_MS),
          },
        },
        orderBy: { seq: "desc" },
        // Messages with only files or images hold no words, so look a little further back.
        take: REVIEW_OWNER_MESSAGES * 4,
        select: { id: true, blocks: true },
      });
      const kept: string[] = [];
      for (const row of rows) {
        const read = readMessageBlocks(row);
        // A message that lost entries may have lost the owner's limits, so the reviewer gets no
        // earlier messages rather than a partial history that reads as permission.
        if (!read.intact) return [];
        const text = read.blocks
          .flatMap((block) => (block.kind === "text" ? [block.text] : []))
          .join("\n");
        if (text.trim()) kept.push(text);
        if (kept.length === REVIEW_OWNER_MESSAGES) break;
      }
      return kept.reverse();
    })();
    return earlierOwnerMessagesPromise;
  };
  let trustedSitesPromise: Promise<Set<string>> | undefined;
  const loadTrustedSites = () => {
    trustedSitesPromise ??= deps.prisma.externalEffect
      .findMany({
        where: {
          runId,
          kind: { in: [...SITE_SENDING_TOOLS] },
          status: { in: PASSED_EFFECT_STATUSES },
        },
        select: { request: true, reviewDecision: true },
      })
      .then(async (rows) => {
        const sites = sitesInText(await loadOwnerWords());
        for (const row of rows) {
          // Auto Review passed that one URL on what it carried; the owner never gave the site.
          if (row.reviewDecision === "pass") continue;
          const url = (row.request as { url?: unknown } | null)?.url;
          const site = typeof url === "string" ? urlSite(url) : undefined;
          if (site) sites.add(site);
        }
        return sites;
      });
    return trustedSitesPromise;
  };
  const routineNamesNewSite = async (prompt: string) => {
    const trusted = await loadTrustedSites();
    const rules = await loadApprovalRules();
    return [...sitesInText(prompt)].some(
      (site) => !trusted.has(site) && !siteAlwaysAllowed(rules, site),
    );
  };
  let trustedConnectorsPromise: Promise<Set<string>> | undefined;
  const loadTrustedConnectors = () => {
    const providers = connectedPlugins.map((plugin) => plugin.provider);
    trustedConnectorsPromise ??= deps.prisma.externalEffect
      .findMany({
        where: { runId, status: { in: PASSED_EFFECT_STATUSES } },
        select: { kind: true, request: true, batchActions: true },
      })
      .then(
        (rows) =>
          new Set(
            rows
              .filter((row) => !BUILTIN_AGENT_TOOL_NAMES.has(row.kind))
              .flatMap((row) =>
                connectorTrustKeys(
                  storedBatchActions(row.batchActions),
                  boundDirectApprovalDetails(row.request, CATALOG_APPROVAL_TOOL)?.route ??
                    catalogApprovalDetails(row.request, CATALOG_APPROVAL_TOOL)?.route,
                  connectorKindFromToolName(row.kind, providers),
                  providers,
                ),
              ),
          ),
      );
    return trustedConnectorsPromise;
  };
  // Channel and webhook text this run took in mid-turn is not the owner's. Rows queued
  // before origins were recorded are recognized by their channel message.
  const mailReference =
    hasExternalMail(taskPrompt) || hasExternalMail(JSON.stringify(sourceMessage?.blocks ?? []));
  const externalMail = input.inheritedMail === true || mailReference;
  const receivedOutsideMessage = async () =>
    externalMail ||
    Boolean(
      await deps.prisma.steeringMessage.findFirst({
        where: {
          runId,
          claimedAt: { not: null },
          OR: [
            { originTrigger: { not: null } },
            { message: { blocks: { array_contains: [{ kind: "channel_message" }] } } },
          ],
        },
        select: { id: true },
      }),
    );
  return {
    externalMail,
    mailReference,
    loadApprovalRules,
    loadApprovalModel,
    loadAutoReviewPreference,
    loadOwnerWords,
    loadEarlierOwnerMessages,
    loadTrustedSites,
    routineNamesNewSite,
    loadTrustedConnectors,
    receivedOutsideMessage,
  };
}

export function hasExternalMail(text: string) {
  return (
    text.includes("[[external_mail:") ||
    text.includes('"source":"external_mail"') ||
    text.includes("external_mail_") ||
    text.includes("外部邮件 · ")
  );
}

export async function resolveExternalMail(
  prisma: PrismaClient,
  actor: { userId: string; spaceId: string },
  threadId: string,
  refId: string,
) {
  const org = companyWorkspaceOrg(),
    { userId, spaceId } = actor;
  if (!org || !threadId) return;
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.org_id',${org},true),set_config('app.space_id',${spaceId},true),set_config('app.user_id',${userId},true),set_config('app.rls_bypass','off',true)`;
    const rows = await tx.$queryRaw<
      Array<{
        mail_thread: string;
        message_id: string;
        content_digest: string;
        role: "member" | "owner" | "admin";
        email: string;
      }>
    >`
 SELECT g.mail_thread,g.message_id,g.content_digest,m.role,u.email FROM torchling_planner.mail_reference_grants g
 JOIN public.member m ON m."organizationId"=g.org AND m."userId"=g.owner_user_id
 JOIN public."user" u ON u.id=g.owner_user_id AND u."deactivatedAt" IS NULL
 JOIN public.threads t ON t.id=g.thread_id AND t."userId"=g.owner_user_id AND t."spaceId"=g.space_id AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
 WHERE g.org=${org} AND g.space_id=${spaceId} AND g.owner_user_id=${userId} AND g.thread_id=${threadId}
 AND g.ref_id=${refId}::uuid AND g.expires_at>now() AND g.revoked_at IS NULL AND g.tainted AND torchling_planner.event_scope(g.org,g.space_id)`;
    return rows[0];
  });
  if (!row) return;
  const mail = await liveMail(
    { org, spaceId, userId, email: row.email, role: row.role },
    row.mail_thread,
    row.message_id,
  );
  if (mail.contentDigest !== row.content_digest) return;
  return {
    source: mail.source,
    tainted: mail.tainted,
    subject: mail.subject,
    snippet: mail.snippet,
  };
}
