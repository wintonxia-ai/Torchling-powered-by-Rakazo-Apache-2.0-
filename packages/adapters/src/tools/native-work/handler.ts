import { runAsTenant } from "@rakazo/db";
import { settleUncertainEffect } from "../../approvals/approval-effect.js";
import { isSubagentToolExecution } from "../../runs/lifecycle/run-effects.js";
import type { ToolHandler } from "../../runs/tools/run-tool-gate.js";
import { currentAccess } from "../../stage-a/access/dispatch-guard.js";
import { mountedPersonalTool } from "../../stage-a/composition/personal-tools.js";
import { forwardNative, nativeNotReady, prepareNativeRequest } from "./bridge.js";
import { isNativeTool, nativeWrites } from "./native-work.tool-definition.js";

export const nativeWorkTool: ToolHandler = async (ctx, call) => {
  const initial = currentAccess(ctx.runId)?.initial;
  const { name, args, executionId } = call;
  if (
    !initial ||
    !isNativeTool(name) ||
    isSubagentToolExecution(executionId) ||
    call.connectorCall.route ||
    !mountedPersonalTool(initial.ctx, initial.step, name)
  )
    return call.finish({ error: "个人工具未授权" });
  const scope = initial.ctx.scope;
  const write = nativeWrites.includes(name);
  const { signal } = ctx.context;
  const effectId = write ? call.applied?.effect.id : undefined;
  if (write && !effectId) return { error: "未取得写入凭据" };
  const request = prepareNativeRequest({
    scope,
    runId: ctx.runId,
    fence: ctx.fence,
    name,
    args,
    effectId,
  });
  if (!request) return call.finish(nativeNotReady);
  if (write && !call.claimedEffect) {
    const prior = await call.claimOrReturn("intended");
    if (prior !== undefined) return prior;
  }
  if (write && ctx.state.tainted && call.applied?.effect.status !== "approved")
    return call.finish({ error: "已读取外部内容，请重新确认写入。" });
  let result: unknown;
  try {
    signal.throwIfAborted();
    result = await runAsTenant(scope, () => forwardNative(request, signal));
  } catch {
    // A write can commit before a response is lost. Persist uncertainty even on cancellation.
    if (effectId) {
      const uncertain = await settleUncertainEffect(ctx.deps.prisma, effectId, name, args);
      signal.throwIfAborted();
      return uncertain;
    }
    signal.throwIfAborted();
    return call.finish({ error: "业务服务暂不可用。" });
  }
  const finished = await call.finish(result);
  signal.throwIfAborted();
  return finished;
};
