import type { Bot } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import { archivePrivateBot } from "../../../shell-v3/navigation-cache";
import { useWorkspace } from "../../../shell-v3/workspace-context";

export function PrivateBotActions({
  action,
  bot,
  close,
}: {
  action: "archive" | "restore";
  bot: Bot;
  close: () => void;
}) {
  const { data, refreshDirectory } = useWorkspace();
  const rpc = useSpaceRpc();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [list, show] = useState<Bot[]>();
  const main = data.bots.find((b) => b.isMain);
  useEffect(() => {
    if (action !== "restore") return;
    let ignore = false;
    void rpc.bots
      .listArchived()
      .then((rows) => {
        if (!ignore) show(rows.filter((b) => b.spaceId === bot.spaceId && b.id !== bot.id));
      })
      .catch(() => {
        if (!ignore) fail("无法读取停用列表，请稍后重试。");
      });
    return () => {
      ignore = true;
    };
  }, [bot.id, bot.spaceId, action, rpc]);
  async function finish(id?: string) {
    await refreshDirectory();
    close();
    navigate("/app/" + encodeURIComponent(id ?? main?.id ?? ""), { replace: true });
  }
  async function change(id?: string) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      if (id) await rpc.bots.restore({ botId: id });
      else {
        const origin = window.location.href;
        await archivePrivateBot(
          client,
          data.uid,
          bot.spaceId,
          bot.id,
          () => rpc.bots.archive({ botId: bot.id }),
          (next) => {
            if (window.location.href !== origin) return;
            close();
            navigate(next ? "/app/" + encodeURIComponent(next) : "/w/workbench", { replace: true });
          },
        );
        return;
      }
      await finish(id);
    } catch {
      fail("无法完成操作，请刷新后核对 Bot 状态。");
      wait(false);
    }
  }
  if (action === "archive")
    return (
      <ConfirmDialog
        title={"停用" + bot.name + "？"}
        description="该 Bot 将移出工作台，例行任务会一并暂停。可在私人主 Bot 的更多操作中恢复。"
        onCancel={close}
        onConfirm={() => void change()}
        confirmLabel="确认停用"
        error={error}
        busy={busy}
      />
    );
  return (
    <TorchlingModal
      title="已停用的私人 Bot"
      subtitle="恢复后可在工作台继续使用。"
      busy={busy}
      onClose={close}
    >
      {error ? <p role="alert">{error}</p> : null}
      {!list && !error ? "正在读取…" : list?.length === 0 ? "暂无已停用的私人 Bot" : null}
      {list?.map((row) => (
        <div className="flex items-center justify-between gap-2" key={row.id}>
          <span className="truncate">{row.name}</span>
          <Button disabled={busy} onClick={() => void change(row.id)}>
            恢复
          </Button>
        </div>
      ))}
    </TorchlingModal>
  );
}
