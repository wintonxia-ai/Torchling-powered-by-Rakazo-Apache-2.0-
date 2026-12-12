import { readFileSync } from "node:fs";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { EngineeringKind, EngineeringCapabilitiesSchema, engineeringTask } from "@rakazo/contracts";

const config = z.object({
  base_url: z.string().regex(/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/),
  organization_id: z.string().min(1),
  bot_id: z.string().min(1),
  task: z.object({kind: EngineeringKind}).optional(),
  project_id: z.string().min(1),
  repository_ref: z.string().min(1),
  branch: z.string().min(1),
  capability_bearer: z.string().min(16),
  connector_bearer: z.string().min(16),
  callback_signing_key: z.string().min(16),
});
export function engineeringTrialProfiles() {
  const user = process.env.TORCHLING_ENGINEERING_TEST_USER;
  if (process.env.NODE_ENV !== "test" || process.env.TORCHLING_ISOLATED_DRAFTS !== "1" || !user) return [];
  const paths = [process.env.TORCHLING_ENGINEERING_TRIAL_CONFIG, process.env.TORCHLING_OPENHANDS_ENGINEER_CONFIG];
  const profiles = [...new Set(paths)].flatMap(path => {
    if (!path) return [];
    const p = config.parse(JSON.parse(readFileSync(path, "utf8")));
    return [{ ...p, task_kind: p.task?.kind ?? "fix-readme-bom", user }];
  });
  if (new Set(profiles.map(p => p.task_kind)).size !== profiles.length ||
      new Set(profiles.map(p => p.bot_id)).size !== profiles.length) throw Error("工程连接的任务类型与执行 Bot 必须唯一");
  return profiles;
}

export function engineeringTrialConfig(kind: EngineeringKind = "fix-readme-bom") {
  return engineeringTrialProfiles().find(p => p.task_kind === kind) ?? null;
}

export async function engineeringGrantIssue(cfg: NonNullable<ReturnType<typeof engineeringTrialConfig>>, order?: Parameters<typeof engineeringTask>[0]) {
  const url = new URL("/api/v1/bot-capabilities", cfg.base_url);
  url.search = new URLSearchParams({ platform: "rakazo", organization_id: cfg.organization_id, bot_id: cfg.bot_id }).toString();
  try {
    const r = await fetch(url, { headers: { authorization: "Bearer " + cfg.capability_bearer }, redirect: "error", signal: AbortSignal.timeout(3500) });
    if (!r.ok) throw Error();
    const caps = EngineeringCapabilitiesSchema.parse(await r.json());
    const operations = engineeringTask(order).operations;
    if (caps.organization_id !== cfg.organization_id || caps.bot_id !== cfg.bot_id || caps.mapping !== "mapped" ||
        !caps.grants.some(g => g.state === "active" && g.harness.toLowerCase() === "openhands" &&
          g.project === cfg.project_id && g.repository === cfg.repository_ref && g.branch === cfg.branch &&
          operations.every(op => g.operations.includes(op)))) return "Gateway 未授予该工程 Bot 当前项目、仓库、分支及操作的完整权限。";
    return undefined;
  } catch {
    return "无法从 Gateway 核验这个工程 Bot 的长期授权，工单尚未发出。";
  }
}
export function engineeringSignature(
  key: string,
  stamp: string,
  id: string,
  body: string | Uint8Array,
) {
  return createHmac("sha256", key)
    .update(stamp + "." + id + ".")
    .update(body)
    .digest("hex");
}
export function matchesEngineeringSignature(
  key: string,
  stamp: string,
  id: string,
  body: Uint8Array,
  signature: string,
) {
  if (
    !/^\d{10}$/.test(stamp) ||
    Math.abs(Date.now() / 1000 - Number(stamp)) > 300 ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    return false;
  return timingSafeEqual(
    Buffer.from(signature, "hex"),
    Buffer.from(engineeringSignature(key, stamp, id, body), "hex"),
  );
}
