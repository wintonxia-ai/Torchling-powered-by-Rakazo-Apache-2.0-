import { SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { TorchlingModal } from "../../../components/TorchlingModal";
import type { Directory } from "../../../shell-v3/directory";
import { navigationKey, reportNavigationStatus } from "../../../shell-v3/navigation-cache";
import type { Roster } from "../../../shell-v3/workbench/target";
import { AccessLost, destination } from "../../../shell-v3/workbench/target";
import { focusConversation } from "./wave5/WorkSupplementDrawer";

async function readPlanningRoster(uid: string, signal?: AbortSignal) {
  const response = await fetch("/api/v1/torchling/workbench", {
    cache: "no-store",
    signal,
  });
  if (response.status === 401 || response.status === 403) {
    reportNavigationStatus(response.status);
    throw new AccessLost();
  }
  if (!response.ok) throw Error("请求失败");
  const data = (await response.json()) as Roster;
  if (data.uid !== uid) throw new AccessLost();
  return data;
}

export function ConversationPickerModal({
  directory,
  close,
  title = "选择对话",
  subtitle = "先和 Bot 讨论计划，确认后再交办或共创。",
}: {
  directory?: Directory;
  close: () => void;
  title?: string;
  subtitle?: string;
}) {
  const uid = directory?.uid ?? "";
  const roster = useQuery({
    queryKey: ["torchling", "planning", uid, navigationKey(uid || null, null)],
    gcTime: 0,
    retry: false,
    enabled: !!uid,
    queryFn: ({ signal }) => readPlanningRoster(uid, signal),
  });
  const cards = roster.isError ? undefined : roster.data;
  return (
    <TorchlingModal title={title} subtitle={subtitle} size="sm" onClose={close}>
      {!directory ? (
        <p className="text-body-sm text-muted-foreground">
          当前没有可选择的对话。请先打开一个具备成员的会话再发起。
        </p>
      ) : (
        <div className="space-y-5 text-body-sm">
          <section>
            <SectionHeading variant="title" className="mb-2">
              工作台
            </SectionHeading>
            {cards ? (
              [
                ...cards.personal,
                ...cards.organizations.flatMap((team) => team.bots),
                ...cards.supervision,
              ].map((card) => (
                <Link
                  key={JSON.stringify([card.spaceId, card.botId, card.assignmentId])}
                  className="flex items-center justify-between gap-3 rounded-lg p-3 hover:bg-muted"
                  to={destination(card)}
                  onClick={() => focusConversation(destination(card), "workbench")}
                >
                  <span className="wrap-anywhere">{card.name}</span>
                  <span className="text-muted-foreground">{card.workspace ?? card.label}</span>
                </Link>
              ))
            ) : (
              <p>{roster.isError ? "无法读取工作台，请重试。" : "正在读取…"}</p>
            )}
          </section>
          <section>
            <SectionHeading variant="title" className="mb-2">
              消息
            </SectionHeading>
            {(directory.publicBots ?? []).map((bot) => {
              const target =
                "/w/messages?" +
                new URLSearchParams({
                  bot: bot.id,
                  ...(bot.projectId ? { spaceId: bot.projectId } : {}),
                });
              return (
                <Link
                  className="block rounded-lg p-3 hover:bg-muted"
                  key={bot.id}
                  to={target}
                  onClick={() => focusConversation(target, "service_message")}
                >
                  {bot.name}
                </Link>
              );
            })}
            {!(directory.publicBots ?? []).length && (
              <p className="text-muted-foreground">暂无可对话的服务 Bot</p>
            )}
          </section>
        </div>
      )}
    </TorchlingModal>
  );
}
