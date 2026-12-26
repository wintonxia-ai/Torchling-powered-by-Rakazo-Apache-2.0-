import { useContext } from "react";
import { z } from "zod";
import { SpaLink } from "../../components/SpaLink";
import { useWorkspaceHome } from "../../shell-v3/workspace-context";
import { useHarnessCenter } from "../runtime/harness-api";
import { chain, status } from "../runtime/harness-schemas";
import { LiveOrigins } from "./Origins";
import type { Origin } from "./RecallAction";
import { RecallAction } from "./RecallAction";
import { LiveSlot } from "./slots";

const originSchema = z.object({
  messageId: z.string(),
  conversationId: z.string(),
  turnId: z.string(),
  expectedRevision: z.string(),
});
export function WorkActions({ work }: { work: { id: string; origin?: Origin } }) {
  const lookup = useContext(LiveOrigins);
  const linked = originSchema.safeParse(lookup ? lookup("work", work.id) : work.origin);
  return (
    <>
      <LiveSlot name="ReviewSummary" objectId={work.id} />
      {linked.success && <RecallAction key={JSON.stringify(linked.data)} origin={linked.data} />}
    </>
  );
}
export function ExecutionPreview({ botId }: { botId: string }) {
  const home = useWorkspaceHome();
  return home ? (
    <BoundPreview botId={botId} />
  ) : (
    <p role="status">当前空间无法核对执行端，可创建工作单后手动提交验收。</p>
  );
}

function BoundPreview({ botId }: { botId: string }) {
  const center = useHarnessCenter();
  const bot = center.data?.bots.find((b) => b.botId === botId);
  const binding = bot?.binding;
  const ready = binding?.health === "ready" && center.data?.runtimeAvailable;
  return (
    <section
      aria-label="本机执行条件"
      className="mt-3 space-y-1 wrap-anywhere rounded-xl border bg-card p-3 text-foreground"
    >
      <strong>本机执行条件</strong>
      <p role="status">
        {center.error ??
          (!bot
            ? center.busy
              ? "正在核对执行端…"
              : "无法核对，请联系岗位负责人。"
            : ready
              ? "已就绪　" + chain(binding) + "。执行前将再次核对。"
              : !center.data?.runtimeAvailable
                ? "运行服务暂不可用"
                : status(binding ?? null))}
      </p>
      {!ready && !center.busy && (
        <p>
          可先创建工作单，完成后手动提交验收。
          <SpaLink
            className="inline-flex min-h-9 items-center underline focus-visible:outline-2 focus-visible:outline-foreground"
            to="/w/capability/harness"
          >
            配置执行端
          </SpaLink>
        </p>
      )}
    </section>
  );
}
