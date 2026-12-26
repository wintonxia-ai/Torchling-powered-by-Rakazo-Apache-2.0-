import { createHmac, timingSafeEqual } from "node:crypto";
import { redactOutput } from "@rakazo/contracts/node/stream-dlp";
import { IdSchema, ScopeSchema } from "@rakazo/contracts/stage-a";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { encryptionKeyWarning, resolveEncryptionKey } from "@rakazo/core/node/secrets-guard";
import { z } from "zod";
import { isProjectTool } from "./project-work.tool-definition.js";

export const projectPath = "/internal/torchling/project-tools";
const service = z.strictObject({
  at: z.int(),
  scope: ScopeSchema,
  channel: z.literal("service"),
  runId: IdSchema,
  turnId: IdSchema,
  messageRef: IdSchema,
  holder: IdSchema,
  fence: IdSchema,
  toolCallId: IdSchema,
  name: z.string().refine(isProjectTool),
  args: z.record(z.string(), z.unknown()),
});
export type ProjectRequest = z.infer<typeof service>;
export const projectNotReady = { error: "项目工具暂未就绪，请稍后再试或联系管理员。" };
export const projectInvalid = {
  error: "请核对标题、截止时间和工具参数。指定负责人须使用项目内唯一的完整姓名。",
};

function signingUnavailable() {
  return !!encryptionKeyWarning({ ENCRYPTION_KEY: process.env.ENCRYPTION_KEY });
}
function signature(body: string) {
  if (signingUnavailable()) throw Error("内部工具签名不可用");
  return createHmac("sha256", resolveEncryptionKey())
    .update("torchling:project-tools:v1\n")
    .update(body)
    .digest();
}
export function projectEndpoint() {
  if (signingUnavailable()) return;
  const origin = process.env.API_URL?.trim() || "http://127.0.0.1:3100";
  if (!URL.canParse(projectPath, origin)) return;
  const url = new URL(projectPath, origin);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
  return url;
}
export function readProjectRequest(body: string, mac: string | undefined) {
  if (
    signingUnavailable() ||
    !mac ||
    !/^[a-f0-9]{64}$/.test(mac) ||
    !timingSafeEqual(signature(body), Buffer.from(mac, "hex"))
  )
    return;
  const x = service.safeParse(JSON.parse(body)).data;
  if (
    !x ||
    Math.abs(Date.now() - x.at) > 30000 ||
    x.scope.channel !== "service" ||
    x.turnId !== x.runId ||
    x.turnId !== x.scope.threadId + ":" + x.messageRef
  )
    return;
  return x;
}
export function redactProjectResult(data: unknown): unknown {
  if (typeof data === "string") return redactOutput(data);
  if (Array.isArray(data)) return data.map(redactProjectResult);
  if (data && typeof data === "object")
    return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, redactProjectResult(v)]));
  return data;
}
export async function forwardProject(request: Omit<ProjectRequest, "at">, signal: AbortSignal) {
  try {
    const url = projectEndpoint();
    if (!url) return projectNotReady;
    const body = JSON.stringify({ ...request, at: Date.now() });
    const abort = deadlineSignal(20000, signal);
    abort.throwIfAborted();
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: abort,
      headers: {
        "Content-Type": "application/json",
        "X-Torchling-Signature": signature(body).toString("hex"),
      },
      body,
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      if (response.status === 403)
        return { error: "本次操作未获授权，请确认项目权限及登录状态。", status: 403 };
      if (response.status === 400) return { ...projectInvalid, status: 400 };
      if (response.status === 409)
        return { error: "请求冲突，请先核对项目任务列表。", status: 409 };
      return projectNotReady;
    }
    const data = z
      .looseObject({ ok: z.literal(true) })
      .parse(await readBoundedJsonResponse<unknown>(response, 512 * 1024, abort));
    return redactProjectResult(data);
  } catch {
    signal.throwIfAborted();
    return projectNotReady;
  }
}
