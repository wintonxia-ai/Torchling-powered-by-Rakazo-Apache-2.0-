import { IDENTITY_CONFIRMATION_REQUIRED } from "@rakazo/contracts";
import { Button, Input } from "@rakazo/ui-web";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { z } from "zod";
import { useIdentityConfirmation } from "../../components/account/ConfirmIdentityDialog";
import { SPACE_SELECTED_EVENT, selectedSpaceId } from "../../lib/query/rpc";

const decision = z.object({
  traceId: z.uuid(),
  events: z.array(
    z.object({
      phase: z.string(),
      reason: z.string(),
      recordedAt: z.iso.datetime(),
      revocationTrace: z.uuid().nullable(),
    }),
  ),
});
type Report = z.infer<typeof decision>;
const labels: Record<string, string> = {
  QUEUED: "已入队",
  GRANT_REVOKED: "授权已撤销",
  PLATFORM_ACCESS_INACTIVE: "成员或空间已停用",
  PROJECT_CLOSED: "项目已结项",
  GLOBAL_FROZEN: "组织已冻结",
  PROJECT_FROZEN: "项目已冻结",
  BOT_FROZEN: "Bot 已冻结",
};
export function ProjectDecisionPage() {
  const { withIdentityConfirmation, identityDialog } = useIdentityConfirmation();
  const [trace, setTrace] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    const invalidate = () => {
      generation.current++;
      setReport(null);
      setError("");
      setBusy(false);
    };
    window.addEventListener(SPACE_SELECTED_EVENT, invalidate);
    return () => {
      generation.current++;
      window.removeEventListener(SPACE_SELECTED_EVENT, invalidate);
    };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const current = ++generation.current;
    const space = selectedSpaceId();
    const id = trace.trim();
    setReport(null);
    setError("");
    if (!z.uuid().safeParse(id).success) {
      setError("请输入完整的任务追踪号。");
      return;
    }
    setBusy(true);
    try {
      const result = await withIdentityConfirmation(async () => {
        if (current !== generation.current || space !== selectedSpaceId())
          throw Error("当前空间已切换。");
        const r = await fetch(`/api/v1/torchling/governance/decisions/${encodeURIComponent(id)}`, {
          credentials: "same-origin",
          cache: "no-store",
          headers: space ? { "x-rakazo-space-id": space } : {},
        });
        if (r.status === 403)
          throw Object.assign(Error("需要复核身份。"), { code: IDENTITY_CONFIRMATION_REQUIRED });
        if (r.status === 404) throw Error("当前项目中没有可查看的这条记录。");
        if (r.status === 401) throw Error("登录已过期，请重新登录。");
        if (!r.ok) throw Error("审计服务暂时不可用。");
        return decision.parse(await r.json());
      });
      if (current === generation.current && space === selectedSpaceId()) setReport(result);
    } catch (e) {
      if (current === generation.current)
        setError(e instanceof Error ? e.message : "查询失败，请重试。");
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-2xl space-y-6 p-6">
      <Link to="/app" className="text-sm text-muted-foreground underline">
        返回工作空间
      </Link>
      <Link to="/governance/appointments" className="ml-4 text-sm underline">
        公共 AI 岗位申请
      </Link>
      <h1 className="text-2xl font-semibold">项目任务审计</h1>
      <form onSubmit={submit} className="space-y-2">
        <label htmlFor="trace-id">任务追踪号</label>
        <div className="flex gap-2">
          <Input
            id="trace-id"
            value={trace}
            onChange={(e) => setTrace(e.target.value)}
            autoComplete="off"
            required
          />
          <Button type="submit" disabled={busy}>
            {busy ? "查询中" : "查询"}
          </Button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      {report && (
        <section aria-label="任务审计记录" className="space-y-3">
          <h2 className="break-all font-mono text-sm">{report.traceId}</h2>
          <ol className="divide-y">
            {report.events.map((e) => (
              <li key={e.phase} className="py-3">
                <strong>
                  {e.phase === "write" ? "写入" : "入队"} · {labels[e.reason] ?? e.reason}
                </strong>
                <p className="text-sm text-muted-foreground">
                  <time dateTime={e.recordedAt}>
                    {new Date(e.recordedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}{" "}
                    北京时间
                  </time>{" "}
                  · {e.reason}
                </p>
                {e.revocationTrace && (
                  <p className="break-all text-sm">关联撤销追踪号 {e.revocationTrace}</p>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      {identityDialog}
    </main>
  );
}
