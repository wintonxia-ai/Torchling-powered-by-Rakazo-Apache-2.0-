import { IDENTITY_CONFIRMATION_REQUIRED } from "@rakazo/contracts";
import { Badge, Button, Card, FieldError, Input, SectionHeading } from "@rakazo/ui-web";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { z } from "zod";
import { useIdentityConfirmation } from "../../components/account/ConfirmIdentityDialog";
import { Notice } from "../../components/Notice";
import { SPACE_SELECTED_EVENT, selectedSpaceId } from "../../lib/query/rpc";
import { useEventListener } from "../../lib/use-event-listener";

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
  const [query, setQuery] = useState<
    | { state: "idle" | "reading" }
    | { state: "invalid" | "failed"; message: string }
    | { state: "ready"; report: Report }
  >({ state: "idle" });
  const report = query.state === "ready" ? query.report : null;
  const generation = useRef(0);
  const activeSpace = useRef(selectedSpaceId());
  function invalidate() {
    activeSpace.current = selectedSpaceId();
    generation.current++;
    setQuery({ state: "idle" });
  }
  useEventListener<EventTarget, string>(window, SPACE_SELECTED_EVENT, invalidate);
  useEventListener(window, "storage", () => {
    if (activeSpace.current !== selectedSpaceId()) invalidate();
  });
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  async function submit(event: FormEvent) {
    event.preventDefault();
    const current = ++generation.current;
    const space = selectedSpaceId();
    activeSpace.current = space;
    const id = trace.trim();

    if (!z.uuid().safeParse(id).success) {
      setQuery({ state: "invalid", message: "请输入完整的任务追踪号。" });
      return;
    }
    setQuery({ state: "reading" });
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
      if (current === generation.current && space === selectedSpaceId())
        setQuery({ state: "ready", report: result });
    } catch (e) {
      if (current === generation.current && space === selectedSpaceId())
        setQuery({
          state: "failed",
          message: e instanceof Error ? e.message : "查询失败，请重试。",
        });
    }
  }
  return (
    <main className="mx-auto w-full max-w-5xl space-y-5 p-6">
      <nav className="flex flex-wrap gap-y-2 in-data-[surface=embedded]:hidden">
        <Link to="/app" className="text-body-sm text-muted-foreground underline">
          返回工作空间
        </Link>
        <Link to="/governance/appointments" className="ml-4 text-body-sm underline">
          公共 AI 岗位申请
        </Link>
      </nav>
      <Card className="gap-3 p-5">
        <SectionHeading as="h2" aria-level={1} variant="heading">
          项目任务审计
        </SectionHeading>
        <p className="text-body-sm text-muted-foreground">
          按追踪号核对当前项目的任务入队与写入决定。
        </p>
        <form onSubmit={submit} className="space-y-2">
          <label htmlFor="trace-id">任务追踪号</label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="trace-id"
              value={trace}
              onChange={(e) => setTrace(e.target.value)}
              autoComplete="off"
              required
            />
            <Button type="submit" disabled={query.state === "reading"}>
              {query.state === "reading" ? "查询中" : "查询"}
            </Button>
          </div>
          {query.state === "invalid" && <FieldError>{query.message}</FieldError>}
        </form>
      </Card>
      {query.state === "failed" && <Notice tone="error">{query.message}</Notice>}
      {report && (
        <section aria-label="任务审计记录" className="torch-card-elevated space-y-3 p-5">
          <SectionHeading as="h2" className="break-all font-mono">
            {report.traceId}
          </SectionHeading>
          <ol className="divide-y">
            {report.events.map((e) => (
              <li key={e.phase} className="py-3">
                <strong>
                  {e.phase === "write" ? "写入" : "入队"}
                  <Badge variant={e.reason === "QUEUED" ? "jade" : "warning"} className="ms-2">
                    {labels[e.reason] ?? "待核实"}
                  </Badge>
                </strong>
                <p className="text-body-sm text-muted-foreground">
                  <time dateTime={e.recordedAt}>
                    {new Date(e.recordedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}{" "}
                    北京时间
                  </time>{" "}
                </p>
                {e.revocationTrace && (
                  <p className="break-all text-body-sm">关联撤销追踪号 {e.revocationTrace}</p>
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
