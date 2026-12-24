import { Button, Card, toast } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, UserMinus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { spaceQueries, useSave } from "../../../lib/query/query";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { archivePrivateBot } from "../../../shell-v3/navigation-cache";
import type { Instance, RetiredService, Roster, Team } from "./studio";
import { groupPath, orgRequest, studio, useRoster, useStudio } from "./studio";

type Target = { id: string; name: string; space: string };
type Action =
  | { kind: "private"; bot: Target }
  | { kind: "native" | "external_link"; bot: Target; team: Team }
  | { kind: "retire"; bot: Target; subject: string }
  | { kind: "service"; bot: RetiredService };

const copy = {
  external_link: [
    "移出组织",
    "仅解除该 Bot 与当前 AI 组织的成员关系，保留该 Bot 本体、配置与所有历史记录。",
  ],
  native: ["移出并删除（归档）", "停用归档并移出组织，保留历史审计记录。"],
  private: ["删除（归档）", "归档后将暂停例行任务，保留配置和聊天记录。可在「已归档 Bot」中恢复。"],
  retire: ["退出编制 / 卸任", "提交卸任申请，审批通过前仍在岗。卸任后可在公共服务分组中归档。"],
  service: ["删除（归档）", "该 Bot 已卸任。归档将保留全部聊天、任命和审批记录。"],
} as const;

type Appointments = { subjects: { id: string; version: number; positionId: string | null }[] };
function ActionTrigger({ action, done }: { action: Action; done?: () => void }) {
  // Keep the exact identity and revision the user inspected even if a roster refresh arrives.
  const [intent, setIntent] = useState<{ action: Action; nonce: string }>();
  const unlink = action.kind === "external_link";
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="justify-start text-muted-foreground"
        onClick={() => setIntent({ action, nonce: crypto.randomUUID() })}
      >
        {unlink || action.kind === "retire" ? <UserMinus /> : <Archive />}
        {copy[action.kind][0]}
      </Button>
      {intent && (
        <SpaceRpcProvider spaceId={intent.action.bot.space}>
          <Decision {...intent} close={() => setIntent(undefined)} done={done} />
        </SpaceRpcProvider>
      )}
    </>
  );
}

function Decision({
  action,
  nonce,
  close,
  done,
}: {
  action: Action;
  nonce: string;
  close: () => void;
  done?: () => void;
}) {
  const { uid, home } = useStudio();
  const client = useQueryClient();
  const { bot, kind } = action;
  const [label, description] = copy[kind];
  const [until] = useState(() => Math.floor(Date.now() / 1000) + 7 * 86400);
  const retire = kind === "retire";
  const directory = useQuery({
    enabled: retire,
    queryKey: ["org-studio", uid, bot.space, bot.id, "appointments", nonce],
    queryFn: ({ signal }) =>
      orgRequest<Appointments>("governance/appointments", bot.space, undefined, signal),
    retry: false,
    gcTime: 0,
  });
  const subject = retire ? directory.data?.subjects.find((s) => s.id === action.subject) : null;
  const save = useSave({
    save: async (_, rpc) => {
      switch (action.kind) {
        case "private":
          return archivePrivateBot(client, uid, bot.space, bot.id, () =>
            rpc.bots.archive({ botId: bot.id }),
          );
        case "native":
        case "external_link": {
          const { id, space, revision, memberRevision } = action.team;
          return orgRequest("ai-organizations", space, {
            action: "removeMember",
            id,
            revision,
            memberRevision,
            bot: bot.id,
            membershipKind: action.kind,
            nonce,
            confirm: true,
          });
        }
        case "retire":
          if (!subject?.positionId) throw Error("请核对在任岗位。");
          return orgRequest("governance/appointments", bot.space, {
            action: "request",
            id: nonce,
            operation: "retire",
            target: subject.id,
            position: null,
            baseVersion: subject.version,
            validUntil: until,
            reason: `申请卸任「${bot.name}」，保留历史记录。`,
          });
        case "service":
          return studio(bot.space, {
            action: "archiveService",
            bot: bot.id,
            retirement: action.bot.retirement,
            confirm: true,
          });
      }
    },
    stale: [
      ...(!done ? [["org-studio", uid, home, "roster"]] : []),
      ["ai-organizations", uid],
      ["ai-member-inbox"],
      ["torchling", "org-structure", uid],
      ["torchling", "internal-flow", uid],
      ["torchling", "internal-governance", uid],
      ["torchling", "directory", uid],
      spaceQueries(uid, home).bots.listArchived.queryKey(),
    ],
    failed: "操作未完成，请刷新后核对 Bot 状态。",
    onSaved: () => {
      close();
      if (retire) toast.success("卸任申请已提交，等待审批。");
      else done?.();
      if (done) void client.invalidateQueries({ queryKey: ["org-studio", uid, home, "roster"] });
    },
  });
  return (
    <TorchlingModal
      urgent
      size="sm"
      title={`${label}「${bot.name}」？`}
      closeLabel="关闭确认"
      onClose={close}
      busy={save.pending}
      closeOnBackdrop={false}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={save.pending}>
            取消
          </Button>
          <Button
            variant={retire || kind === "external_link" ? "default" : "destructive"}
            disabled={save.pending || (retire && (!subject?.positionId || directory.isError))}
            onClick={() => save.run()}
          >
            {save.pending ? "正在提交…" : retire ? "提交卸任申请" : `确认${label}`}
          </Button>
        </>
      }
    >
      {"team" in action && <p className="wrap-anywhere text-body-sm">{action.team.name}</p>}
      <p>{description}</p>
      {retire && (!subject?.positionId || directory.isError) && (
        <Notice tone="warning">
          {directory.isPending ? "正在核验岗位…" : "未找到可卸任的在任岗位，请核对任命记录。"}
        </Notice>
      )}
    </TorchlingModal>
  );
}

export function BotLifecycle({
  item,
  roster,
  transfer,
  done,
}: {
  item: Instance;
  roster: Roster;
  transfer?: () => void;
  done?: () => void;
}) {
  const { admin } = useStudio();
  const navigate = useNavigate();
  const link = roster.bots.find((b) => b.linked && b.id === item.id);
  const team = roster.teams.find((t) => t.id === (item.team ?? link?.team));
  if (item.kind === "team" && (item.main || team?.leader === item.id))
    return (
      <div className="flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground">
        <span>负责人不可直接删除，请先执行负责人换任</span>
        {admin && team?.edit && (
          <Button
            variant="outline"
            size="sm"
            onClick={transfer ?? (() => navigate(`${groupPath(team.id)}&panel=transfer`))}
          >
            负责人换任
          </Button>
        )}
      </div>
    );
  if (item.kind === "private" && item.main)
    return <p className="text-body-sm text-muted-foreground">私人主 Bot 为稳定主身份，不可删除</p>;
  if (item.kind === "public" || item.kind === "project") {
    const path = `/w/org/appointments?${new URLSearchParams({ space: item.space })}`;
    return (
      <div className="flex flex-wrap items-center gap-2 text-body-sm">
        {item.edit && item.subject ? (
          <ActionTrigger action={{ kind: "retire", bot: item, subject: item.subject }} />
        ) : (
          <span className="text-muted-foreground">退出编制 / 卸任须由有权限的管理者办理</span>
        )}
        <Link to={path} className="text-link">
          任命与审批记录
        </Link>
      </div>
    );
  }
  if (!item.edit || item.pending) return null;
  if (item.kind === "team" || link) {
    if (!team?.edit) return null;
    return (
      <div className="flex flex-wrap items-center gap-2 text-body-sm">
        {link && (
          <span className="text-muted-foreground">
            {item.kind === "private" ? `已编入${team.name}` : "外链成员"}
          </span>
        )}
        <ActionTrigger
          action={{ kind: link ? "external_link" : "native", bot: item, team }}
          done={done}
        />
      </div>
    );
  }
  return <ActionTrigger action={{ kind: "private", bot: item }} done={done} />;
}

export function BotFooter({ item }: { item: Instance }) {
  const roster = useRoster();
  const navigate = useNavigate();
  if (!roster.data || roster.isError) return null;
  const current = roster.data.bots.find(
    (b) => b.id === item.id && b.space === item.space && b.kind === item.kind,
  );
  if (!current || current.pending) return null;
  const linked = roster.data.bots.find((b) => b.id === item.id && b.linked);
  const actions = (
    <BotLifecycle
      item={current}
      roster={roster.data}
      done={() =>
        navigate(
          groupPath(
            current.team ?? linked?.team,
            current.kind === "project" ? "public" : current.kind,
          ),
          { replace: true },
        )
      }
    />
  );
  if (current.kind !== "private" || current.main || linked) return actions;
  return (
    <details className="min-w-44 rounded-xl border px-3 py-2 text-body-sm">
      <summary className="cursor-pointer font-medium">归档管理</summary>
      <p className="my-2">归档后停用此 Bot，保留历史记录。</p>
      {actions}
    </details>
  );
}

export function RetiredServices({ items }: { items: RetiredService[] }) {
  return (
    <Card className="gap-2 p-4">
      <strong>已卸任 Bot</strong>
      {items.map((bot) => (
        <div className="flex flex-wrap items-center justify-between gap-2" key={bot.id}>
          <span className="wrap-anywhere">{bot.name}</span>
          <ActionTrigger action={{ kind: "service", bot }} />
        </div>
      ))}
    </Card>
  );
}
export function ArchivedBots() {
  const { home, uid } = useStudio();
  const [open, set] = useState(false);
  const query = useQuery({
    ...spaceQueries(uid, home).bots.listArchived.queryOptions(),
    enabled: open && !!home,
  });
  const items = query.data?.filter(
    (b) => b.spaceId === home && b.archivedAt && !b.parentBotId && !b.spawnKey,
  );
  return (
    <div className="space-y-2">
      <Button variant="ghost" aria-expanded={open} onClick={() => set(!open)}>
        {open ? "▾" : "▸"} 已归档 Bot（可恢复）
      </Button>
      {open && (
        <SpaceRpcProvider spaceId={home}>
          {query.isError ? (
            <Notice tone="error">
              无法读取已归档 Bot。
              <Button size="sm" onClick={() => void query.refetch()}>
                重试
              </Button>
            </Notice>
          ) : !items ? (
            <p role="status">正在读取…</p>
          ) : items.length === 0 ? (
            <p className="px-3 text-body-sm text-muted-foreground">暂无已归档 Bot</p>
          ) : (
            items.map((b) => <Restore key={b.id} bot={b} />)
          )}
        </SpaceRpcProvider>
      )}
    </div>
  );
}
function Restore({ bot }: { bot: { id: string; name: string } }) {
  const { uid, home } = useStudio();
  const save = useSave({
    save: (_, rpc) => rpc.bots.restore({ botId: bot.id }),
    stale: [
      ["org-studio", uid, home, "roster"],
      ["torchling", "directory", uid],
      spaceQueries(uid, home).bots.listArchived.queryKey(),
    ],
    failed: "恢复失败，请刷新后重试。",
  });
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border px-4 py-2">
      <span className="truncate">{bot.name}</span>
      <Button size="sm" variant="outline" disabled={save.pending} onClick={() => save.run()}>
        恢复
      </Button>
    </div>
  );
}
