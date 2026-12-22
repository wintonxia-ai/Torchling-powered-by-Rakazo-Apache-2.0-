import type { Computer, Target } from "./harness-schemas";

export const target: Target = {
  deviceId: "desk",
  agentId: "codex",
  modelId: "main",
  reasoningEffort: "medium",
  permissionMode: "approve_writes",
};

export const computer: Computer = {
  deviceId: target.deviceId,
  name: "本机",
  nodeKind: "local",
  platform: "win32",
  osVersion: null,
  runtimeVersion: null,
  online: true,
  enabled: true,
  isolationVerified: true,
  capabilitiesFresh: true,
  lastHeartbeatAt: null,
  lastCapabilitiesAt: null,
  boundBotCount: 1,
  agents: [
    {
      agentId: target.agentId,
      displayName: "Codex",
      milestone: "m1_ready",
      status: "available",
      dispatchable: true,
      binaryVersion: null,
      protocolVersion: "app-server/stdio",
      providerLabel: "本地执行",
      dataScopeNote: "仅限授权目录",
      reason: null,
      models: [
        {
          modelId: target.modelId,
          label: "GPT-5.4",
          supportedReasoningEfforts: ["low", "medium", "high"],
          defaultReasoningEffort: "medium",
        },
        {
          modelId: "compact",
          label: "轻量模型",
          supportedReasoningEfforts: ["low", "high"],
          defaultReasoningEffort: "high",
        },
      ],
      supportedPermissionModes: ["read_only", "approve_writes", "workspace_write_approved"],
      defaultPermissionMode: "approve_writes",
    },
  ],
};

export const laptop: Computer = {
  ...computer,
  deviceId: "laptop",
  name: "笔记本",
  isolationVerified: false,
  agents: computer.agents.map((a) => ({ ...a, models: a.models.slice(1) })),
};
