import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { useRef } from "react";
import { recheckSessionOnUnauthorized } from "../../../../lib/query/rpc";
import type { ScheduleFeed, WorkBlock } from "../model";

export const workScheduleKey = ["torchling", "work-schedule"] as const;
export function displayText(text?: string | null) {
  return (typeof text === "string" ? text : "").replace(
    /[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|[a-f0-9]{40,}|(?:run|attempt|trace|dispatch|receipt|artifact|binding|node|thread|evt|event|work|plan|step|blk)_[a-z0-9_.:-]+/gi,
    "〔内部记录〕",
  );
}
export function displayCode(code?: string) {
  return code && /^[GT]-\d{3,}$/.test(code) ? code : "";
}
export class WaveError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function assertSpace(space: string) {
  if (!space || /[,\s]/u.test(space)) throw new WaveError(400, "请选择一个有效空间。");
}
// Never use the shell's current space as a fallback for an object mutation.
export async function waveRequest<T>(
  path: string,
  space?: string,
  body?: object,
  signal?: AbortSignal,
  idempotencyKey?: string,
): Promise<T> {
  if (space !== undefined || body) assertSpace(space ?? "");
  if (body && "spaceId" in body && body.spaceId !== space)
    throw new WaveError(400, "空间不一致，请重新选择。");
  const limit = deadlineSignal(20000, signal);
  const res = await fetch(`/api/torchling/${path}`, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
    signal: limit,
    headers: {
      ...(space ? { "x-rakazo-space-id": space } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
      ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) recheckSessionOnUnauthorized(401);
  if ([401, 403, 404].includes(res.status))
    throw new WaveError(res.status, "访问权限已变化，请重新选择空间或对象。");
  const result = await readBoundedJsonResponse<
    T & { ok?: boolean; code?: string; reason?: string }
  >(res, 4 * 1024 * 1024, limit);
  if (!res.ok || !result || result.ok === false) {
    const reason = result?.reason ?? "";
    const messages: Record<string, string> = {
      MAILBOX_UNAVAILABLE: "企业邮箱尚未开通，未发送邀请。日程已保留在本地。",
      MAIL_NOT_CONFIGURED: "未配置企业邮件服务，仅保留本地日程。",
      INVITE_PENDING: "请先在邮件邀请中核实待确认的投递结果。",
      INVITE_CONFLICT: "邀请内容或版本已变更，请重新预览。",
      INVITE_UNAVAILABLE: "暂时无法核实邀请，请稍后刷新。",
      INVALID_INVITATION: "请检查收件人和日程。",
      DST_NONEXISTENT_LOCAL_TIME: "当地没有这个时刻，请重新选择。",
      DST_AMBIGUOUS_LOCAL_TIME: "当地时间重复，请明确选择时差。",
      STALE_ATTEMPT_RECOVERY_FORBIDDEN: "轮次已切换，历史现场只可查看。",
      GOAL_COMPLETION_PRECONDITION_FAILED: reason.includes("evidence")
        ? "证据已被撤回或替换，请重新核验。"
        : reason.includes("task")
          ? "必需任务或验收批次已变化。"
          : reason.includes("decision")
            ? "核验决定已变化，请重新核对。"
            : "条件或目标版本已变化，请重新核对。",
    };
    throw new WaveError(
      res.status,
      messages[result?.code ?? ""] ??
        (res.status === 409 ? "版本或影响已变化，请重新核对。" : "操作未完成，请核对内容后重试。"),
    );
  }
  return result;
}

// Bind a retry to the same payload, including its source revisions and actor scope.
export function useRequestId() {
  const last = useRef<{ key: string; id: string } | null>(null);
  return (payload: unknown) => {
    const key = JSON.stringify(payload);
    if (last.current?.key !== key) last.current = { key, id: crypto.randomUUID() };
    return last.current.id;
  };
}

export async function fetchWorkItems(
  uid: string,
  from: string | undefined,
  to: string | undefined,
  viewerTz: string,
  signal: AbortSignal,
  spaceId: string,
) {
  const data = await waveRequest<ScheduleFeed>(
    `schedule/work-items?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), viewerTz })}`,
    spaceId,
    undefined,
    signal,
  );
  if (
    !data.layers ||
    data.ok !== true ||
    (data.uid && data.uid !== uid) ||
    data.viewerTz !== viewerTz ||
    data.googleCalendarDependency === true
  )
    throw new WaveError(403, "工作日程不可用，请重新选择空间。");
  return data;
}

export type ProposedDate =
  | { dueLocalDate: string | null; dueSpaceTz: string | null }
  | { plannedLocalDate: string; spaceTz: string }
  | { execStartUtc: string; execEndUtc: string; execTz: string };
export type MoveChoice = "move_no_risk" | "move_with_risk" | "goal_due_confirmed";
export type Preview = {
  previewToken: string;
  signedPayload: {
    objectType: string;
    objectId: string;
    spaceId: string;
    fieldKind: string;
    baseDateVersion: number;
    after: ProposedDate;
    riskLevel: string;
    impacts?: { summary: string }[];
    previewExpiresAt: string;
  };
  riskSummary?: string;
  impacts?: { summary: string }[];
  choices?: { id: string }[];
};

export function impactSummaries(p: Preview) {
  return (p.impacts?.length ? p.impacts : (p.signedPayload.impacts ?? []))
    .map((i) => displayText(i.summary))
    .filter(Boolean);
}
export async function previewMove(item: WorkBlock, after: ProposedDate, signal: AbortSignal) {
  const { objectType, objectId, fieldKind, dateVersion: baseDateVersion, spaceId } = item;
  if (!item.canReschedule) throw new WaveError(403, "当前仅可查看。");
  const preview = await waveRequest<Preview>(
    "reschedules/preview",
    spaceId,
    { objectType, objectId, fieldKind, baseDateVersion, after },
    signal,
  );
  const p = preview.signedPayload;
  if (
    !preview.previewToken ||
    !p ||
    p.spaceId !== spaceId ||
    p.objectId !== objectId ||
    p.objectType !== objectType ||
    p.fieldKind !== fieldKind ||
    p.baseDateVersion !== baseDateVersion ||
    !p.after ||
    Object.entries(after).some(([k, v]) => Reflect.get(p.after, k) !== v) ||
    !(Date.parse(p.previewExpiresAt) > Date.now())
  )
    throw new WaveError(409, "预演与当前版本不一致，请重新预演。");
  return preview;
}
export function confirmMoves(
  space: string,
  batchRequestId: string,
  items: { preview: Preview; choice: MoveChoice }[],
) {
  if (!items.length) throw new WaveError(400, "请先预演。");
  return waveRequest<{ committedItems: { itemSeq: number; afterDateVersion: number }[] }>(
    "reschedules/confirm",
    space,
    {
      batchRequestId,
      items: items.map(({ preview, choice }, index) => {
        const p = preview.signedPayload;
        const expected =
          p.fieldKind === "goal_due"
            ? "goal_due_confirmed"
            : p.riskLevel === "none"
              ? "move_no_risk"
              : "move_with_risk";
        if (
          p.spaceId !== space ||
          choice !== expected ||
          !(Date.parse(p.previewExpiresAt) > Date.now())
        )
          throw new WaveError(409, "预演已失效，请重新预演。");
        return { itemSeq: index + 1, previewToken: preview.previewToken, choice };
      }),
    },
  );
}
