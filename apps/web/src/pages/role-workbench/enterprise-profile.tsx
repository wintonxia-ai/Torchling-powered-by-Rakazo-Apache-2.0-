import type { BotAvatarSet } from "@rakazo/contracts";
import { BotAvatar, Button, Field, FieldLabel, Textarea } from "@rakazo/ui-web";
import { useId, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Notice } from "../../components/Notice";
import { TorchlingModal } from "../../components/TorchlingModal";
import { BotVoiceCard } from "../../components/voice/BotVoiceCard";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { useWorkspace } from "../../shell-v3/workspace-context";
import { CompanyWorkspacesPage } from "../auth/CompanyWorkspacesPage";
import { AvatarStudioPopover } from "../shell/bots/avatar-studio-popover";
import { PublicLedger } from "../torchling/ledger/PublicLedger";
import { CurrentNorm } from "../torchling/org/CurrentNorm";
import { PassportSlot } from "../torchling/torchlink/slots";
import type { DetailFrame } from "./BotDetailShell";
import { BotDetailShell } from "./BotDetailShell";
import { BotSkillControlPanel, ManagementError, useManagement } from "./BotSkillControlPanel";
import { CardFields } from "./instance-card";

interface PublicProfile {
  name: string;
  description: string;
  instructions: string;
  baseline: string;
  brief: string;
  history: { id: string; createdAt: string; instructions: string }[];
  notes?: Record<string, { content: string; revision: number }>;
  routines: number;
  apps: number;
  memory: number;
  bound: boolean;
  color?: string;
  avatarSet?: BotAvatarSet;
  avatarSetPinned?: boolean;
  voiceId?: string | null;
}
type ProfileProps = DetailFrame & { botId: string; canEditPassport?: boolean };
export function EnterpriseProfile({ botId, ...frame }: ProfileProps) {
  const { data } = useWorkspace();
  const [params] = useSearchParams();
  const bot = data.publicBots.find((b) => b.id === botId);
  const catalog = data.spaces.find((s) => s.kind === "shared" && s.manager);
  const permitted = data.posts?.some(
    (p) => p.id === botId && (data.admin || p.applicant === data.uid),
  );
  if (!bot || !data.admin || !catalog || frame.instance?.edit === false)
    return (
      <PublicMessage {...frame}>{bot?.summary || "当前账号无权管理此企业 Bot。"}</PublicMessage>
    );
  return (
    <PublicEditor
      key={botId}
      botId={botId}
      space={catalog.id}
      {...frame}
      initial={permitted && params.get("managePost") === "1" ? "positions" : frame.initial}
      manage={!!permitted && params.get("managePost") === "1"}
    />
  );
}
function PublicMessage({ close, children }: DetailFrame & { children: React.ReactNode }) {
  return close ? (
    <TorchlingModal title="企业 Bot" closeLabel="关闭 Bot 配置" onClose={close}>
      {children}
    </TorchlingModal>
  ) : (
    children
  );
}
function PublicEditor({
  botId,
  space,
  manage,
  canEditPassport = false,
  ...frame
}: ProfileProps & { space: string; manage: boolean }) {
  const { data, refreshDirectory } = useWorkspace();
  const home = data.spaces.find((s) => s.kind === "private")?.id;
  const { query, mutation } = useManagement<PublicProfile>(
    "positions/enterprise",
    space,
    botId,
    () => void refreshDirectory(),
  );

  const item = query.data;
  if (query.isError) {
    const status = query.error instanceof ManagementError ? query.error.status : undefined;
    if (status === 403)
      return (
        <PublicMessage {...frame}>
          <Notice tone="error">当前账号无权管理此企业 Bot。</Notice>
        </PublicMessage>
      );
    return (
      <PublicMessage {...frame}>
        <Notice tone="error">
          {status === 409 ? "企业档案发生并发冲突，请重新读取。" : "企业档案读取失败，请稍后重试。"}
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            重新读取
          </Button>
        </Notice>
      </PublicMessage>
    );
  }
  if (!item) return <PublicMessage {...frame}>正在读取企业档案…</PublicMessage>;
  const pending = query.isFetching || mutation.isPending;
  const editable = frame.instance?.edit !== false;
  const color = item.color ?? frame.instance?.color ?? "";
  const avatarSet = item.avatarSet ?? frame.instance?.avatarSet;
  function submit(patch: object) {
    if (!pending && item) mutation.mutate({ botId, baseline: item.baseline, ...patch });
  }
  return (
    <BotDetailShell
      {...frame}
      name={item.name}
      group="公共服务"
      position="公共服务岗"
      canEditPassport={data.admin && canEditPassport}
      bound={item.bound}
      pending={pending}
      readOnly={!editable}
      onTabChange={() => {
        if (!mutation.isPending) mutation.reset();
      }}
      portrait={
        editable ? (
          <AvatarStudioPopover
            value={color}
            size={42}
            identity={botId}
            avatarSet={avatarSet}
            disabled={pending}
            onChange={(next, nextSet) =>
              submit({
                action: "card",
                name: item.name,
                description: item.description,
                color: next,
                ...(nextSet ? { avatarSet: nextSet } : {}),
              })
            }
          />
        ) : (
          <BotAvatar identity={botId} color={color} avatarSet={avatarSet} size={42} />
        )
      }
      rename={
        editable
          ? (name) => submit({ action: "card", name, description: item.description })
          : undefined
      }
    >
      {(tab) => (
        <div className="flex min-w-0 flex-col gap-4" key={item.baseline}>
          {tab === "persona" && (
            <>
              <Persona item={item} submit={submit} pending={pending} />
              <SpaceRpcProvider spaceId={space}>
                <BotVoiceCard
                  botId={botId}
                  spaceId={space}
                  voiceId={item.voiceId ?? frame.instance?.voiceId ?? null}
                  showAutoSpeak={false}
                  editable={editable}
                  saving={pending}
                  onSave={(patch) => {
                    if (patch.voiceId !== undefined) {
                      submit({
                        action: "card",
                        name: item.name,
                        description: item.description,
                        voiceId: patch.voiceId,
                      });
                    }
                  }}
                />
              </SpaceRpcProvider>
            </>
          )}
          {tab === "positions" && (
            <>
              <p>{item.brief || "公共代表岗"}</p>
              {manage && <CompanyWorkspacesPage embedded managedPost={botId} key={botId} />}
              <CurrentNorm inline />
            </>
          )}
          {tab === "skills" && <BotSkillControlPanel space={space} botId={botId} />}
          {tab === "card" && (
            <CardFields
              name={item.name}
              description={item.description}
              pending={pending}
              submit={(value) => submit({ action: "card", name: item.name, ...value })}
            />
          )}
          {tab === "card" && (
            <PassportSlot
              uid={data.uid}
              botId={botId}
              spaceId={space}
              canEdit={data.admin && canEditPassport}
            />
          )}
          {tab === "workflow" && (
            <p>{item.routines ? `已启用 ${item.routines} 个定时工作流` : "未绑定多岗协作流程"}</p>
          )}
          {tab === "apps" && <p>单独授权的应用共 {item.apps} 个。账号凭据由连接所有人管理。</p>}
          {tab === "memory" && <p>当前实例有 {item.memory} 份记忆文档。成员的私人记忆不共享。</p>}
          {tab === "computer" && (
            <p>
              {item.bound ? "已绑定本机 Orca" : "尚未绑定电脑"}。仅实例所有人可为自己的 Bot
              配对设备。
            </p>
          )}
          {tab === "memory" && <ServiceNote item={item} pending={pending} submit={submit} />}
          {tab === "apps" && home && frame.instance && (
            <PublicLedger ctx={{ uid: data.uid, home, bot: botId }} profile />
          )}
          {mutation.isError && <Notice tone="error">{mutation.error.message}</Notice>}
          {mutation.isSuccess && <Notice tone="success">已保存</Notice>}
        </div>
      )}
    </BotDetailShell>
  );
}
function Persona({
  item,
  pending,
  submit,
}: {
  item: PublicProfile;
  pending: boolean;
  submit: (patch: object) => void;
}) {
  const [text, setText] = useState(item.instructions);
  const id = useId();
  return (
    <>
      <Field>
        <FieldLabel htmlFor={id}>补充指令与沟通偏好（选填）</FieldLabel>
        <p className="text-body-sm text-muted-foreground">
          岗位职责在「岗位与规范」中管理。这里可以留空。
        </p>
        <Textarea
          id={id}
          className="min-h-48"
          placeholder="答复咨询时先列办理条件，再说明所需材料。"
          maxLength={20000}
          value={text}
          disabled={pending}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <Button
        className="self-start"
        disabled={pending || text === item.instructions}
        onClick={() => submit({ action: "persona", instructions: text })}
      >
        保存人设
      </Button>
      {item.history.map((entry) => (
        <details key={entry.id}>
          <summary className="cursor-pointer">
            历史版本　{new Date(entry.createdAt).toLocaleString("zh-CN")}
          </summary>
          <p className="my-2 whitespace-pre-wrap break-words">{entry.instructions || "空白指令"}</p>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => submit({ action: "restore", version: entry.id })}
          >
            恢复此版本
          </Button>
        </details>
      ))}
    </>
  );
}

function ServiceNote({
  item,
  pending,
  submit,
}: {
  item: PublicProfile;
  pending: boolean;
  submit: (value: object) => void;
}) {
  const id = useId();
  const note = item.notes?.["service/memory.md"];
  const [content, set] = useState(note?.content ?? "");
  return (
    <Field>
      <FieldLabel htmlFor={id}>公共协作记忆</FieldLabel>
      <Textarea
        id={id}
        rows={7}
        maxLength={6000}
        value={content}
        onChange={(e) => set(e.currentTarget.value)}
      />
      <p className="text-body-sm text-muted-foreground">
        保存到此服务 Bot 的专属文档。 仅记录获准公开的交接内容。
      </p>
      <Button
        disabled={pending || !content.trim() || content === note?.content}
        onClick={() =>
          submit({
            action: "serviceNote",
            section: "memory",
            content,
            revision: note?.revision ?? 0,
          })
        }
      >
        保存服务文档
      </Button>
    </Field>
  );
}
