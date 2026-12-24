import { existsSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import type { InventoryRejection } from "@rakazo/contracts/stage-a";
import { InventoryRejectionSchema, StageAVersionSchema } from "@rakazo/contracts/stage-a";
import { runtimeVersion, scanLocal } from "../discovery/probe-agents.js";
import { scanNative } from "../platform/win32/full-access.js";
import { atomic, privateText, slot } from "./credentials.js";
import type { Profile } from "./pair-store.js";
import { profiles } from "./pair-store.js";
export const version = {
  runtimeVersion,
  protocolVersion: StageAVersionSchema.value,
  node: process.versions.node,
};
export async function doctor(root?: string, native?: string) {
  if (native) {
    const { details, discovery } = await scanNative(native);
    return { ...version, os: discovery.os, isolationVerified: false, agents: details };
  }
  const {
    discovery: { agents, os },
    diagnostics,
    sandboxes,
    hashes,
  } = await scanLocal(root);
  const entries = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  return {
    ...version,
    os: {
      platform: os.platform,
      arch: os.arch,
      release: os.release.match(/^[0-9.]+/)?.[0] ?? null,
    },
    path: { entries: entries.length, absolute: entries.filter(isAbsolute).length },
    agents: agents.map(({ agentId, admission, protocolVersion }) => ({
      ...diagnostics.get(agentId),
      ...hashes.get(agentId),
      ...(agentId === "gemini_cli"
        ? {
            instructionChannel: "unavailable",
            instructionReason: "未验证 Gemini CLI 签名指令通道，暂不可执行",
          }
        : {}),
      ...(agentId === "dsh" && hashes.get(agentId)?.bundleDigest
        ? {
            configModelCount: diagnostics.get(agentId)?.modelCount ?? null,
            acpModelCount: null,
            dshRoute: null,
            ...(diagnostics.get(agentId)?.modelCount
              ? { configReason: "default_config_only" }
              : {}),
          }
        : {}),
      ...(diagnostics.get(agentId)?.reasonCode === "cursor_account_ready"
        ? { status: "available", isolationLevel: "not_requested" }
        : {}),
      ...(sandboxes.get(agentId)?.isolationLevel === "restricted_job_low"
        ? {
            reason:
              "已验证低完整性受限作业和只读副本。此模式可读取 Users 组可读文件，联网限制详见使用说明。服务端准入需另行确认",
          }
        : {}),
      ...(admission
        ? { ...admission, protocolVersion, isolationLevel: sandboxes.get(agentId)?.isolationLevel }
        : {}),
    })),
  };
}
const states = [
  "已对账",
  "能力上报被拒",
  "等待重连",
  "已停止",
  "已撤权",
  "版本不兼容",
  "证书错误",
  "待对账",
] as const;
export function saveState(
  dir: string,
  p: Profile,
  state: (typeof states)[number],
  reason?: InventoryRejection,
) {
  atomic(
    join(dir, slot(p) + ".state"),
    JSON.stringify({
      state,
      reason: InventoryRejectionSchema.safeParse(reason).data,
      at: new Date().toISOString(),
    }),
  );
}
export function status(dir: string, server?: string) {
  return {
    ...version,
    devices: profiles(dir, server).map((p) => {
      const path = join(dir, slot(p) + ".state");
      const last = existsSync(path) ? JSON.parse(privateText(path)) : null;
      const at =
        typeof last?.at === "string" && Number.isFinite(Date.parse(last.at))
          ? new Date(last.at).toISOString()
          : null;
      return {
        service: new URL(p.origin).host,
        deviceId: p.deviceId,
        lastReason: InventoryRejectionSchema.safeParse(last?.reason).data,
        lastState: states.includes(last?.state) ? last.state : "待对账",
        at,
      };
    }),
  };
}
