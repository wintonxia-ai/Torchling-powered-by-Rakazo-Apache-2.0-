import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { recordTaskRoleModel, taskRoleModel } from "@rakazo/db";
import { resolvedModelRunFields, resolveOrganizationModelKey } from "../../runs/turn/run-model.js";
import { modelAcceptsImageInput } from "../model-vision.js";
import type * as catalog from "./catalog.js";
import type { Scope as BaseScope, Deps } from "./turn-routing.js";
import { authorizedModel } from "./turn-routing.js";

type Scope = BaseScope & { modelPinned?: boolean };
export async function orgModel(
  deps: Deps,
  scope: Scope,
  choice: Pick<catalog.RouterConnection, "id" | "provider" | "modelId">,
) {
  const { provider, modelId, id } = choice;
  const key = "organization:" + id;
  const data = await resolveOrganizationModelKey(deps, scope, key, provider, modelId);
  return { ...resolvedModelRunFields(data), provider, id: modelId, connectionId: key };
}
export async function roleTurnMain(
  deps: Deps,
  run: Pick<Scope, "userId" | "spaceId" | "botId" | "taskId">,
) {
  const choice = await taskRoleModel(deps.prisma, run);
  if (!choice) return null;
  const { provider, modelId, organizationConnectionId } = choice;
  if (
    !(await authorizedModel(
      deps,
      { ...run, messageRef: run.taskId },
      { provider, id: modelId, connectionId: "organization:" + organizationConnectionId },
    ))
  )
    throw Error("岗位模型缺少有效授权");
  return choice;
}
export async function roleRequest(
  deps: Deps,
  scope: Scope,
  request: AgentRunRequest,
  connection?: string | null,
) {
  const vision = !!(
    request.currentRunRequiresImageInput ||
    request.currentTurnImages?.length ||
    request.history.at(-1)?.images?.length
  );
  if (!scope.modelPinned && !scope.directModel && connection) {
    const selection = await taskRoleModel(deps.prisma, scope, true);
    if (
      !selection ||
      (!selection.manualChatSelection && selection.organizationConnectionId !== connection)
    )
      throw Error("岗位模型已变化");
    const { provider, modelId, organizationConnectionId: id } = selection;
    const model = await orgModel(deps, scope, { provider, modelId, id });
    if (!(await authorizedModel(deps, scope, model))) throw Error("请先确认岗位模型的数据使用授权");
    if (vision && !modelAcceptsImageInput(provider, modelId, model.acceptsImages))
      throw Error("岗位模型不支持本次图片输入");
    await recordTaskRoleModel(deps.prisma, scope, request.runId, deps.runLease, provider, modelId);
    return { ...request, model, fallbackModels: [], resolveFallbackModel: undefined };
  }
  if (!(await authorizedModel(deps, scope, request.model)))
    throw Error("请先确认所选模型的数据使用授权");
  if (
    vision &&
    !modelAcceptsImageInput(request.model.provider, request.model.id, request.model.acceptsImages)
  )
    throw Error("所选模型不支持图片，请更换模型");
  return { ...request, fallbackModels: [], resolveFallbackModel: undefined };
}
