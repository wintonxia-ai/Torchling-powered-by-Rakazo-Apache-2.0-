import type { BotAvatarSet } from "@rakazo/contracts";
import { DEFAULT_NEW_BOT_AVATAR_SET } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { TorchlingModal } from "../../components/TorchlingModal";
import { spaceQueries } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { CreateBotDialog } from "../../pages/shell/bots/create-bot-dialog";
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
            <CreateBotDialog
              privateBot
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
