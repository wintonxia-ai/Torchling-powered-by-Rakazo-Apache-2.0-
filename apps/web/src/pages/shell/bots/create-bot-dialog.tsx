import { Trans, useLingui } from "@lingui/react/macro";
import type { BotAvatarSet } from "@rakazo/contracts";
import { BOT_INSTRUCTIONS_MAX_LENGTH, BOT_NAME_MAX_LENGTH } from "@rakazo/contracts";
import {
  botLookState,
  newBotLook,
  newBotLookInput,
  newBotPreviewIdentity,
  ORGANIC_PREVIEW_IDENTITIES,
} from "@rakazo/core";
import {
  BotAvatar,
  Button,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
  Textarea,
} from "@rakazo/ui-web";
import { useId, useRef, useState } from "react";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";
import type { RpcClient } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import { AvatarStudioPopover, BotLookPicker } from "./avatar-studio-popover";

export interface CreateBotDialogInput {
  name: string;
  instructions?: string;
  color: string;
  /** Reserve the logo preview's persistent seed through creation and retries. */
  id?: string;
  /** The organic family the preview drew; omitted when a studio shape is picked. */
  avatarFamily?: number;
  selectedAvatarSet?: BotAvatarSet;
}

/** Mounted only while open; the parent unmounts it from `onCancel` or after `onCreate`. */
export function CreateBotDialog({
  avatarSet,
  privateBot = false,
  onCancel,
  onCreate,
}: {
  /** The account's set: the server gives it to the new bot, so the preview draws it too. */
  avatarSet: BotAvatarSet;
  privateBot?: boolean;
  onCancel: () => void;
  onCreate: (input: CreateBotDialogInput, client: RpcClient) => Promise<void>;
}) {
  const { t } = useLingui();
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
  const error = save.error ? errorText(save.error, t`Could not create bot`) : null;
  const trimmed = name.trim();

  function create() {
    setTouched(true);
    if (!trimmed || submitting) return;
    save.run({
      name: trimmed,
      ...(privateBot && instructions.trim() ? { instructions: instructions.trim() } : {}),
      ...(botLookState(look.color).photo
        ? { color: look.color, id: look.id }
        : newBotLookInput(currentSet, look)),
      ...(selectedAvatarSet && { selectedAvatarSet }),
    });
  }

  return (
    <TorchlingModal
      title={privateBot ? "新建私人 Bot" : <Trans>New bot</Trans>}
      testId="create-bot-dialog"
      busy={submitting}
      initialFocus={nameRef}
      onClose={onCancel}
      footer={
        <>
          <Button type="button" variant="outline" disabled={submitting} onClick={onCancel}>
            {privateBot ? "取消" : <Trans>Cancel</Trans>}
          </Button>
          <Button type="button" onClick={create} disabled={!trimmed || submitting}>
            {privateBot ? "创建" : <Trans>Create</Trans>}
          </Button>
        </>
      }
    >
      <form
        className="contents"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <div className="flex justify-center py-2">
          {privateBot ? (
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
          ) : (
            <BotAvatar color={look.color} identity={identity} size={96} avatarSet={avatarSet} />
          )}
        </div>
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel htmlFor={id}>{privateBot ? "名称（必填）" : t`Name`}</FieldLabel>
            <Input
              ref={nameRef}
              id={id}
              required
              aria-invalid={touched && !trimmed}
              aria-describedby={touched && !trimmed ? `${id}-error` : undefined}
              placeholder={privateBot ? "请输入名称" : t`Name your Bot`}
              value={name}
              disabled={submitting}
              maxLength={BOT_NAME_MAX_LENGTH}
              onBlur={() => setTouched(true)}
              onChange={(event) => {
                setTouched(true);
                setName(event.target.value);
              }}
            />
            {touched && !trimmed && <FieldError id={`${id}-error`}>请输入 Bot 名称</FieldError>}
          </Field>
          {privateBot && (
            <Field>
              <FieldLabel htmlFor={`${id}-role`}>角色职责简介（选填）</FieldLabel>
              <Textarea
                id={`${id}-role`}
                rows={2}
                placeholder="例如：负责会议纪要整理与行政排期"
                value={instructions}
                maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
                disabled={submitting}
                onChange={(event) => setInstructions(event.target.value)}
              />
            </Field>
          )}
        </FieldGroup>
        {error ? <FieldError data-testid="create-bot-error">{error}</FieldError> : null}
        {!privateBot && (
          <BotLookPicker
            value={look.color}
            identity={identity}
            organicIdentities={ORGANIC_PREVIEW_IDENTITIES}
            avatarSet={avatarSet}
            onChange={(color, picked) => {
              setLook((current) => ({ ...current, color, identity: picked ?? current.identity }));
            }}
          />
        )}
      </form>
    </TorchlingModal>
  );
}
