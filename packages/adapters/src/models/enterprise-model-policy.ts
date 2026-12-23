import type { AgentRunModel } from "@rakazo/adapter-kit";
import { computerTarget } from "../runtime/pi/tools/pi-runtime-computer-mode.js";
import type { enterpriseComputerChoice } from "./model-roles.js";

type Choice = Awaited<ReturnType<typeof enterpriseComputerChoice>>;
export type EnterpriseScreenDecision =
  | { graphical: false }
  | { graphical: true; target: AgentRunModel; computerModel?: AgentRunModel };

export function sameEnterpriseModel(a: AgentRunModel, b: AgentRunModel) {
  return (
    !!a.connectionId &&
    a.connectionId === b.connectionId &&
    a.provider === b.provider &&
    a.id === b.id &&
    a.baseUrl === b.baseUrl &&
    a.apiKey === b.apiKey &&
    !a.oauth &&
    !b.oauth
  );
}

export function enterpriseChatIdentity(model: AgentRunModel) {
  return (
    model.connectionId?.startsWith("organization:") &&
    !model.connectionId.slice("organization:".length).includes(":") &&
    model.billing === "organization" &&
    !!model.apiKey?.trim() &&
    !model.oauth
  );
}

/** Never retry the chat selection after a failed dedicated choice. */
export async function decideEnterpriseScreen(
  main: AgentRunModel,
  read: () => Promise<Choice>,
  resolve: (
    provider: string,
    id: string,
    connectionId: string,
    thinkingLevel?: string,
  ) => Promise<AgentRunModel>,
  authorize: (model: AgentRunModel) => Promise<boolean>,
): Promise<EnterpriseScreenDecision> {
  const denied = { graphical: false } as const;
  try {
    if (!enterpriseChatIdentity(main)) return denied;
    const choice = await read();
    if (choice?.supportsImages !== true) return denied;
    const { role, credentialId, provider, modelId, thinkingLevel } = choice;
    if (
      role === "computer"
        ? !/^organization:computer:[^:]+$/.test(credentialId)
        : role !== "main" || !/^organization:reply_[a-f0-9]{64}$/.test(credentialId)
    )
      return denied;
    const target = await resolve(provider, modelId, credentialId, thinkingLevel ?? undefined);
    if (
      target.billing !== "organization" ||
      target.oauth ||
      !target.apiKey?.trim() ||
      target.acceptsImages !== true ||
      target.connectionId !== credentialId ||
      target.provider !== provider ||
      target.id !== modelId
    )
      return denied;
    computerTarget(target);
    if (!(await authorize(target))) return denied;
    if (role === "main" && sameEnterpriseModel(main, target)) {
      if (main.acceptsImages !== true) return denied;
      computerTarget(main);
      return { graphical: true, target: main };
    }
    return { graphical: true, target, computerModel: target };
  } catch {
    // A failed secret load, capability check or consent query disables only the GUI.
    return denied;
  }
}
