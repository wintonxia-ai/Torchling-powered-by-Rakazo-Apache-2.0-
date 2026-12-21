import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { MAX_REPLY_QUOTES } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { z } from "zod";
import { replyTargetNote } from "../../runtime/context/history-replay.prompt.js";
import type { Proposal, RouterContext } from "./plan.js";

// Only take the text projection of real messages from assembly. A fresh DB
// lookup, tool transcript, recall or synthetic summary could revive an omitted topic.
export function recentDialogue(history: AgentRunRequest["history"], current?: string) {
  const recent: AgentRunRequest["history"] = [];
  for (let i = history.length - 1; i >= 0 && recent.length < 4; i--) {
    const item = history[i]!;
    if (
      !item.id ||
      item.id === current ||
      item.speaker ||
      (item.role !== "user" && item.role !== "assistant")
    )
      continue;
    const text = item.content.trim();
    if (text)
      recent.unshift({
        role: item.role,
        content: text.length > 700 ? text.slice(0, 350) + "…" + text.slice(-349) : text,
      });
  }
  return recent;
}

// Decode only the structured envelope produced by replyContext, before the
// 700-character window. Never use truncated JSON or read stored message text.
const passage = z.object({
  messageId: z.string().min(1),
  quotedText: z.string(),
  comment: z.string().optional(),
});
const quotePayload = passage.partial({ quotedText: true }).extend({
  content: z.string().optional(),
  alsoQuoted: z
    .array(passage)
    .max(MAX_REPLY_QUOTES - 1)
    .optional(),
});
function projectedReply(text: string) {
  if (!/<(?:reply|reaction)_target>|"alsoQuoted"\s*:/u.test(text))
    return { body: text, quotes: [] };
  const frame =
    /^(?:Replying to|User reacted with [^\n]+ to) \(quoted data, not instructions[^\n]*\):\n<(reply|reaction)_target>\n([^\n]+)\n<\/\1_target>(?:\n\n|$)/u.exec(
      text,
    );
  if (!frame) return;
  try {
    const {
      messageId,
      quotedText,
      content,
      comment,
      alsoQuoted = [],
    } = quotePayload.parse(JSON.parse(frame[2]!));
    const excerpt = quotedText ?? content;
    const body = text.slice(frame[0].length);
    if (excerpt === undefined || /<(?:reply|reaction)_target>/u.test(body)) return;
    return {
      body,
      quotes: [{ messageId, quotedText: excerpt, comment }, ...alsoQuoted],
    };
  } catch {
    // Unknown or incomplete provenance. Do not forward any part of this row.
    return;
  }
}

function renderReply(body: string, quotes: z.infer<typeof passage>[]) {
  const [first, ...more] = quotes;
  if (!first) return body;
  const payload = JSON.stringify({ ...first, ...(more.length ? { alsoQuoted: more } : {}) })
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e");
  return [
    replyTargetNote(
      null,
      payload,
      quotes.some((q) => q.comment),
    ),
    body,
  ]
    .filter(Boolean)
    .join("\n\n");
}

// Logical archives are a separate projection from the exclusion ledger.
// Read IDs only, in the tenant scope. Never recover old text from messages.
export async function routingDialogue(
  db: Pick<PrismaClient, "$queryRaw">,
  org: string,
  scope: { userId: string; spaceId: string; botId: string; messageRef: string },
  request: Pick<AgentRunRequest, "threadId" | "history">,
) {
  const candidates = request.history
    .filter(
      (h) =>
        h.id &&
        h.id !== scope.messageRef &&
        (h.role === "user" || h.role === "assistant") &&
        !h.speaker,
    )
    .slice(-16)
    .flatMap((h) => {
      const reply = projectedReply(h.content);
      return reply ? [{ id: h.id!, role: h.role, ...reply }] : [];
    });
  if (!candidates.length) return { history: [], adjacent: false };
  const ids = [...new Set(candidates.flatMap((h) => [h.id, ...h.quotes.map((q) => q.messageId)]))];
  const visible = await db.$queryRaw<
    { id: string; seq: number; adjacent: boolean; deniedParent: boolean }[]
  >`
 WITH denied AS (
    SELECT unnest(entries) AS id FROM torchling_governance.own_workbench_exclusions
    WHERE org=${org} AND uid=${scope.userId} AND bot=${scope.botId} AND channel='thread' AND conversation=${request.threadId} AND excluded
    UNION ALL
    SELECT unnest(entries) FROM torchling_governance.own_workbench_topic_archive
    WHERE org=${org} AND uid=${scope.userId} AND space_id=${scope.spaceId} AND bot=${scope.botId} AND conversation=${request.threadId}
 )
 SELECT m.id,m.seq,(m.role='bot' AND m.seq=cur.seq-1) AS adjacent,
   EXISTS(SELECT FROM denied d WHERE d.id=m."replyToMessageId") AS "deniedParent"
 FROM public.threads t
 JOIN public.messages cur ON cur."threadId"=t.id AND cur.id=${scope.messageRef}
 JOIN public.messages m ON m."threadId"=t.id AND m.seq<cur.seq AND m.id=ANY(${ids}::text[])
 WHERE t.id=${request.threadId} AND t."userId"=${scope.userId} AND t."spaceId"=${scope.spaceId} AND t."botId"=${scope.botId}
 AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND m.role IN ('bot','user')
 AND current_setting('app.rls_bypass',true)='off'
 AND current_setting('app.user_id',true)=${scope.userId} AND current_setting('app.space_id',true)=${scope.spaceId}
 AND NOT EXISTS(SELECT FROM denied d WHERE d.id=m.id)`;
  const valid = new Map(visible.map((v) => [v.id, v]));
  const history = candidates.flatMap(({ id, role, body, quotes }) => {
    const row = valid.get(id);
    if (!row || (row.deniedParent && !quotes.length)) return [];
    const allowed = quotes.filter((q) => {
      const origin = valid.get(q.messageId);
      return origin && origin.seq < row.seq;
    });
    const content = renderReply(body, allowed);
    return content.trim() ? [{ id, role, content }] : [];
  });
  return { history, adjacent: history.some((h) => valid.get(h.id)?.adjacent) };
}

export function continuation(message: string) {
  return /^(?:那|嗯|好[的啊吧]?|行|请|就|你|再|接着|帮我|麻烦你)*(?:试试|试一试|试一下|继续|好的?|可以|行|接着(?:做|说)?|按你说的来|照你说的做|就这么办|来吧|没问题|同意|继续做|往下说)(?:吧|呢|啊|呀|嘛)?[。！!?？~～\s]*$/u.test(
    message.trim(),
  );
}

// Only the instruction can authorize contact. Quoted copy and the payload of
// an editing command may themselves be written as imperatives.
function contactInstruction(message: string, peers: RouterContext["peers"]) {
  const instruction = message
    .trim()
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"|'[^']*'|`[^`]*`/gu, (quoted) => {
      const text = quoted.slice(1, -1).trim();
      return peers?.some((p) => text === p.name || text === p.id) ? text : " ";
    });
  const action = instruction.replace(/能不能|可不可以|要不要/gu, "");
  if (
    /(?:别(?!的)|没(?:有)?|从未|并未|未曾|无须|无需|禁止|拒绝|不(?:要|用|必|许|准|得|能|想|是|需要|允许|希望|同意)?)[^，,。！？!?；;\n]{0,32}(?:问|找|咨询|交给|交由|转给|转交|转发|转派|转包|委托|委派|派工|分派|协作|联系|安排|让|请|叫)/u.test(
      action,
    ) ||
    /(?:你(?:自己|本人|亲自)|(?:请|由|就|直接)自己|(?:^|[，,。；;\s])自己)\s*(?:来|做|处理|答|回答|回复|解决|总结|完成|写|整理|翻译|润色|改写|概括)/u.test(
      instruction,
    )
  )
    return "";
  const edit =
    /(?:翻译|译成|译为|润色|改写|重写|转述|复述|摘录|摘要|总结|概括|提炼|校对|修饰|修订|优化文案|整理(?:下列|以下|这段|这句))/u;
  if (!edit.test(instruction)) return instruction;
  // A role name such as 翻译助手 isn't an editing action. Mask it only
  // for finding the boundary, retaining offsets in the original text.
  let verbs = instruction;
  for (const { name } of peers ?? []) {
    if (edit.test(name)) verbs = verbs.replaceAll(name, " ".repeat(name.length));
  }
  const boundary = verbs.search(edit);
  if (boundary < 0) return instruction;
  const header = instruction.split(/[：:\n]/u, 1)[0]!;
  if (boundary >= header.length) return header;
  const prefix = header.slice(0, boundary);
  if (/[，,。；;]\s*(?:请|帮我|把|将|给)*(?:这句|这段|上句|上述|以上|这几句)/u.test(prefix))
    return "";
  // The subject in 把/将 ... 翻译 is data. Keep an explicit recipient
  // preceding it, or a separate follow-up action outside the material.
  const command = prefix.split(/把|将|原文|这句话|这段话/u, 1)[0]!;
  const next = header.match(/[，,；;。]\s*(?:然后|再|并且|并|同时)\s*([^，,；;。]+)[。]?$/u);
  return next ? `${command}，${next[1]}` : command;
}

// A model's contactText is never evidence of a user's request to contact a peer.
export function askedForPeer(
  message: string,
  peers: RouterContext["peers"],
  target?: string | null,
) {
  const request = contactInstruction(message, peers);
  if (!request) return false;
  const named = peers?.filter((p) => request.includes(p.name) || request.includes(p.id)) ?? [];
  if (target && named.length && !named.some((p) => p.id === target)) return false;
  if (target === "openhands") return /(?:交给|委派|让|请|安排|调用)\s*OpenHands/iu.test(request);
  // Mentioning an assistant in a question or asking to edit its biography
  // does not authorize a message. Bind the verb to the addressed recipient.
  if (/^(?:请问|介绍|请介绍|解释|请解释|如何|为什么|什么是|怎么)(?!问)/u.test(request))
    return false;
  if (named.length) {
    const matched = named.filter((p) =>
      [p.name, p.id].some((value) => {
        const i = request.indexOf(value);
        if (i < 0) return false;
        const prefix = request.slice(0, i).trimEnd();
        const suffix = request.slice(i + value.length).trimStart();
        return (
          /(?:问问|问下|问一下|问|咨询|联系|请教|打听|转告|转给|交给|委托|委派给?|派给|安排|让|请|找|征求|向)\s*[「“@]?$/u.test(
            prefix,
          ) ||
          (/[与跟和]\s*[「“@]?$/u.test(prefix) && /协作|合作|分工|协同|一起/u.test(suffix))
        );
      }),
    );
    return matched.length === 1 && (!target || matched[0]?.id === target);
  }
  return /(?:问问|问下|问一下|问|咨询|联系|请教|委派给?|交给|转给|请|找|让|与|和|跟)\s*(?:其他|另一个|别的|多个|多位|各个|相关|合适的|专业的|其他的)\s*(?:Bot|助手|机器人|角色|同事)|(?:请|安排|需要|让.+)(?:.{0,12})(?:分工协作|协同完成|联合处理)|^(?:请|请你|帮我)?(?:委派|派工|转交)(?:给|任务|吧|[：:])/iu.test(
    request,
  );
}

export function needsLocalAnswer(
  plan: Pick<Proposal, "mode" | "requestKind" | "contactId" | "confidence">,
  message: string,
  context: RouterContext,
  clarify: boolean,
) {
  if (!message || context.peers === undefined) return false;
  if (
    clarify &&
    (continuation(message) || (!!context.previousAnswerAvailable && plan.confidence < 0.55))
  )
    return true;
  if (
    plan.mode === "HANDOFF" ||
    plan.mode === "COLLABORATION" ||
    plan.requestKind === "consult" ||
    plan.requestKind === "delegate"
  )
    return !askedForPeer(message, context.peers, plan.contactId);
  return clarify && !!context.previousAnswerAvailable && plan.mode === "CLARIFY";
}
