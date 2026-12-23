import { Button, FieldError, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useMemo, useState } from "react";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";
import {
  getOptions,
  inviteBatch,
  inviteToGroup,
  revokeShare,
  shareBot,
  withdrawInvite,
} from "./api";
import type { Bot, Invitation, Member, Ref, Share } from "./types";

function botKindLabel(kind: string) {
  const map: Record<string, string> = { private: "私人", public: "已批准公共岗", project: "项目" };
  return map[kind] ?? kind;
}

export function InviteDialog({
  groupId,
  groupName,
  existingMembers,
  pending = [],
  canInviteHuman,
  uid,
  spaceId,
  onClose,
  onInvited,
}: {
  groupId: string;
  groupName: string;
  existingMembers: Member[];
  pending?: Invitation[];
  canInviteHuman: boolean;
  uid: string;
  spaceId: string;
  onClose: () => void;
  onInvited: () => void;
}) {
  const [tab, setTab] = useState<"human" | "bot" | "share">(canInviteHuman ? "human" : "bot");
  const [selected, setSelected] = useState<string[]>([]);
  const toggle = (id: string) =>
    setSelected((items) => (items.includes(id) ? items.filter((i) => i !== id) : [...items, id]));
  const [formError, setFormError] = useState<string | null>(null);

  const optionsQuery = useQuery({
    queryKey: ["torchling", "group-options", uid, spaceId, groupId],
    retry: false,
    gcTime: 0,
    queryFn: () => getOptions(groupId),
  });

  const memberIds = useMemo(() => new Set(existingMembers.map((m) => m.id)), [existingMembers]);
  // The server returns Bot candidates for active members. Human invites
  // additionally require the group management permission.
  const options = optionsQuery.isError || optionsQuery.isFetching ? undefined : optionsQuery.data;
  const candidates =
    tab === "bot" ? options?.bots : tab === "human" && canInviteHuman ? options?.humans : undefined;
  const allowed =
    selected.length > 0 &&
    selected.every((id) => !memberIds.has(id) && candidates?.some((c) => c.id === id));

  const stale = [
    ["torchling", "group", uid, spaceId, groupId],
    ["torchling", "groups", uid, spaceId],
    ["torchling", "group-options", uid, spaceId, groupId],
  ] as const;

  const withdraw = useSave<string>({
    save: withdrawInvite,
    stale,
    failed: "撤回邀请失败，请刷新核对状态",
  });
  const inviteSave = useSave<void, unknown>({
    save: async () => {
      if (!allowed || tab === "share") throw Error("请重新选择可邀请的成员。");
      return selected.length === 1
        ? inviteToGroup(groupId, { kind: tab, targetId: selected[0]! })
        : inviteBatch(
            groupId,
            selected.map((targetId) => ({ kind: tab, targetId })),
          );
    },
    stale: [...stale],
    onSaved: () => onInvited(),
    onFailed: (err) => setFormError(err.message),
    failed: "邀请失败。",
  });

  return (
    <TorchlingModal
      title={<>邀请加入 {groupName}</>}
      busy={inviteSave.pending}
      onClose={onClose}
      footer={
        tab !== "share" ? (
          <>
            <Button variant="ghost" onClick={onClose} disabled={inviteSave.pending}>
              取消
            </Button>
            <Button onClick={() => inviteSave.run()} disabled={!allowed || inviteSave.pending}>
              {inviteSave.pending ? "邀请中…" : "确认邀请"}
            </Button>
          </>
        ) : null
      }
    >
      <p className="mb-3 text-caption text-muted-foreground">
        {canInviteHuman && "可邀请本企业的同事。"}私人 Bot 须主人分享后才可邀请。
      </p>

      <div className="mb-3 flex gap-1">
        {(["human", "bot", "share"] as const)
          .filter((t) => t !== "human" || canInviteHuman)
          .map((t) => (
            <Button
              key={t}
              size="sm"
              variant={tab === t ? "secondary" : "ghost"}
              aria-pressed={tab === t}
              onClick={() => {
                setTab(t);
                setSelected([]);
                setFormError(null);
              }}
            >
              {t === "human" ? "邀请同事" : t === "bot" ? "邀请 Bot" : "私人 Bot 分享"}
            </Button>
          ))}
      </div>

      {optionsQuery.isError && <FieldError>无法确认可邀请对象，请重新打开邀请。</FieldError>}
      {tab === "human" &&
        pending
          .filter((i) => i.kind === "human")
          .map((i) => (
            <div className="flex items-center justify-between gap-2 text-body-sm" key={i.inviteId}>
              <span className="truncate">{i.target.name} 等待接受</span>
              {i.inviter.id === uid && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={withdraw.pending}
                  onClick={() => withdraw.run(i.inviteId)}
                >
                  撤回邀请
                </Button>
              )}
            </div>
          ))}
      {tab === "human" && canInviteHuman && (
        <CandidateList
          candidates={options?.humans ?? []}
          memberIds={memberIds}
          selectedId={selected}
          onSelect={toggle}
          label="可邀请的同事"
          emptyText={optionsQuery.isLoading ? "加载中…" : "暂无可邀请的同事"}
        />
      )}

      {tab === "bot" && (
        <CandidateList
          candidates={(options?.bots ?? []).map((b: Bot) => ({
            id: b.id,
            name: b.name,
            sub: botKindLabel(b.botKind),
          }))}
          memberIds={memberIds}
          selectedId={selected}
          onSelect={toggle}
          label="可邀 Bot"
          emptyText={optionsQuery.isLoading ? "加载中…" : "无可邀 Bot"}
        />
      )}

      {tab === "share" && (
        <SharePanel
          groupId={groupId}
          ownPrivateBots={options?.ownPrivateBots ?? []}
          shares={options?.shares ?? []}
          stale={stale}
        />
      )}

      {formError && <FieldError>{formError}</FieldError>}
    </TorchlingModal>
  );
}

export function CandidateList({
  candidates,
  memberIds,
  selectedId,
  onSelect,
  label,
  emptyText,
}: {
  candidates: (Ref & { sub?: string })[];
  memberIds: Set<string>;
  selectedId: string[];
  onSelect: (id: string) => void;
  label: string;
  emptyText: string;
}) {
  const available = candidates.filter((c) => !memberIds.has(c.id));
  return (
    <div>
      <SectionHeading variant="label">{label}</SectionHeading>
      <div className="max-h-48 overflow-y-auto rounded-lg border">
        {available.length === 0 && (
          <p className="p-3 text-body-sm text-muted-foreground">{emptyText}</p>
        )}
        {available.map((c) => (
          <button
            type="button"
            key={c.id}
            className={`flex w-full items-center gap-2 px-3 py-2 text-body-sm hover:bg-muted${selectedId.includes(c.id) ? " bg-accent" : ""}`}
            aria-pressed={selectedId.includes(c.id)}
            onClick={() => onSelect(c.id)}
          >
            <span className="truncate">{c.name}</span>
            {selectedId.includes(c.id) && (
              <Check aria-hidden="true" className="ml-auto size-4 shrink-0" />
            )}
            {c.sub && <span className="ml-auto text-caption text-muted-foreground">{c.sub}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

function SharePanel({
  groupId,
  ownPrivateBots,
  shares,
  stale,
}: {
  groupId: string;
  ownPrivateBots: Ref[];
  shares: Share[];
  stale: readonly (readonly string[])[];
}) {
  return (
    <div className="space-y-3">
      <div>
        <SectionHeading variant="label">可分享的私人 Bot</SectionHeading>
        <div className="max-h-32 overflow-y-auto rounded-lg border">
          {ownPrivateBots.length === 0 && (
            <p className="p-3 text-body-sm text-muted-foreground">无可分享的私人 Bot</p>
          )}
          {ownPrivateBots.map((bot) => (
            <ShareRow key={bot.id} groupId={groupId} bot={bot} stale={stale} />
          ))}
        </div>
      </div>
      <div>
        <SectionHeading variant="label">已分享</SectionHeading>
        <div className="max-h-32 overflow-y-auto rounded-lg border">
          {shares.length === 0 && (
            <p className="p-3 text-body-sm text-muted-foreground">暂无分享</p>
          )}
          {shares.map((s) => (
            <RevokeShareRow key={s.shareId} groupId={groupId} share={s} stale={stale} />
          ))}
        </div>
      </div>
    </div>
  );
}

function ShareRow({
  groupId,
  bot,
  stale,
}: {
  groupId: string;
  bot: Ref;
  stale: readonly (readonly string[])[];
}) {
  const shareSave = useSave<void, unknown>({
    save: () => shareBot(groupId, { botId: bot.id }),
    stale: [...stale],
    failed: "分享失败。",
  });
  return (
    <div className="flex items-center gap-2 px-3 py-2 text-body-sm">
      <span>{bot.name}</span>
      <Button
        size="sm"
        variant="outline"
        className="ml-auto"
        disabled={shareSave.pending}
        onClick={() => shareSave.run()}
      >
        {shareSave.pending ? "分享中…" : "分享给本群"}
      </Button>
    </div>
  );
}

function RevokeShareRow({
  groupId,
  share,
  stale,
}: {
  groupId: string;
  share: Share;
  stale: readonly (readonly string[])[];
}) {
  const revokeSave = useSave<void, unknown>({
    save: () => revokeShare(groupId, share.shareId),
    stale: [...stale],
    failed: "收回分享失败。",
  });
  return (
    <div className="flex items-center gap-2 px-3 py-2 text-body-sm">
      <span>{share.botId}</span>
      <Button
        size="sm"
        variant="ghost"
        className="ml-auto"
        disabled={revokeSave.pending}
        onClick={() => revokeSave.run()}
      >
        {revokeSave.pending ? "收回中…" : "收回分享"}
      </Button>
    </div>
  );
}
