import { useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { SettingsSwitchRow } from "../../components/settings/SettingsRows";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import type { Directory } from "../directory";
import { useNavigationAccess } from "../navigation-cache";

type Props = {
  bot: Pick<Bot, "id" | "spaceId" | "parentBotId" | "archivedAt" | "dailyCheckIns">;
  data: Pick<Directory, "uid" | "spaces" | "bots" | "publicBots" | "posts">;
  editable: boolean;
  onSaved: (bot: Bot) => void;
};

export function BotDailyCheckInToggle({ bot, data, editable, onSaved }: Props) {
  const uid = useQueryUserId();
  const access = useNavigationAccess();
  if (
    !editable ||
    !uid ||
    uid !== data.uid ||
    access.blocked ||
    (access.uid && uid !== access.uid) ||
    bot.archivedAt ||
    bot.parentBotId !== null ||
    !data.spaces.some((space) => space.id === bot.spaceId && space.kind === "private") ||
    !data.bots.some((entry) => entry.id === bot.id && typeof entry.isMain === "boolean") ||
    data.publicBots.some((entry) => entry.id === bot.id) ||
    data.posts?.some((entry) => entry.id === bot.id)
  )
    return null;
  return (
    <SpaceRpcProvider spaceId={bot.spaceId}>
      <CheckInSwitch key={bot.id} bot={bot} onSaved={onSaved} />
    </SpaceRpcProvider>
  );
}

function CheckInSwitch({ bot, onSaved }: Pick<Props, "bot" | "onSaved">) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const save = useSave({
    save: (dailyCheckIns: boolean, rpc) => rpc.bots.update({ botId: bot.id, dailyCheckIns }),
    stale: [queries.bots.list.key(), queries.bots.get.queryKey({ input: { botId: bot.id } })],
    failed: t`巡检设置保存失败，请重试`,
    onSaved: (updated) => onSaved(updated),
  });
  return (
    <SettingsSwitchRow
      label={t`每日主动卡点巡检`}
      description={t`仅在非勿扰时段巡检超 24 小时未推进的任务，默认汇入早晚报，受月度巡检预算限制。`}
      checked={save.pending ? !!save.input : (bot.dailyCheckIns ?? true)}
      disabled={save.pending}
      onCheckedChange={save.run}
    />
  );
}
