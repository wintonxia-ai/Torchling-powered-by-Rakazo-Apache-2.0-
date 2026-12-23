import type { BotAvatarSet } from "@rakazo/contracts";
import {
  BOT_INSTRUCTIONS_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  DEFAULT_NEW_BOT_AVATAR_SET,
} from "@rakazo/contracts";
import {
  botLookState,
  newBotLook,
  newBotLookInput,
  newBotPreviewIdentity,
  ORGANIC_PREVIEW_IDENTITIES,
} from "@rakazo/core";
import { Button, Field, FieldError, FieldGroup, FieldLabel, Input, Textarea } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { TorchlingModal } from "../../components/TorchlingModal";
import { spaceQueries, useSave } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { errorText } from "../../lib/query/user-error";
import { AvatarStudioPopover } from "../../pages/shell/bots/avatar-studio-popover";
import type { CreateBotDialogInput } from "../../pages/shell/bots/create-bot-dialog";
import { useWorkspace } from "../workspace-context";
import type { Roster } from "./target";

export function usePrivateBotCreation(avatarSet?: BotAvatarSet, onOpened?: () => void) {
  const { data } = useWorkspace();
  const home = data.spaces.find((s) => s.kind === "private")?.id;
  const scope = JSON.stringify([data.uid, home]);
  const [draft, setState] = useState<{ scope: string; id?: string }>();
  const state = draft?.scope === scope ? draft : undefined;
  const close = () => setState(undefined);
  const created = (id: string) => setState({ scope, id });
  return {
    home,
    open: home ? () => setState({ scope }) : undefined,
    created,
    dialog:
      home && state ? (
        state.id ? (
          <OpenPrivateBot
            home={home}
            botId={state.id}
            cancel={close}
            done={() => {
              close();
              onOpened?.();
            }}
          />
        ) : (
          <SpaceRpcProvider key={scope} spaceId={home}>
            <CreatePrivateBot
              avatarSet={avatarSet ?? DEFAULT_NEW_BOT_AVATAR_SET}
              onCancel={close}
              onCreate={async (input, client) => {
                const bot = await client.bots.create({ ...input, notifyOnFinish: true });
                setState((current) => (current === state ? { scope, id: bot.id } : current));
              }}
            />
          </SpaceRpcProvider>
        )
      ) : null,
  };
}

// A successful create is final. Retry only the directory reads, never the write.
function OpenPrivateBot({
  home,
  botId,
  cancel,
  done,
}: {
  home: string;
  botId: string;
  cancel: () => void;
  done: () => void;
}) {
  const { data, directory } = useWorkspace();
  const { uid } = data;
  const client = useQueryClient();
  const navigate = useNavigate();
  const sync = useQuery({
    queryKey: ["torchling", "open-private-bot", uid, home, botId],
    // This write receipt must always be checked against the live directory.
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const key = ["torchling", "workbench", uid];
      void client.invalidateQueries({ queryKey: ["org-studio", uid, home, "roster"] });
      void client.invalidateQueries({ queryKey: spaceQueries(uid, home).bots.list.key() });
      const [fresh] = await Promise.all([
        directory.refetch(),
        client.invalidateQueries({ queryKey: key, exact: true }, { throwOnError: true }),
      ]);
      const roster = client.getQueryData<Roster>(key);
      if (
        fresh.isError ||
        !fresh.data?.bots.some((b) => b.id === botId) ||
        (roster && !roster.personal.some((c) => c.botId === botId && c.spaceId === home))
      )
        throw Error("私人 Bot 目录尚未更新");
      return true;
    },
  });
  // Wait for the workspace provider to publish the new directory to the route guard.
  useEffect(() => {
    if (!sync.isSuccess || !data.bots.some((b) => b.id === botId)) return;
    done();
    navigate(`/app/${encodeURIComponent(botId)}?${new URLSearchParams({ spaceId: home })}`);
  }, [sync.isSuccess, data.bots, botId, done, home, navigate]);
  return (
    <TorchlingModal
      size="sm"
      title="私人 Bot 已创建"
      onClose={cancel}
      footer={sync.isError && <Button onClick={() => void sync.refetch()}>重新打开</Button>}
    >
      <p role="status">{sync.isError ? "目录暂未更新，请重试。" : "正在打开会话…"}</p>
    </TorchlingModal>
  );
}
function CreatePrivateBot({
  avatarSet,
  onCancel,
  onCreate,
}: {
  avatarSet: BotAvatarSet;
  onCancel: () => void;
  onCreate: (input: CreateBotDialogInput, client: RpcClient) => Promise<void>;
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const id = useId();
  const [touched, setTouched] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [look, setLook] = useState(newBotLook);
  const [selectedAvatarSet, selectSet] = useState<BotAvatarSet>();
  const currentSet = selectedAvatarSet ?? avatarSet;
  const identity = newBotPreviewIdentity(currentSet, look);
  // Creating the bot closes this dialog, so a success keeps it held.
  const save = useSave({ save: onCreate, closesScreen: true });
  const submitting = save.pending;
  const error = save.error ? errorText(save.error, "创建失败") : null;
  const trimmed = name.trim();

  function create() {
    setTouched(true);
    if (!trimmed || submitting) return;
    save.run({
      name: trimmed,
      ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
      ...(botLookState(look.color).photo
        ? { color: look.color, id: look.id }
        : newBotLookInput(currentSet, look)),
      ...(selectedAvatarSet && { selectedAvatarSet }),
    });
  }

  return (
    <TorchlingModal
      title="新建私人 Bot"
      testId="create-bot-dialog"
      busy={submitting}
      initialFocus={nameRef}
      onClose={onCancel}
      footer={
        <>
          <Button variant="outline" disabled={submitting} onClick={onCancel}>
            取消
          </Button>
          <Button disabled={submitting || !trimmed} onClick={create}>
            创建
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <div className="flex justify-center">
          {" "}
          <AvatarStudioPopover
            value={look.color}
            size={96}
            disabled={submitting}
            identity={identity}
            organicIdentities={ORGANIC_PREVIEW_IDENTITIES}
            avatarSet={currentSet}
            onChange={(color, set, picked) => {
              selectSet(set ?? currentSet);
              setLook((current) => ({ ...current, color, identity: picked ?? current.identity }));
            }}
          />
        </div>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={id}>名称（必填）</FieldLabel>
            <Input
              id={id}
              ref={nameRef}
              required
              placeholder="请输入名称"
              value={name}
              maxLength={BOT_NAME_MAX_LENGTH}
              disabled={submitting}
              onBlur={() => setTouched(true)}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            {touched && !trimmed && <FieldError>请输入 Bot 名称</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-preferences`}>补充指令与沟通偏好（选填）</FieldLabel>
            <p className="text-body-sm text-muted-foreground">
              岗位职责在「岗位与规范」中管理。这里可以留空。
            </p>
            <Textarea
              id={`${id}-preferences`}
              rows={3}
              placeholder="整理会议纪要时，先列待办和负责人，再写讨论要点。"
              value={instructions}
              maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
              disabled={submitting}
              onChange={(e) => setInstructions(e.currentTarget.value)}
            />
          </Field>
          {error && <FieldError data-testid="create-bot-error">{error}</FieldError>}
        </FieldGroup>
      </form>
    </TorchlingModal>
  );
}
