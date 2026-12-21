import { t } from "@lingui/core/macro";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { z } from "zod";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";

const root = "/api/torchling/devices";
const id = z.string().min(1);
const version = z.number().int().nonnegative();
const device = z.object({ deviceId: id, name: z.string(), platform: z.string() });
const bot = z.object({
  botId: id,
  name: z.string(),
  version,
  binding: z
    .object({
      bindingId: id,
      deviceId: id,
      startsAt: z.iso.datetime(),
      state: z.enum(["bound", "unavailable"]),
    })
    .nullable(),
});
const list = z.object({
  space: z.object({ id, name: z.string() }),
  devices: z.array(device),
  bots: z.array(bot),
  runtime: z.object({ enabled: z.literal(false), reason: z.literal("UNVERIFIED_RUNTIME") }),
});
const preview = z.object({
  confirmationId: id,
  expiresAt: z.iso.datetime(),
  replayed: z.boolean(),
});
const change = z.object({
  botId: id,
  version,
  bindingId: id.nullable(),
  result: z.enum(["bound", "replaced", "unbound"]),
  replayed: z.boolean(),
});
const refusal = z.object({ code: id, error: id });

export type Device = z.infer<typeof device>;
export type Bot = z.infer<typeof bot>;
export type DeviceList = z.infer<typeof list>;
export type Change = z.infer<typeof change>;
export type Preview = z.infer<typeof preview>;

type Stamp = { requestId: string; expectedVersion: number };
type Target = Stamp & { deviceId: string };
export type Operation =
  | { action: "bind" | "prepare-replace"; body: Target }
  | { action: "replace"; body: Target & { confirmationId: string; confirm: true } }
  | { action: "unbind"; body: Stamp };

export class DeviceRefusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request(spaceId: string, path: string, body?: Stamp, signal?: AbortSignal) {
  const headers = new Headers({ "X-Rakazo-Space-Id": spaceId });
  if (body) headers.set("Content-Type", "application/json");
  const deadline = deadlineSignal(20_000, signal);
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal: deadline,
  });
  if (response.status === 401) {
    recheckSessionOnUnauthorized(401);
    throw new DeviceRefusal(401, t`登录已失效，请重新登录。`);
  }
  if (response.status >= 400 && response.status < 500) {
    const failure = refusal.safeParse(
      await response.json().catch((cause: unknown) => {
        if (cause instanceof SyntaxError) return null;
        throw cause;
      }),
    );
    const fallback =
      response.status === 403
        ? t`当前账号无权管理此空间的设备。`
        : response.status === 409
          ? t`绑定或确认状态已变化，请重新选择。`
          : response.status === 404
            ? t`Bot 或设备不可用。`
            : t`设备操作被拒绝。`;
    throw new DeviceRefusal(
      response.status,
      failure.success ? errorText(failure.data.error, fallback) : fallback,
    );
  }
  if (response.status !== 200) throw new Error(t`未收到有效的设备响应。`);
  return readBoundedJsonResponse<unknown>(response, 4 * 1024 * 1024, deadline);
}

export async function listDevices(spaceId: string, signal: AbortSignal): Promise<DeviceList> {
  const data = list.safeParse(await request(spaceId, root, undefined, signal));
  if (!data.success || data.data.space.id !== spaceId)
    throw new Error(t`未能核实当前空间的设备状态。`);
  return data.data;
}

export async function submitOperation(spaceId: string, botId: string, operation: Operation) {
  const { action, body } = operation;
  const answer = await request(spaceId, `${root}/${encodeURIComponent(botId)}/${action}`, body);
  if (action === "prepare-replace") {
    const parsed = preview.safeParse(answer);
    if (parsed.success) return parsed.data;
  } else {
    const parsed = change.safeParse(answer);
    const expected = { bind: "bound", replace: "replaced", unbind: "unbound" } as const;
    if (
      parsed.success &&
      parsed.data.botId === botId &&
      parsed.data.result === expected[action] &&
      parsed.data.version === body.expectedVersion + 1 &&
      (parsed.data.bindingId === null) === (action === "unbind")
    )
      return parsed.data;
  }
  throw new Error(t`操作结果尚未核实，请重新读取绑定。`);
}
