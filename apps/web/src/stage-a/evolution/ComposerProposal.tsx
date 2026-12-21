import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button, toast } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { Controls, Receipt } from "./EvolutionProposalCard";
import { EvolutionProposalCard, states } from "./EvolutionProposalCard";
import type { Proposal } from "./schemas";

function feedback({ result, terminal }: Receipt) {
  if (!result)
    return terminal
      ? "提案" + states[terminal.state] + "，本次请求归属未核实。"
      : "提交结果待核对，请查看治理提案与审计记录。";
  if ("rejected" in result) return "已拒绝，未执行变更。";
  return result.readbackStatus === "unverified_after_commit"
    ? "已提交，生效未核实"
    : "已提交，回读已验证" + (result.replayed ? "（原决定）" : "");
}

type Props = {
  legacy?: ReactNode;
  items: Proposal[];
  controls: Controls;
  receipt?: Receipt;
  warning: string;
  more: boolean;
  fetching: boolean;
  failed: boolean;
  next: () => unknown;
};

export function ComposerProposal({
  legacy,
  items,
  controls,
  receipt,
  warning,
  more,
  fetching,
  failed,
  next,
}: Props) {
  const [selected, choose] = useState("");
  const [, checkTime] = useState(0);
  const notified = useRef("");
  useEffect(() => {
    if (receipt && receipt.requestId !== notified.current) {
      notified.current = receipt.requestId;
      toast(feedback(receipt), { closeButton: true });
    }
  }, [receipt]);
  useEffect(() => {
    if (warning) toast.warning(warning, { closeButton: true });
  }, [warning]);
  const now = Date.now();
  const available = items.filter((item) => item.canDecide && controls.deadline(item) > now);
  const deadline = Math.min(...available.map((item) => controls.deadline(item)));
  useTimeout(
    () => checkTime((n) => n + 1),
    Number.isFinite(deadline) ? Math.min(2147483647, deadline - now) : null,
  );
  const index = Math.max(
    0,
    available.findIndex((item) => item.id === selected),
  );
  const item = available[index];
  useEffect(() => {
    if (!item && more && !fetching && !failed) void next();
  }, [item, more, fetching, failed, next]);
  if (!item) return legacy ?? null;
  const following = available[index + 1];
  return (
    <section
      aria-label="待确认提案"
      className="mx-3 mb-9 flex min-w-0 shrink-0 items-center md:mx-[max(1.5rem,calc((100%_-_60rem)/2))] gap-2 rounded-xl bg-muted px-3 py-2 text-foreground"
    >
      <EvolutionProposalCard
        compact
        key={JSON.stringify([item.id, item.diffDigest])}
        item={item}
        controls={controls}
      />
      {(available.length > 1 || more) && (
        <Button
          variant="ghost"
          size="sm"
          disabled={controls.busy || fetching}
          onClick={() => {
            if (following) choose(following.id);
            else if (more) void next();
            else choose("");
          }}
        >
          {following || !more ? "下一项" : failed ? "重试" : "更多待确认提案"}
        </Button>
      )}
    </section>
  );
}
