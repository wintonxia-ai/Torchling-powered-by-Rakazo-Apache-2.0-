import type { Preview } from "./schemas";
export function MetaConfirmation({ card }: { card: NonNullable<Preview["meta"]> }) {
  const label = card.kind === "organization" ? "组织" : card.kind === "bot" ? "Bot" : "技能";
  return (
    <section className="space-y-1 rounded-lg bg-muted p-3 text-body-sm" aria-label="本人确认">
      <p>
        人类复核人　{card.reviewer}
        {card.reviewNode ? " · 交付前复核" : ""}
      </p>
      {["organization", "bot", "attach"].includes(card.kind) && (
        <p>
          本次新建 Bot {card.newBots} 个 · 复用已有 Bot {card.reusedBots} 个
        </p>
      )}
      {card.remaining !== null && (
        <p>
          剩余{label}日额 {card.remaining} 次
          {card.kind === "organization" ? " · 建组仅扣组织日额" : ""}
        </p>
      )}
      <p>请于 {new Date(card.expiresAt).toLocaleTimeString("zh-CN")} 前亲自确认。</p>
    </section>
  );
}
