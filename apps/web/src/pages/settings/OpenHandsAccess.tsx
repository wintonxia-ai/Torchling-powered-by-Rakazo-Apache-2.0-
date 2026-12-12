import { torchlingServiceLinks } from "../../lib/torchling-service-links";
import { Button } from "@rakazo/ui-web";
import { useCallback, useEffect, useState } from "react";

type Status = "none" | "pending" | "approved" | "denied" | "revoked";
type Access = { status: Status; requests?: { uid: string; email: string; status: Status }[] };
const labels: Record<Status, string> = { none: "尚未申请", pending: "待审批", approved: "已批准", denied: "已拒绝", revoked: "已撤销" };
const endpoint = "/openhands-access/";

export function OpenHandsAccess() {
  const [data, setData] = useState<Access | null>(null);
  const [legacyPortal, setLegacyPortal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = useCallback(async (signal?: AbortSignal) => {
    setData(null);
    setLegacyPortal(false);
    const response = await fetch(endpoint + "status", { cache: "no-store", signal });
    if (response.status === 404) {
      setData(null);
      setError("");
      setLegacyPortal(true);
      return;
    }
    setLegacyPortal(false);
    if (!response.ok) throw Error(response.status === 401 ? "请重新登录炬灵。" : "权限服务暂时不可用。");
    setData(await response.json());
    setError("");
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal).catch(() => { if (!controller.signal.aborted) setError("无法读取权限，请刷新重试。"); });
    return () => controller.abort();
  }, [refresh]);
  async function act(action: string, uid = "") {
    setBusy(true);
    try {
      const r = await fetch(endpoint, { method: "POST", headers: { Accept: "application/json" }, body: new URLSearchParams({ action, uid }) });
      if (!r.ok) throw Error(r.status === 403 ? "没有此操作权限。" : "申请状态已变化或服务不可用，请刷新。");
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "操作失败。"); }
    finally { setBusy(false); }
  }
  return <section className="grid gap-4">
    <div className="flex items-center justify-between"><h2 className="font-semibold">OpenHands 使用权限</h2>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void refresh().catch(() => setError("暂时无法刷新。"))}>刷新</Button></div>
    {error && <p role="alert">{error}</p>}
    {legacyPortal ? <a className="underline" href={endpoint} target="_blank" rel="noopener noreferrer">打开权限申请与审批页</a> : data ? <>
      <div className="grid gap-3 rounded-2xl border border-border p-4">
        <div>我的权限 · {labels[data.status]}</div>
        <p className="text-body-sm text-muted-foreground">此处显示当前炬灵环境的审批状态。访问大庆共享工作区需连接公司 Tailscale，并使用已在正式环境获批的炬灵账号。</p>
        <div>{data.status === "approved" ? <a className="underline" href={torchlingServiceLinks.openHandsCanvas} target="_blank" rel="noopener noreferrer">打开 OpenHands</a>
          : data.status !== "pending" && <Button disabled={busy} onClick={() => void act("request")}>申请使用</Button>}</div>
      </div>
      {data.requests && <section className="grid gap-2"><h3 className="font-semibold">权限审批</h3>
        {data.requests.length === 0 && <p className="text-muted-foreground">暂无申请</p>}
        {data.requests.map(row => <article key={row.uid} className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-3">
          <span className="min-w-0 flex-1 break-all">{row.email}</span><span>{labels[row.status]}</span>
          {row.status === "pending" && <><Button disabled={busy} size="sm" onClick={() => void act("approved", row.uid)}>批准</Button>
            <Button disabled={busy} size="sm" variant="outline" onClick={() => void act("denied", row.uid)}>拒绝</Button></>}
          {row.status === "approved" && <Button disabled={busy} size="sm" variant="outline" onClick={() => void act("revoked", row.uid)}>撤销</Button>}
        </article>)}</section>}
    </> : !error && <p>正在读取权限…</p>}
  </section>;
}
