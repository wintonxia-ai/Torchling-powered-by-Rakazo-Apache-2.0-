import { t } from "@lingui/core/macro";
import type { Bot, Change, Device, DeviceList, Operation, Preview } from "./api";

export type Proposal = {
  botId: string;
  version: number;
  bindingId: string | null;
  deviceId: string | null;
};

export type Request = {
  proposal: Proposal;
  operation: Operation;
  expiresAt?: string;
};

export function propose(bot: Bot, deviceId: string | null): Proposal {
  return {
    botId: bot.botId,
    version: bot.version,
    bindingId: bot.binding?.bindingId ?? null,
    deviceId,
  };
}

export function stillCurrent(proposal: Proposal, bot: Bot, devices: Device[]) {
  return (
    proposal.botId === bot.botId &&
    proposal.version === bot.version &&
    proposal.bindingId === (bot.binding?.bindingId ?? null) &&
    (proposal.deviceId === null
      ? bot.binding !== null
      : proposal.deviceId !== bot.binding?.deviceId &&
        devices.some((item) => item.deviceId === proposal.deviceId))
  );
}

export function startRequest(proposal: Proposal): Request {
  const stamp = { expectedVersion: proposal.version, requestId: crypto.randomUUID() };
  return {
    proposal,
    operation:
      proposal.deviceId === null
        ? { action: "unbind", body: stamp }
        : {
            action: proposal.bindingId === null ? "bind" : "prepare-replace",
            body: { ...stamp, deviceId: proposal.deviceId },
          },
  };
}

export function replacement(request: Request, preview: Preview): Request {
  if (request.operation.action !== "prepare-replace") throw new Error(t`请重新选择要更换的设备。`);
  return {
    proposal: request.proposal,
    operation: {
      action: "replace",
      body: { ...request.operation.body, confirmationId: preview.confirmationId, confirm: true },
    },
    expiresAt: preview.expiresAt,
  };
}

export function expired(request: Request, now: number) {
  return request.expiresAt !== undefined && Date.parse(request.expiresAt) <= now;
}

export function deviceLabel(device: Device) {
  const platform =
    device.platform === "win32"
      ? "Windows"
      : device.platform === "darwin"
        ? "macOS"
        : device.platform === "linux"
          ? "Linux"
          : device.platform.trim();
  const name = device.name.trim();
  return name && platform ? `${name} (${platform})` : name || platform || t`未命名电脑`;
}

export function bindingStatus(bot: Bot, devices: Device[]) {
  if (!bot.binding) return { status: t`未绑定`, device: null };
  const current =
    bot.binding.state === "bound"
      ? devices.find((d) => d.deviceId === bot.binding?.deviceId)
      : undefined;
  if (!current) return { status: t`设备不可用`, device: null };
  return { status: t`已绑定`, device: deviceLabel(current) };
}

export function changeSummary(
  change: Change,
  data: DeviceList,
): {
  tone: "success" | "warning";
  text: string;
} {
  const bot = data.bots.find((b) => b.botId === change.botId);
  const version = change.version;
  const old = version - 1;
  const action =
    change.result === "bound" ? t`已绑定` : change.result === "replaced" ? t`已更换` : t`已解除`;
  const matched =
    bot?.version === version &&
    (bot.binding?.bindingId ?? null) === change.bindingId &&
    (!bot.binding || bindingStatus(bot, data.devices).device);
  if (!matched || change.replayed)
    return {
      tone: "warning",
      text: t`原请求结果为“${action}”（版本 ${version}），当前状态请以列表为准。`,
    };
  const text =
    change.result === "bound"
      ? t`设备绑定已生效（版本 ${version}）。`
      : change.result === "unbound"
        ? t`已解除绑定，原绑定版本 ${old} 已失效。`
        : t`已更换设备，原绑定版本 ${old} 已失效。旧票据无法通过绑定校验，原任务未转移。`;
  return { tone: "success", text };
}
