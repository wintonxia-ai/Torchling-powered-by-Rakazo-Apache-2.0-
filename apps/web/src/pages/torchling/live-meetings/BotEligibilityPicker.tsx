import type { LiveMeetingBotEligibility } from "@rakazo/contracts/live-meetings";
import {
  LIVE_MEETING_MAX_BOTS_PER_USER,
  LIVE_MEETING_SKILL_ID,
} from "@rakazo/contracts/live-meetings";
import { Button } from "@rakazo/ui-web";
import { Link } from "react-router-dom";

export function BotEligibilityPicker({
  bots,
  selectedId,
  onSelect,
  onMountSkill,
}: {
  bots: LiveMeetingBotEligibility[];
  selectedId: string | null;
  onSelect: (botId: string | null) => void;
  onMountSkill?: (botId: string) => void;
}) {
  const eligible = bots.filter((bot) => bot.eligible);
  const blocked = bots.filter((bot) => !bot.eligible);
  return (
    <div className="space-y-4" data-testid="bot-eligibility-picker">
      <section className="space-y-2">
        <h3 className="text-body-sm font-medium">可参会</h3>
        <p className="text-caption text-muted-foreground">
          每人限带 {LIVE_MEETING_MAX_BOTS_PER_USER} 台同时具备对外邮箱身份与在线会议技能的 Bot。
        </p>
        {eligible.length === 0 ? (
          <p className="text-body-sm text-muted-foreground">暂无可直接参会的 Bot。</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {eligible.map((bot) => {
              const active = selectedId === bot.botId;
              return (
                <Button
                  key={bot.botId}
                  size="sm"
                  variant={active ? "secondary" : "outline"}
                  aria-pressed={active}
                  onClick={() => onSelect(active ? null : bot.botId)}
                >
                  {active ? "✓ " : ""}
                  {bot.name}
                </Button>
              );
            })}
          </div>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="text-body-sm font-medium">暂不可参会</h3>
        {blocked.length === 0 ? (
          <p className="text-body-sm text-muted-foreground">没有被门禁拦住的 Bot。</p>
        ) : (
          <ul className="space-y-2">
            {blocked.map((bot) => (
              <li
                key={bot.botId}
                className="rounded-lg border bg-muted/40 px-3 py-2 text-body-sm"
                data-reason={bot.reasonCode}
              >
                <p className="font-medium text-muted-foreground">{bot.name}</p>
                {bot.reasonCode === "NO_EXTERNAL_MAILBOX" ? (
                  <p>
                    未开通对外邮箱身份{" "}
                    <Link className="underline" to="/w/settings/vault">
                      去身份与邮箱开通 ↗
                    </Link>
                  </p>
                ) : bot.reasonCode === "MISSING_LIVE_MEETING_SKILL" ? (
                  <p className="flex flex-wrap items-center gap-2">
                    <span>未装配在线会议技能</span>
                    <Button size="sm" variant="outline" onClick={() => onMountSkill?.(bot.botId)}>
                      1 键装配
                    </Button>
                  </p>
                ) : (
                  <p>{bot.humanReasonZh}</p>
                )}
                <p className="sr-only">{LIVE_MEETING_SKILL_ID}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
