import type { Bot, BotAvatarSet } from "@rakazo/contracts";
import { BOT_INSTRUCTIONS_MAX_LENGTH, BOT_NAME_MAX_LENGTH } from "@rakazo/contracts";
import {
  BotAvatar,
  Button,
  Card,
  Disclosure,
  Field,
  FieldLabel,
  Input,
  SectionHeading,
  Textarea,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  BriefcaseBusiness,
  Check,
  KeyRound,
  Mail,
  Monitor,
  NotebookPen,
  Pencil,
  Waypoints,
  Workflow,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import { Notice } from "../../components/Notice";
import { TorchlingModal } from "../../components/TorchlingModal";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { AvatarStudioPopover } from "../shell/bots/avatar-studio-popover";
import type { Instance } from "../torchling/org/studio";
import { roleName } from "../torchling/org/studio";

export const tabs = [
  { id: "persona", title: "基础人设", icon: NotebookPen },
  { id: "positions", title: "岗位与规范", icon: BriefcaseBusiness },
  { id: "skills", title: "技能与能力", icon: Waypoints },
  { id: "workflow", title: "工作流", icon: Workflow },
  { id: "apps", title: "应用权限", icon: KeyRound },
  { id: "memory", title: "Bot 记忆", icon: BookOpen },
  { id: "card", title: "对外邮箱与简介", icon: Mail },
  { id: "computer", title: "电脑绑定", icon: Monitor },
] as const;
export type DetailTab = (typeof tabs)[number]["id"];
export type DetailFrame = {
  instance?: Instance;
  close?: () => void;
  actions?: ReactNode;
  initial?: DetailTab;
};
type Identity = { name: string; pending: boolean; rename?: (name: string) => void };
function InlineName({ name, pending, rename }: Identity) {
  const [draft, set] = useState<string>();
  if (draft !== undefined && rename) {
    function save() {
      const value = draft?.trim();
      if (!value || pending) return;
      if (value !== name) rename?.(value);
      set(undefined);
    }
    return (
      <span className="flex min-w-0 items-center gap-1">
        <Input
          size="sm"
          className="min-w-0 flex-1"
          aria-label="Bot 名称"
          value={draft}
          disabled={pending}
          ref={(node) => {
            if (node && node.ownerDocument.activeElement !== node) node.focus();
          }}
          maxLength={BOT_NAME_MAX_LENGTH}
          onChange={(e) => set(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              save();
            }
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              set(undefined);
            }
          }}
        />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="保存名称"
          disabled={pending || !draft.trim()}
          onClick={save}
        >
          <Check />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="取消改名" onClick={() => set(undefined)}>
          <X />
        </Button>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="truncate" title={name}>
        {name}
      </span>
      {rename && (
        <Button
          size="icon-sm"
          aria-label="修改 Bot 名称"
          variant="ghost"
          disabled={pending}
          onClick={() => set(name)}
        >
          <Pencil />
        </Button>
      )}
    </span>
  );
}
type StripProps = {
  instance?: Instance;
  readOnly?: boolean;
  bound?: boolean;
  position?: string;
  group?: string;
  canEditPassport?: boolean;
};
export function BotStatusStrip({
  instance,
  readOnly,
  bound,
  position,
  group,
  canEditPassport,
}: StripProps) {
  const kind = instance?.kind;
  const computer = bound ?? instance?.projectProfile?.bound;
  const rows = [
    [
      "空间",
      kind
        ? { private: "私人", team: "AI 组织", public: "公共服务", project: "项目" }[kind]
        : (group ?? "当前空间"),
    ],
    [
      "岗位",
      instance ? (roleName(instance).split(" · ").at(-1) ?? "未公开") : (position ?? "未提供"),
    ],
    [
      "任职",
      instance?.pending
        ? "待确认"
        : instance?.main
          ? "主身份"
          : instance?.linked
            ? "关联成员"
            : instance?.roles.length
              ? "已任职"
              : kind === "private" && instance?.edit
                ? "无专岗"
                : "未公开",
    ],
    ["档案", readOnly ? "只读" : "可编辑"],
    ["邮箱", canEditPassport && !readOnly ? "可编辑" : "只读"],
    ["电脑", computer === undefined ? "未提供" : computer ? "已绑定" : "未绑定"],
  ] as const;
  return (
    <dl
      aria-label="Bot 状态"
      className="grid shrink-0 grid-cols-[1fr_1.4fr_1fr_1fr_1fr_1fr] divide-x sm:grid-cols-6 border-y bg-muted/30 py-2 text-center"
    >
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0 px-1 sm:px-3" title={`${label} · ${value}`}>
          <dt className="text-caption text-muted-foreground">{label}</dt>
          <dd className="truncate text-caption font-medium sm:text-body-sm">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
type ShellProps = DetailFrame &
  StripProps &
  Identity & {
    portrait: ReactNode;
    selector?: ReactNode;
    children: (tab: DetailTab) => ReactNode;
    onTabChange?: () => void;
  };
export function BotDetailShell({
  instance,
  close,
  actions,
  selector,
  initial = "persona",
  readOnly,
  portrait,
  name,
  rename,
  pending,
  children,
  onTabChange,
  bound,
  group,
  position,
  canEditPassport,
}: ShellProps) {
  const [active, select] = useState<DetailTab>(initial);
  const title = (
    <InlineName key={name} name={name} rename={readOnly ? undefined : rename} pending={pending} />
  );
  const content = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="role-workbench-panel">
      <BotStatusStrip
        instance={instance}
        readOnly={readOnly}
        bound={bound}
        position={position}
        canEditPassport={canEditPassport}
        group={group}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
        <nav
          aria-label="岗位工作台导航"
          className="grid shrink-0 grid-cols-2 gap-1 border-b p-2 md:flex md:w-[200px] md:flex-col md:gap-4 md:overflow-y-auto md:border-e md:border-b-0 md:p-3"
        >
          {["工作配置", "连接与权限"].map((label, index) => (
            <div key={label} className="grid min-w-0 gap-1">
              <span className="hidden px-3 text-caption text-muted-foreground md:block">
                {label}
              </span>
              {tabs.slice(index * 4, index * 4 + 4).map(({ id, title, icon: Icon }) => (
                <Button
                  key={id}
                  variant={active === id ? "secondary" : "ghost"}
                  size="sm"
                  aria-pressed={active === id}
                  onClick={() => {
                    select(id);
                    onTabChange?.();
                  }}
                  className="min-w-0 justify-start rounded-lg aria-pressed:bg-accent aria-pressed:text-action-fill"
                >
                  <Icon />
                  <span className="truncate">{title}</span>
                </Button>
              ))}
            </div>
          ))}
        </nav>
        <section
          key={active}
          className="rk-scroll min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-muted/20 p-3 [overflow-wrap:anywhere] md:p-5"
        >
          <div className="mb-3 flex items-center gap-2">
            <SectionHeading as="h2" variant="heading">
              {tabs.find((t) => t.id === active)?.title}
            </SectionHeading>
          </div>
          <Card className="min-w-0 gap-4 p-4 sm:p-5 [&_textarea]:bg-background">
            {children(active)}
          </Card>
        </section>
      </div>
    </div>
  );
  if (close)
    return (
      <TorchlingModal
        size="lg"
        layout="settings"
        closeLabel="关闭 Bot 配置"
        onClose={close}
        title={title}
        icon={portrait}
        actions={actions}
      >
        {content}
      </TorchlingModal>
    );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex min-w-0 items-center gap-2 p-3">
        {portrait}
        <div className="min-w-0 flex-1 font-semibold">{title}</div>
        {selector}
        {actions}
      </header>
      {content}
    </div>
  );
}

export function PrivateDetailShell({
  bot,
  refresh,
  ...props
}: Omit<ShellProps, "name" | "rename" | "pending" | "portrait"> & {
  bot: Bot;
  refresh?: () => Promise<void>;
}) {
  const queries = useSpaceQueries();
  const save = useSave({
    save: (value: { name: string } | { color: string; avatarSet?: BotAvatarSet }, rpc) =>
      rpc.bots.update({ botId: bot.id, ...value }),
    stale: [queries.bots.list.key(), queries.bots.get.key()],
    onSaved: async () => {
      await refresh?.();
    },
    failed: "未能更新 Bot 身份",
  });
  return (
    <BotDetailShell
      {...props}
      name={bot.name}
      pending={save.pending}
      rename={(name) => save.run({ name })}
      portrait={
        <AvatarStudioPopover
          value={bot.color}
          size={42}
          identity={bot.id}
          avatarSet={bot.avatarSet}
          disabled={props.readOnly || save.pending}
          onChange={(color, avatarSet) => save.run({ color, avatarSet })}
        />
      }
    />
  );
}

export function Portrait({ item }: { item: Instance }) {
  return <BotAvatar size={42} identity={item.id} color={item.color} avatarSet={item.avatarSet} />;
}

export function Preferences({ bot, kind }: { bot: Bot; kind?: Instance["kind"] }) {
  const queries = useSpaceQueries();
  const options = queries.bots.get.queryOptions({ input: { botId: bot.id } });
  const detail = useQuery(options);
  const id = useId();
  const current =
    detail.data?.id === bot.id && Date.parse(detail.data.updatedAt) >= Date.parse(bot.updatedAt)
      ? detail.data
      : bot;
  const [draft, set] = useState<{ text: string; baseline: string }>();
  const text = draft?.text ?? current.instructions;
  const changed = !!draft && text !== draft.baseline;
  const previous = detail.data?.instructionHistory;
  const save = useSave({
    save: (input: { versionId: string } | { instructions: string; baseline: string }, rpc) =>
      "versionId" in input
        ? rpc.bots.restoreInstructions({
            botId: bot.id,
            versionId: input.versionId,
            expectedInstructions: current.instructions,
          })
        : rpc.bots.update({
            botId: bot.id,
            instructions: input.instructions,
            expectedInstructions: input.baseline,
          }),
    stale: [queries.bots.list.key(), options.queryKey],
    failed: "保存失败，请核对最新版本后重试。",
    onSaved: () => set(undefined),
  });
  return (
    <>
      <Field>
        <FieldLabel htmlFor={id}>补充指令与沟通偏好（选填）</FieldLabel>
        <p className="text-body-sm text-muted-foreground">
          岗位职责在「岗位与规范」中管理。这里可以留空。
        </p>
        <Textarea
          id={id}
          rows={4}
          value={text}
          disabled={save.pending}
          maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
          placeholder={
            kind === "team"
              ? "交接时列出负责人和下一步。"
              : kind === "project"
                ? "周报先列风险，再写进度和交付日期。"
                : "叫我小林。整理会议纪要时，把待办放在开头。"
          }
          onChange={(e) =>
            set({ text: e.currentTarget.value, baseline: draft?.baseline ?? current.instructions })
          }
        />
      </Field>
      {draft && draft.baseline !== current.instructions && (
        <Notice tone="warning">
          已有新版本。请先核对最新内容。
          <Button size="sm" variant="outline" onClick={() => set(undefined)}>
            载入最新版
          </Button>
        </Notice>
      )}
      {changed && (
        <Disclosure summary="核对修改">
          <p className="whitespace-pre-wrap">原文　{draft.baseline || "空白"}</p>
          <p className="whitespace-pre-wrap">修改后　{text || "空白"}</p>
        </Disclosure>
      )}
      {(() => {
        const blocked = !changed || save.pending || draft?.baseline !== current.instructions;
        const hint = save.pending
          ? "正在保存偏好，请稍候"
          : draft && draft.baseline !== current.instructions
            ? "已有新版本，请先核对最新内容"
            : "请先修改偏好设置后再保存";
        return (
          <span
            className="inline-flex flex-col items-start gap-1"
            title={blocked ? hint : undefined}
          >
            <Button
              className="self-start"
              disabled={blocked}
              title={blocked ? hint : "保存偏好"}
              aria-describedby={blocked ? `${id}-save-hint` : undefined}
              onClick={() => draft && save.run({ instructions: text, baseline: draft.baseline })}
            >
              保存偏好
            </Button>
            {blocked && (
              <span id={`${id}-save-hint`} className="text-label text-muted-foreground">
                {hint}
              </span>
            )}
          </span>
        );
      })()}
      {save.error && (
        <Notice tone="error">
          修改尚未保存。
          <Button variant="ghost" onClick={() => void detail.refetch()}>
            重新读取
          </Button>
        </Notice>
      )}
      {previous?.length ? (
        <Disclosure summary="版本记录">
          {previous.map((v) => (
            <div key={v.id}>
              <p>{new Date(v.createdAt).toLocaleString("zh-CN")}</p>
              <p className="whitespace-pre-wrap">{v.instructions}</p>
              <Button
                size="sm"
                variant="outline"
                disabled={save.pending || changed}
                onClick={() => save.run({ versionId: v.id })}
              >
                恢复此版本
              </Button>
            </div>
          ))}
        </Disclosure>
      ) : null}
    </>
  );
}
