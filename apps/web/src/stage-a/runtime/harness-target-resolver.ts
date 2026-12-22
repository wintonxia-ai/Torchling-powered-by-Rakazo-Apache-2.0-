import { supportsProtocol } from "@rakazo/contracts/stage-a";
import type { Agent, Bot, Computer, Target } from "./harness-schemas";
import { access, intensity, modes } from "./harness-schemas";

export function allows(n: Computer, a: Agent, p: Target["permissionMode"]) {
  if (!a.supportedPermissionModes.includes(p)) return false;
  if (p === "full_access")
    return (
      !n.isolationVerified &&
      n.nodeKind === "local" &&
      a.supportedPermissionModes.length === 1 &&
      a.dispatchable &&
      !a.fullAccessReason
    );
  return p === "read_only" || n.isolationVerified;
}

export function available(n: Computer, a: Agent) {
  return (
    n.online &&
    (n.isolationVerified || allows(n, a, "full_access")) &&
    supportsProtocol(a.agentId, a.protocolVersion) &&
    n.enabled &&
    n.capabilitiesFresh &&
    !n.incompatible &&
    n.platform === "win32" &&
    a.milestone === "m1_ready" &&
    a.status === "available" &&
    a.dispatchable &&
    a.models.some((m) => m.supportedReasoningEfforts.length) &&
    modes.some((p) => allows(n, a, p))
  );
}

type Draft = Partial<Pick<NonNullable<Bot["binding"]>, keyof Target>>;

export type Selection = Omit<Target, "permissionMode"> & {
  permissionMode?: Target["permissionMode"];
};
export function completeTarget(selection?: Selection): Target | undefined {
  return selection?.permissionMode
    ? { ...selection, permissionMode: selection.permissionMode }
    : undefined;
}
export function resolveTarget(n: Computer | undefined, draft?: Draft | null) {
  return completeTarget(resolveDraft(n, draft));
}
export function resolveDraft(
  n: Computer | undefined,
  draft?: Draft | null,
  explicit = false,
): Selection | undefined {
  if (!n) return;
  const previous = draft?.deviceId === n.deviceId ? draft : undefined;
  const a = previous?.agentId
    ? n.agents.find((a) => a.agentId === previous.agentId && available(n, a))
    : n.agents.find((a) => available(n, a));
  if (!a) return;
  const config = previous?.agentId === a.agentId ? previous : undefined;
  const model =
    a.models.find((m) => m.modelId === config?.modelId && m.supportedReasoningEfforts.length) ??
    a.models.find((m) => m.supportedReasoningEfforts.length);
  if (!model) return;
  const reasoningEffort = [
    config?.reasoningEffort,
    model.defaultReasoningEffort,
    ...model.supportedReasoningEfforts,
  ].find((effort) => effort && model.supportedReasoningEfforts.includes(effort));
  // A different machine or a withdrawn permission must not implicitly raise privileges.
  const canUse = (mode: Target["permissionMode"] | null | undefined) =>
    mode && mode !== "full_access" && allows(n, a, mode) ? mode : undefined;
  const permissionMode =
    explicit &&
    config?.permissionMode === "full_access" &&
    config.modelId === model.modelId &&
    config.reasoningEffort === reasoningEffort &&
    allows(n, a, "full_access")
      ? "full_access"
      : (canUse(config?.permissionMode) ??
        (draft ? canUse("read_only") : undefined) ??
        canUse(a.defaultPermissionMode) ??
        modes.find((p) => p !== "full_access" && allows(n, a, p)));
  if (!reasoningEffort) return;
  return {
    deviceId: n.deviceId,
    agentId: a.agentId,
    modelId: model.modelId,
    reasoningEffort,
    permissionMode,
  };
}

export function targetSummaryLabel(n: Computer, target: Target, detailed = false) {
  const agent = n.agents.find((a) => a.agentId === target.agentId);
  const model = agent?.models.find((m) => m.modelId === target.modelId);
  if (n.deviceId !== target.deviceId || !agent || !model) return n.name;
  return [
    n.name,
    agent.displayName,
    model.label,
    intensity[target.reasoningEffort],
    !detailed && target.permissionMode === "read_only" ? "只读" : access[target.permissionMode],
  ].join(detailed ? " → " : " · ");
}
