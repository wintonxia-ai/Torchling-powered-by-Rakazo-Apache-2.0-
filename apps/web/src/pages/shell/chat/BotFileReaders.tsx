import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useQueryUserId, useSave } from "../../../lib/query/query";
import { withSpaceHeaders } from "../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";

type Reader = { id: string; name: string; grant: string | null };
export function BotFileReaders({ url, name }: { url: string; name: string }) {
  const [open, show] = useState(false);
  const uid = useQueryUserId(),
    space = useBoundSpaceId();
  const queryKey = ["torchling", "file-readers", uid, space, url];
  const list = useQuery({
    queryKey,
    enabled: open,
    gcTime: 0,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }): Promise<Reader[]> => {
      const r = await fetch(url, {
        signal,
        cache: "no-store",
        headers: withSpaceHeaders(undefined, space),
      });
      if (!r.ok) throw Error("无法管理授权");
      return (await r.json()).items;
    },
  });
  const change = useSave<Reader>({
    save: async (reader) => {
      const response = await fetch(url, {
        method: "POST",
        headers: withSpaceHeaders({ "Content-Type": "application/json" }, space),
        body: JSON.stringify({ target: reader.id, grant: reader.grant }),
      });
      if (!response.ok) throw Error("请重新核对接收人的授权状态");
    },
    stale: [queryKey],
    failed: "文件授权未更新",
    onFailed: () => void list.refetch(),
  });
  return (
    <>
      <Button size="sm" variant="ghost" aria-label={"管理授权 " + name} onClick={() => show(true)}>
        管理授权
      </Button>
      {open && (
        <TorchlingModal
          title={<>管理授权　{name}</>}
          busy={change.pending}
          onClose={() => show(false)}
        >
          <p className="text-body-sm text-muted-foreground">
            授权后，对方可在此岗位下载文件。收回权限不会删除已下载的副本。
          </p>
          <div className="max-h-72 space-y-2 overflow-auto">
            {list.isError ? (
              <p role="alert">仅发布此文件的管理员可调整权限</p>
            ) : list.isFetching ? (
              <p>正在核对权限…</p>
            ) : list.data?.length ? (
              list.data.map((reader) => (
                <div key={reader.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">{reader.name}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={(reader.grant ? "收回 " : "授权 ") + reader.name}
                    disabled={change.pending}
                    onClick={() => change.run(reader)}
                  >
                    {reader.grant ? "收回" : "授权"}
                  </Button>
                </div>
              ))
            ) : (
              <p>没有可授权的成员</p>
            )}
          </div>
        </TorchlingModal>
      )}
    </>
  );
}
