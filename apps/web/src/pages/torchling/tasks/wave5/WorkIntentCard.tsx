import { Button } from "@rakazo/ui-web";
import { useState } from "react";
import { WorkApiError } from "../api";
import type { Draft, GroupLink, IntentResult, Mechanism, Options } from "../types";
import { WorkCodes } from "./WorkDualStatusPill";
import { completeIntent, startIntent, workMessage } from "./work-overview-api";

const placeholders = new Set([
  "待定",
  "略",
  "无",
  "暂无",
  "tbd",
  "todo",
  "n/a",
  "none",
  "-",
  "...",
]);
export function checkCriteria(value: string) {
  const clean = value.replace(/\s+/gu, "").toLowerCase();
  return !clean || placeholders.has(clean)
    ? "请填写可核验的具体标准，不能使用空白或占位词。"
    : null;
}

type Reserved = Extract<IntentResult, { intentId: string }>;
export function useWorkIntent() {
  const [result, set] = useState<IntentResult>();
  const [link, showLink] = useState<GroupLink>();
  const current = result && "intentId" in result ? result : undefined;
  const [mode, select] = useState<Mechanism>("single");
  function failure(error: Error) {
    if (error instanceof WorkApiError && error.linked) showLink(error.linked);
    return workMessage(error);
  }
  async function prepare(draft: Draft, confirmId: string, options: Options) {
    if (draft.reviewerId && !options.reviewers.some((r) => r.id === draft.reviewerId))
      throw Error("请选择当前空间的验收同事。");
    if (
      !options.bots.some((bot) => bot.id === draft.leadBotId) ||
      draft.spaceId !== options.space.id
    )
      throw Error("请确认主 Bot 和所属空间。");
    if (current?.outcome === "ready_to_confirm") {
      if (current.missingFields?.length) throw Error("请补齐验收要求。");
      return current;
    }
    let next: IntentResult;
    if (current) {
      const fields: { criteria?: string; reviewerId?: string } = {};
      if (current.missingFields.includes("criteria") && draft.criteria)
        fields.criteria = draft.criteria;
      if (current.missingFields.includes("reviewerId") && draft.reviewerId)
        fields.reviewerId = draft.reviewerId;
      if (!fields.criteria && !fields.reviewerId) throw Error("请先补齐至少一项要求。");
      next = await completeIntent(draft.spaceId, current.intentId, current.intentRevision, fields);
    } else {
      next = await startIntent(draft, confirmId, mode);
    }
    if (
      "intentId" in next &&
      (next.spaceId !== draft.spaceId ||
        (next.leadBot && next.leadBot.id !== draft.leadBotId) ||
        (current &&
          (next.intentId !== current.intentId ||
            next.intentRevision <= current.intentRevision ||
            next.reservedDisplayCode !== current.reservedDisplayCode)))
    )
      throw Error("任务版本或空间不一致，请重新确认。");
    set(next);
    if (next.outcome !== "ready_to_confirm") return;
    if (!draft.reviewerId || !draft.criteria || next.missingFields?.length)
      throw Error("请补齐验收要求。");
    return next;
  }
  const binding = (intent?: Reserved) =>
    intent ? { intentId: intent.intentId, intentRevision: intent.intentRevision } : {};
  return { result, current, mode, select, prepare, binding, link, failure };
}

export function WorkIntentCard({
  result,
  link,
  open,
  select,
}: {
  result?: IntentResult;
  link?: GroupLink;
  open: (link: GroupLink) => void;
  select: (id: string) => void;
}) {
  if (link)
    return (
      <div role="status" className="flex flex-wrap items-center gap-2 sm:col-span-2">
        群消息已转为任务 <WorkCodes work={{ taskNo: link.linkedTaskNo }} />
        <Button type="button" variant="secondary" onClick={() => open(link)}>
          查看原单
        </Button>
      </div>
    );
  if (!result) return null;
  return (
    <section
      aria-label="任务要件"
      className="space-y-2 rounded-xl bg-muted/50 p-4 text-body-sm leading-relaxed sm:col-span-2"
    >
      {result.outcome === "advisory_only" ? (
        <p role="status">当前仅可咨询，尚未预留编号。请核对空间及主 Bot 权限。</p>
      ) : result.outcome === "selection_required" ? (
        <>
          <p>请选择对应的工作空间，尚未建单。</p>
          {result.candidates?.map((c) => (
            <Button type="button" variant="ghost" key={c.id} onClick={() => select(c.id)}>
              {c.name}
            </Button>
          ))}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3" role="status">
            <WorkCodes work={{ taskNo: result.reservedDisplayCode }} />
            <strong>
              {result.outcome === "incomplete"
                ? "待补齐 · " +
                  result.missingFields
                    .map((key) => (key === "criteria" ? "验收标准" : "验收人"))
                    .join("、")
                : "待确认"}
            </strong>
            <span className="text-muted-foreground">仅预留编号，尚未建单或派发</span>
          </div>
          {result.recommendedSummary && <p>{result.recommendedSummary}</p>}
        </>
      )}
    </section>
  );
}
