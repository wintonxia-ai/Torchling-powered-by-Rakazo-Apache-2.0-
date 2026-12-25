import type { Bot } from "@rakazo/contracts";
import { Button, Empty, OptionSelect } from "@rakazo/ui-web";
import { BotVoiceCard } from "../../components/voice/BotVoiceCard";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { useBotOptions } from "../../shell-v3/workspace-context";
import { LiveSlot } from "../../stage-a/live/slots";
import { BotEnterpriseStandard } from "../settings/EnterpriseStandardsSettings";
import { KnowledgeSection } from "../space/KnowledgeSection";
import { Bindings } from "../torchling/devices/DevicesPage";
import { CurrentNorm } from "../torchling/org/CurrentNorm";
import type { Instance } from "../torchling/org/studio";
import { PassportSlot } from "../torchling/torchlink/slots";
import type { DetailFrame } from "./BotDetailShell";
import { Preferences, PrivateDetailShell } from "./BotDetailShell";
import { BotPositions } from "./bot-positions";
import { BotApps, BotSkills, BotWorkflows, TeamApps } from "./capability-details";
import { InstanceCard } from "./instance-card";
import { PersonalPositionManager } from "./PersonalPositionManager";
import { RoleEditor, usePosition } from "./private-roles";
import { ProjectWorkflows } from "./workflow-reference";

export { tabs } from "./BotDetailShell";
export function Positions({
  bot,
  team = false,
  positionKind,
}: {
  bot: Bot;
  team?: boolean;
  positionKind?: Instance["kind"];
}) {
  const state = usePosition(bot);
  if (state.isError)
    return (
      <p role="alert">
        {state.error.message}{" "}
        <Button variant="ghost" onClick={() => void state.refetch()}>
          重试
        </Button>
      </p>
    );
  if (!state.data) return <p>正在读取任职…</p>;
  return (
    <>
      {!team && (!positionKind || positionKind === "private") && state.data.kind === "private" ? (
        <>
          <PersonalPositionManager
            key={bot.id}
            botId={bot.id}
            space={bot.spaceId}
            onChanged={() => void state.refetch()}
          />
          <details className="my-3">
            <summary className="cursor-pointer rounded-xl bg-muted px-4 py-3 font-medium">
              增减任职岗位
            </summary>
            <RoleEditor bot={bot} data={state.data} />
          </details>
        </>
      ) : (
        <BotPositions bot={bot} kind={positionKind ?? (team ? "team" : undefined)} />
      )}
      {team && (
        <p className="text-body-sm text-muted-foreground">
          调整任职请在 AI组织成员列表提议，由负责人确认后生效。
        </p>
      )}
      {positionKind ? <CurrentNorm inline /> : <BotEnterpriseStandard spaceId={bot.spaceId} />}
    </>
  );
}
export function RoleWorkbenchPanel({
  bots,
  botId,
  onSelectBot,
  projectProfile,
  team = false,
  positionKind,
  instance,
  close,
  actions,
  refresh,
  canEditPassport = false,
  initial = "positions",
}: DetailFrame & {
  bots: Bot[];
  botId?: string;
  onSelectBot: (id: string) => void;
  team?: boolean;
  positionKind?: Instance["kind"];

  refresh?: () => Promise<void>;
  projectProfile?: Instance["projectProfile"];
  canEditPassport?: boolean;
}) {
  const user = useQueryUserId();
  const botOptions = useBotOptions(bots);
  const bot = bots.find((b) => b.id === botId) ?? (!botId ? bots[0] : undefined);
  const selector =
    bots.length > 1 || !bot ? (
      <OptionSelect
        id="capability-bot"
        aria-label="当前 Bot"
        value={bot?.id ?? null}
        placeholder="选择 Bot"
        options={botOptions}
        onValueChange={onSelectBot}
        disabled={!bots.length}
        className="min-w-0 max-w-48 flex-1"
      />
    ) : null;
  if (!bot)
    return (
      <Empty role="status">
        {selector}
        {bots.length ? "请选择要查看的 Bot。" : "当前空间没有可查看的 Bot。"}
      </Empty>
    );
  // The detail response, never the presence of a profile alone, grants editing.
  const project = !!projectProfile || positionKind === "project" || instance?.kind === "project";
  const profile = instance?.projectProfile ?? projectProfile;
  const readOnly =
    instance?.edit === false ||
    instance?.kind === "public" ||
    (instance && (instance.id !== bot.id || instance.space !== bot.spaceId)) ||
    (project && !(instance?.kind === "project" && instance.edit && profile));
  const passport = !readOnly && canEditPassport;
  return (
    <SpaceRpcProvider key={bot.id} spaceId={bot.spaceId}>
      <PrivateDetailShell
        key={initial}
        selector={selector}
        readOnly={!!readOnly}
        canEditPassport={passport}
        instance={instance}
        initial={initial}
        bot={bot}
        close={close}
        actions={readOnly ? undefined : actions}
        refresh={refresh}
      >
        {(tab) =>
          readOnly ? (
            <div className="space-y-4">
              <p>{bot.name} · 只读</p>
              {tab === "persona" && (
                <BotVoiceCard
                  botId={bot.id}
                  spaceId={bot.spaceId}
                  voiceId={bot.voiceId}
                  autoSpeak={bot.autoSpeak}
                  editable={false}
                />
              )}
            </div>
          ) : (
            <>
              {tab === "persona" && (
                <>
                  <LiveSlot name="ModeEditor" objectId={bot.id} spaceId={bot.spaceId} />
                  <Preferences bot={bot} kind={positionKind} />
                  <ProfileVoiceSection bot={bot} editable={!readOnly} refresh={refresh} />
                </>
              )}
              {tab === "positions" && (
                <Positions bot={bot} team={team} positionKind={positionKind} />
              )}
              {tab === "skills" &&
                (profile ? (
                  <>
                    <p>此项目实例已配置 {profile.skills.length} 条技能记录。</p>
                    {profile.skills.map((s) => (
                      <p key={s.id + s.version}>
                        {s.id}
                        <span className="mx-2 text-muted-foreground">{s.version}</span>
                        <span>{s.state}</span>
                      </p>
                    ))}
                    <p>技能变更须按项目岗位授权办理。</p>
                  </>
                ) : (
                  <BotSkills bot={bot} />
                ))}
              {tab === "workflow" &&
                (profile ? (
                  <ProjectWorkflows profile={profile} />
                ) : (
                  <BotWorkflows bot={bot} teamId={instance?.team} />
                ))}
              {project && (tab === "memory" || tab === "apps") && (
                <p>此项配置仅对获授权的管理者可见。</p>
              )}
              {!project && tab === "memory" && <KnowledgeSection botId={bot.id} profile />}
              {!project &&
                tab === "apps" &&
                (team ? <TeamApps bot={bot} /> : <BotApps bot={bot} />)}
              {tab === "card" && (
                <>
                  <InstanceCard bot={bot} refresh={refresh} />
                  {user && (
                    <PassportSlot
                      uid={user}
                      spaceId={bot.spaceId}
                      botId={bot.id}
                      canEdit={passport}
                    />
                  )}
                </>
              )}
              {tab === "computer" &&
                user &&
                (profile ? (
                  <p>
                    {profile.bound ? "已绑定电脑" : "尚未绑定电脑"}
                    。项目实例只展示绑定状态，个人设备由实例所有人管理。
                  </p>
                ) : (
                  <Bindings key={bot.id} uid={user} spaceId={bot.spaceId} botId={bot.id} />
                ))}
            </>
          )
        }
      </PrivateDetailShell>
    </SpaceRpcProvider>
  );
}

function ProfileVoiceSection({
  bot,
  editable,
  refresh,
}: {
  bot: Bot;
  editable: boolean;
  refresh?: () => Promise<void>;
}) {
  const queries = useSpaceQueries();
  const saveVoice = useSave({
    save: (patch: { voiceId?: string | null; autoSpeak?: boolean }, rpc) =>
      rpc.bots.update({ botId: bot.id, ...patch }),
    stale: [queries.bots.list.key(), queries.bots.get.key()],
    onSaved: async () => {
      await refresh?.();
    },
    failed: "对话声音保存失败，请稍后重试。",
  });
  return (
    <BotVoiceCard
      botId={bot.id}
      spaceId={bot.spaceId}
      voiceId={bot.voiceId}
      autoSpeak={bot.autoSpeak}
      editable={editable}
      saving={saveVoice.pending}
      onSave={(patch) => saveVoice.run(patch)}
    />
  );
}
