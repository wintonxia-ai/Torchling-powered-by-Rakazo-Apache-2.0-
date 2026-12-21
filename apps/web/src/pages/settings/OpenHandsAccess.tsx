import { Button, SectionHeading } from "@rakazo/ui-web";
import { useCallback, useEffect, useState } from "react";
import { Notice } from "../../components/Notice";
import { SettingsCard, SettingsGroup } from "../../components/settings/SettingsRows";
import { useSave } from "../../lib/query/query";
import { torchlingServiceLinks } from "../../lib/torchling-service-links";

type Status = "none" | "pending" | "approved" | "denied" | "revoked";
type Access = { status: Status; requests?: { uid: string; email: string; status: Status }[] };
const labels: Record<Status, string> = {
  none: "尚未申请",
  pending: "待审批",
  approved: "已批准",
  denied: "已拒绝",
  revoked: "已撤销",
};
const endpoint = "/openhands-access/";

export function OpenHandsAccess() {
  const [data, setData] = useState<Access | null>(null);
  const [legacyPortal, setLegacyPortal] = useState(false);

  const [error, setError] = useState("");
  const refresh = useCallback(async (signal?: AbortSignal) => {
    setData(null);
    setLegacyPortal(false);
    const response = await fetch(`${endpoint}status`, { cache: "no-store", signal });
    if (response.status === 404) {
      setData(null);
      setError("");
      setLegacyPortal(true);
      return;
    }
    setLegacyPortal(false);
    if (!response.ok)
      throw Error(response.status === 401 ? "请重新登录炬灵。" : "权限服务暂时不可用。");
    setData(await response.json());
    setError("");
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal).catch(() => {
      if (!controller.signal.aborted) setError("无法读取权限，请刷新重试。");
    });
    return () => controller.abort();
  }, [refresh]);
  const operation = useSave({
    save: async ({ action, uid }: { action: string; uid: string }) => {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({ action, uid }),
      });
      if (!r.ok)
        throw Error(r.status === 403 ? "没有此操作权限。" : "申请状态已变化或服务不可用，请刷新。");
    },
    failed: "操作失败。",
    onSaved: () => refresh().catch(() => setError("暂时无法刷新。")),
  });
  const busy = operation.pending;
  function act(action: string, uid = "") {
    operation.run({ action, uid });
  }
  return (
    <section className="grid gap-4">
      <div className="flex items-center justify-between">
        <SectionHeading as="h2" variant="heading">
          OpenHands 使用权限
        </SectionHeading>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => void refresh().catch(() => setError("暂时无法刷新。"))}
        >
          刷新
        </Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {legacyPortal ? (
        <a className="underline" href={endpoint} target="_blank" rel="noopener noreferrer">
          打开权限申请与审批页
        </a>
      ) : data ? (
        <>
          <SettingsCard className="grid gap-3">
            <div>
              我的权限<span className="ms-2 text-muted-foreground">{labels[data.status]}</span>
            </div>
            <p className="text-body-sm text-muted-foreground">
              此处显示当前炬灵环境的审批状态。访问大庆共享工作区需连接公司
              Tailscale，并使用已在正式环境获批的炬灵账号。
            </p>
            <div>
              {data.status === "approved" ? (
                <a
                  className="underline"
                  href={torchlingServiceLinks.openHandsCanvas}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  打开 OpenHands
                </a>
              ) : (
                data.status !== "pending" && (
                  <Button disabled={busy} onClick={() => void act("request")}>
                    申请使用
                  </Button>
                )
              )}
            </div>
          </SettingsCard>
          {data.requests && (
            <SettingsGroup title="权限审批" as="ul">
              {data.requests.length === 0 && (
                <li className="px-4 py-3 text-muted-foreground">暂无申请</li>
              )}
              {data.requests.map((row) => (
                <li key={row.uid} className="flex flex-wrap items-center gap-2 px-4 py-3">
                  <span className="min-w-0 flex-1 break-all">{row.email}</span>
                  <span>{labels[row.status]}</span>
                  {row.status === "pending" && (
                    <>
                      <Button
                        disabled={busy}
                        size="sm"
                        onClick={() => void act("approved", row.uid)}
                      >
                        批准
                      </Button>
                      <Button
                        disabled={busy}
                        size="sm"
                        variant="outline"
                        onClick={() => void act("denied", row.uid)}
                      >
                        拒绝
                      </Button>
                    </>
                  )}
                  {row.status === "approved" && (
                    <Button
                      disabled={busy}
                      size="sm"
                      variant="outline"
                      onClick={() => void act("revoked", row.uid)}
                    >
                      撤销
                    </Button>
                  )}
                </li>
              ))}
            </SettingsGroup>
          )}
        </>
      ) : (
        !error && <p>正在读取权限…</p>
      )}
    </section>
  );
}
