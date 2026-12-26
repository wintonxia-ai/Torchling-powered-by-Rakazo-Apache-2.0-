import { Button, SectionHeading } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import type { Audit } from "../live/AuditCard";
import { AuditCard } from "../live/AuditCard";
import type { Controls } from "./EvolutionProposalCard";
import { EvolutionProposalCard } from "./EvolutionProposalCard";
import type { Historical } from "./schemas";

type Props = {
  controls: Controls;
  items: Historical[];
  total: number;
  events: Audit[];
  loading: boolean;
  more: boolean;
  fetching: boolean;
  next: () => unknown;
  error: ReactNode;
  emptyHint?: string;
};
export function ProposalHistory({
  controls,
  items,
  total,
  events,
  loading,
  more,
  fetching,
  next,
  error,
  emptyHint,
}: Props) {
  const byEvent = new Map(events.map((card) => [card.eventId, card]));
  const linked = new Set(items.map((item) => item.eventId));
  const separate = events.filter((card) => !linked.has(card.eventId));
  return (
    <section aria-label="提案历史" className="min-w-0 space-y-3 text-body-sm">
      <SectionHeading variant="title">
        提案历史{total > 0 && <span className="ms-2 text-muted-foreground">{total} 项</span>}
      </SectionHeading>
      {loading ? (
        <p role="status">正在读取提案历史…</p>
      ) : (
        !items.length &&
        !error && <p className="text-muted-foreground">{emptyHint ?? "暂无提案记录"}</p>
      )}
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        {items.map((item) => {
          const audit = item.eventId ? byEvent.get(item.eventId) : undefined;
          return (
            <div key={item.id} className="min-w-0">
              <EvolutionProposalCard item={item} controls={controls} audit={audit} />
              {!audit && item.scopeKind !== "personal_home" && item.eventId && (
                <details className="mt-1 px-3 wrap-anywhere">
                  <summary className="cursor-pointer">审计详情</summary>
                  {item.decidedAt && <p>{new Date(item.decidedAt).toLocaleString("zh-CN")}</p>}
                  记录编号 {item.eventId}
                </details>
              )}
            </div>
          );
        })}
      </div>
      {error ||
        (more && (
          <Button variant="secondary" disabled={fetching} onClick={() => void next()}>
            更多历史
          </Button>
        ))}
      {!!separate.length && (
        <>
          <SectionHeading variant="title">其他审计记录</SectionHeading>
          <div className="grid min-w-0 gap-3 md:grid-cols-2">
            {separate.map((card) => (
              <AuditCard key={card.eventId} card={card} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
