import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { companyWorkspaceOrg, recordTaskRoleModel, taskRoleModel } from "@rakazo/db";
import { resolvedModelRunFields, resolveOrganizationModelKey } from "../../runs/turn/run-model.js";
import {
  decideEnterpriseScreen,
  enterpriseChatIdentity,
  sameEnterpriseModel,
} from "../enterprise-model-policy.js";
import { enterpriseComputerChoice } from "../model-roles.js";
import {
  IMAGE_RETURNING_COMPUTER_TOOLS,
  modelAcceptsImageInput,
  nativeVision,
} from "../model-vision.js";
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
  const key = `organization:${id}`;
  const data = await resolveOrganizationModelKey(deps, scope, key, provider, modelId);
  return {
    ...resolvedModelRunFields(data),
    ...(nativeVision(provider, modelId) ? { acceptsImages: true } : {}),
    provider,
    id: modelId,
    connectionId: key,
  };
}

export function enterpriseScreenForRun(
  deps: Deps,
  scope: Pick<Scope, "botId" | "spaceId" | "userId" | "taskId" | "publicConversation">,
  main: AgentRunRequest["model"],
  register?: (values: string[]) => void,
) {
  const context = { ...scope, messageRef: scope.taskId };
  return decideEnterpriseScreen(
    main,
    () => enterpriseComputerChoice(deps.prisma, scope),
    async (provider, id, connectionId, effort) => {
      const key = await resolveOrganizationModelKey(
        deps,
        scope,
        connectionId,
        provider,
        id,
        register,
      );
      return { provider, id, ...resolvedModelRunFields(key, effort) };
    },
    (model) => authorizedModel(deps, context, model),
  );
}

async function screenAfterSelection(
  deps: Deps,
  scope: Scope,
  request: AgentRunRequest,
  model: AgentRunRequest["model"],
) {
  if (
    !companyWorkspaceOrg() ||
    deps.runtime.describe().capabilities.scripted ||
    (!request.computerModel &&
      !request.tools.some((tool) => IMAGE_RETURNING_COMPUTER_TOOLS.has(tool.name)))
  )
    return request.computerModel;
  if (!enterpriseChatIdentity(model)) throw Error("企业主模型身份无效");
  const original = request.computerModel ?? request.model;
  const decision = await enterpriseScreenForRun(deps, scope, model);
  if (!decision.graphical || !sameEnterpriseModel(original, decision.target))
    throw Error("电脑模型授权已变化，请重新开始任务");
  return request.computerModel ?? decision.computerModel;
}
function acceptsVision(model: AgentRunRequest["model"]) {
  return (
    (!companyWorkspaceOrg() || model.acceptsImages !== false) &&
    modelAcceptsImageInput(model.provider, model.id, model.acceptsImages)
  );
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
      { provider, id: modelId, connectionId: `organization:${organizationConnectionId}` },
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
    request.history.some((row) => row.images?.length)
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
    if (vision && !acceptsVision(model)) throw Error("岗位模型不支持本次图片输入");
    const computerModel = await screenAfterSelection(deps, scope, request, model);
    await recordTaskRoleModel(deps.prisma, scope, request.runId, deps.runLease, provider, modelId);
    return {
      ...request,
      model,
      computerModel,
      fallbackModels: [],
      resolveFallbackModel: undefined,
    };
  }
  if (nativeVision(request.model.provider, request.model.id))
    request = { ...request, model: { ...request.model, acceptsImages: true } };
  if (!(await authorizedModel(deps, scope, request.model)))
    throw Error("请先确认所选模型的数据使用授权");
  if (vision && !acceptsVision(request.model)) throw Error("所选模型不支持图片，请更换模型");
  const computerModel = await screenAfterSelection(deps, scope, request, request.model);
  return { ...request, computerModel, fallbackModels: [], resolveFallbackModel: undefined };
}
