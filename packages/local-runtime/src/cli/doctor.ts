import { existsSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { StageAVersionSchema } from "@rakazo/contracts/stage-a";
import { runtimeVersion, scanLocal } from "../discovery/probe-agents.js";
import { atomic, privateText, slot } from "./credentials.js";
import type { Profile } from "./pair-store.js";
import { profiles } from "./pair-store.js";
export const version = {
  runtimeVersion,
  protocolVersion: StageAVersionSchema.value,
  node: process.versions.node,
};
export async function doctor(root?: string) {
  const {
    discovery: { agents, os },
    diagnostics,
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
    agents: agents.map(({ agentId, admission, protocolVersion, models }) => ({
      ...diagnostics.get(agentId),
      ...hashes.get(agentId),
      ...(admission ? { ...admission, protocolVersion, modelCount: models.length } : {}),
    })),
  };
}
const states = [
  "已对账",
  "等待重连",
  "已停止",
  "已撤权",
  "版本不兼容",
  "证书错误",
  "待对账",
] as const;
export function saveState(dir: string, p: Profile, state: (typeof states)[number]) {
  atomic(join(dir, slot(p) + ".state"), JSON.stringify({ state, at: new Date().toISOString() }));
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
        lastState: states.includes(last?.state) ? last.state : "待对账",
        at,
      };
    }),
  };
}
