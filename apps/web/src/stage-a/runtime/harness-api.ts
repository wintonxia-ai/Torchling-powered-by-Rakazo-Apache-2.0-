import type { WriteApproval } from "@rakazo/contracts/stage-a";
import { DigestSchema, isWriteMode } from "@rakazo/contracts/stage-a";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef } from "react";
import { z } from "zod";
import { useQueryUserId } from "../../lib/query/query";
import { recheckSessionOnUnauthorized } from "../../lib/query/rpc";
import { useWorkspaceDirectory } from "../../pages/torchling/connected/data";
import { useLiveRefresh } from "../live/transport";
import type { Catalog, Change, Preview } from "./harness-schemas";
import {
  catalogSchema,
  pairSchema,
  previewSchema,
  probeSchema,
  receiptSchema,
  revokeSchema,
  sameTarget,
  toggleSchema,
} from "./harness-schemas";

const messages: Record<string, string> = {
  UNAUTHORIZED: "请先登录炬灵",
  FORBIDDEN: "当前账号无权管理此电脑或 Bot 的 Harness 绑定",
  NODE_OFFLINE: "目标电脑当前离线，请恢复连接后再绑定",
  NODE_DISABLED: "目标电脑已停用，请先开启启用开关",
  CAPABILITIES_STALE: "该电脑能力信息已过期，请先点击「重新探测」",
  AGENT_NOT_DISPATCHABLE: "该智能体或所选模型、推理强度、权限在目标电脑暂不可用",
  BINDING_IN_USE: "该 Bot 仍有未结束的本机任务，请先停止或核对后再变更绑定",
  VERSION_CONFLICT: "绑定状态已更新，请刷新后重新确认",
  REQUEST_CONFLICT: "请求参数与原预览不一致，请重新预览",
  CONFIRMATION_INVALID: "预览确认已过期或失效，请重新预览",
  PAIR_TOKEN_LIMIT: "当前有效配对码已达 3 个上限，请等待旧码过期后再生成",
  DEVICE_LIMIT_REACHED: "已配对电脑数量已达 10 台上限，请先撤销不再使用的电脑",
  PROBE_TIMEOUT: "远程探测超时，请检查目标电脑运行状态后重试",
};
class Refused extends Error {}
export class Uncertain extends Error {}
const endpoint = "/api/v1/torchling/stage-a/runtime";
async function request<T>(
  home: string,
  signal: AbortSignal,
  path: string,
  schema: z.ZodType<T>,
  body?: object,
): Promise<T> {
  const limit = deadlineSignal(path.endsWith("/probe") ? 20000 : 15000, signal);
  try {
    const response = await fetch(endpoint + path, {
      method: body ? "POST" : "GET",
      cache: "no-store",
      credentials: "include",
      mode: "same-origin",
      redirect: "error",
      signal: limit,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "x-rakazo-space-id": home,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401) {
      recheckSessionOnUnauthorized(401);
      throw new Refused(messages.UNAUTHORIZED);
    }
    if (response.status === 403) throw new Refused(messages.FORBIDDEN);
    if (!response.ok) {
      const reason = response.headers.get("content-type")?.includes("application/json")
        ? await readBoundedJsonResponse<{ code?: string; retryAfterSeconds?: number }>(
            response,
            8192,
            limit,
          )
        : null;
      const message =
        reason?.code && Object.hasOwn(messages, reason.code)
          ? messages[reason.code]
          : "请求未完成，请刷新后重试";
      throw new Refused(
        message +
          (reason?.retryAfterSeconds ? "（" + reason.retryAfterSeconds + " 秒后重试）" : ""),
      );
    }
    const raw = await readBoundedJsonResponse<unknown>(response, 8 * 1024 * 1024, limit);
    signal.throwIfAborted();
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new Refused("无法核实返回的电脑或绑定信息，请刷新目录");
    return parsed.data;
  } catch (e) {
    if (e instanceof Refused) throw e;
    throw new Uncertain("未收到有效回执，请检查连接后重试");
  }
}
type Read = { data?: Catalog; error?: string };
const mismatch = "无法核实当前账号的绑定";
export function useHarnessCenter(expected?: string) {
  const user = useQueryUserId() ?? "";
  const uid = expected ?? user;
  const workspace = useWorkspaceDirectory(user);
  const home =
    uid === user && !workspace.isError && workspace.data?.uid === uid
      ? workspace.data.spaces.find((s) => s.kind === "private")?.id
      : "";
  const client = useQueryClient();
  const key = ["torchling", "harness", uid, home];
  const epoch = useRef(0);
  const requestSeq = useRef(0);
  const query = useQuery({
    queryKey: key,
    enabled: !!home,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }): Promise<Read> => {
      const seq = ++requestSeq.current;
      if (!home) return { error: mismatch };
      try {
        const data = await request(home, signal, "", catalogSchema);
        if (
          signal.aborted ||
          seq !== requestSeq.current ||
          data.uid !== uid ||
          data.homeSpaceId !== home
        )
          return { error: mismatch };
        return { data };
      } catch (e) {
        return { error: e instanceof Refused ? e.message : "无法读取电脑资源，请检查网络后重试" };
      }
    },
  });
  useLayoutEffect(
    () => () => {
      epoch.current++;
      requestSeq.current++;
    },
    [uid, home],
  );
  function clear(error: string) {
    ++epoch.current;
    ++requestSeq.current;
    void client.cancelQueries({ queryKey: key }, { revert: false });
    client.setQueryData<Read>(key, { error });
  }
  function refresh() {
    if (home) void query.refetch();
    else void workspace.refetch();
  }
  useLiveRefresh(refresh, () => clear(mismatch), "execution");
  const data = home && !query.isError ? query.data?.data : undefined;
  const generation = epoch.current;
  async function write<T>(path: string, schema: z.ZodType<T>, body: object, signal: AbortSignal) {
    if (
      !home ||
      !data?.canMutate ||
      !data.runtimeAvailable ||
      generation !== epoch.current ||
      !client.getQueryData<Read>(key)?.data?.canMutate
    )
      throw new Refused(mismatch);
    try {
      const result = await request(home, signal, path, schema, body);
      if (generation !== epoch.current) throw new Refused(mismatch);
      return result;
    } catch (error) {
      if (
        error instanceof Refused &&
        [messages.UNAUTHORIZED, messages.FORBIDDEN].includes(error.message) &&
        generation === epoch.current
      )
        clear(error.message);
      throw error;
    }
  }
  const nodePath = (deviceId: string) => "/nodes/" + encodeURIComponent(deviceId);
  return {
    uid,
    home,
    key,
    data,
    refresh,
    error: !home
      ? workspace.isPending && user === uid
        ? undefined
        : mismatch
      : query.isError
        ? mismatch
        : query.data?.error,
    busy: workspace.isPending || query.isFetching,
    writable: !!data?.canMutate && data.runtimeAvailable,
    approvals: data?.approvals,
    async decide(
      card: WriteApproval,
      digest: string,
      decision: "allow" | "deny",
      signal: AbortSignal,
    ) {
      const body = { approvalId: card.approvalId, digest, decision };
      const result = await write(
        "/approvals/decide",
        z.strictObject({
          approvalId: z.uuid(),
          digest: DigestSchema,
          decision: z.enum(["allow", "deny"]),
        }),
        body,
        signal,
      );
      if (
        result.approvalId !== card.approvalId ||
        result.digest !== digest ||
        result.decision !== decision
      )
        throw new Refused(mismatch);
      refresh();
    },
    async pair(nodeKind: "local" | "remote", label: string, signal: AbortSignal) {
      const ticket = await write("/nodes/pair-token", pairSchema, { nodeKind, label }, signal);
      if (
        ticket.command !== "torchling-runtime pair --server " + window.location.origin ||
        Date.parse(ticket.expiresAt) <= Date.now()
      )
        throw new Refused("配对地址不匹配或配对码已过期，请刷新后重新签发。");
      return ticket;
    },
    async operate(
      op: "toggle" | "revoke" | "probe",
      deviceId: string,
      enabled: boolean,
      signal: AbortSignal,
    ) {
      const path = nodePath(deviceId) + "/" + op;
      const receipt =
        op === "toggle"
          ? await write(path, toggleSchema, { enabled }, signal)
          : op === "probe"
            ? await write(path, probeSchema, {}, signal)
            : await write(path, revokeSchema, { confirmation: true }, signal);
      if (receipt.deviceId !== deviceId) throw new Refused(mismatch);
    },
    async preview(input: Change, signal: AbortSignal) {
      const result = await write("/bindings/preview", previewSchema, input, signal);
      const current = data?.bots.find((b) => b.botId === input.botId);
      if (
        !current ||
        current.revision !== input.expectedRevision ||
        !sameTarget(result.after, input.target) ||
        (isWriteMode(input.target?.permissionMode) &&
          (!result.writeProof || !result.worktreeRef || result.workIds?.length !== 1)) ||
        (input.target?.permissionMode === "full_access" &&
          (!result.fullAccessRef ||
            !result.rootAlias ||
            result.riskVersion !== 1 ||
            result.activeWorkCount !== (result.workIds?.length ?? 0))) ||
        result.action !== (input.target ? (current.binding ? "replace" : "bind") : "unbind") ||
        result.before?.deviceId !== current.binding?.deviceId
      )
        throw new Refused(messages.VERSION_CONFLICT);
      return result;
    },
    async commit(input: Change, preview: Preview, signal: AbortSignal, confirmed = false) {
      const { target, ...other } = input;
      const full = target?.permissionMode === "full_access";
      if (
        full !== confirmed ||
        (isWriteMode(target?.permissionMode) && (!preview.writeProof || !preview.worktreeRef)) ||
        !sameTarget(preview.after, target) ||
        (full && (!preview.fullAccessRef || !preview.rootAlias || preview.riskVersion !== 1))
      )
        throw new Refused(mismatch);
      const receipt = await write(
        target ? "/bindings/commit" : "/bindings/unbind",
        receiptSchema,
        {
          ...other,
          confirmationId: preview.confirmationId,
          ...(target ? { target } : {}),
          ...(full ? { confirmFullAccess: true } : {}),
          ...(isWriteMode(target?.permissionMode) ? { confirmWrite: true } : {}),
        },
        signal,
      );
      if (
        receipt.botId !== input.botId ||
        receipt.revision !== input.expectedRevision + 1 ||
        receipt.result !==
          ({ bind: "bound", replace: "replaced", unbind: "unbound" } as const)[preview.action] ||
        !!target !== !!receipt.bindingId
      )
        throw new Refused(mismatch);
      return receipt;
    },
  };
}
export type Center = ReturnType<typeof useHarnessCenter>;
export function useRequestSignal() {
  const controller = useRef(new AbortController());
  useLayoutEffect(() => {
    controller.current = new AbortController();
    return () => controller.current.abort();
  }, []);
  return () => controller.current.signal;
}
