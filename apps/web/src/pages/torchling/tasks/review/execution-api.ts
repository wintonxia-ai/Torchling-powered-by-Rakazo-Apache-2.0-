import { localJson } from "../../devices/local-orca-api";

type Pin = { routeId: string; generation: number; fence: number };
type Grant = {
  grantId: string;
  grantVersion: number;
  rootRef: string;
  displayLabel: string;
  deviceId: string;
  device: string;
  bindingId: string;
  bindingVersion: number;
  target: string;
  expiresAt: string;
};

import type { Bound } from "../../devices/useBinding";
export type View = {
  harness?: Bound | null;
  leadBotId?: string;
  leadBotName?: string;
  blocked?: string | null;
  workId: string;
  revision: number;
  workState: string;
  attemptId: string | null;
  route: (Pin & { state: string; path: string }) | null;
  grants: Grant[];
  receipts: { harness?: Bound; eventSeq: number; kind: string; at: string }[];
  outbox: {
    dispatchState: string;
    localRunId: string | null;
    orcaSessionId: string | null;
    artifacts: Array<{
      path: string;
      change: "added" | "modified" | "deleted";
      sha256: string;
      bytes: number;
      previousSha256?: string;
    }>;
    summary: string;
    outputExcerpt: string;
  } | null;
};
export async function execution(
  space: string,
  workId: string,
  revision: number,
  action: "read" | "dispatch" | "sync" | "cancel",
  grant?: Grant,
) {
  const url = `/api/v1/torchling/work/${encodeURIComponent(workId)}/execution`;
  const read = async () => {
    const data = await localJson<View>(space, url);
    if (data.workId !== workId || data.revision !== revision) throw Error("任务已变化，请刷新详情");
    return data;
  };
  if (action === "read") return read();
  const view = await read();
  if (action === "dispatch" && !view.route && grant) {
    const { deviceId, bindingId, bindingVersion } = grant;
    const r = await localJson<Pick<View, "attemptId" | "route">>(space, `${url}/reserve`, {
      expectedRevision: revision,
      requestId: crypto.randomUUID(),
      path: "orca_local",
      deviceId,
      bindingId,
      bindingVersion,
    });
    view.route = r.route;
    view.attemptId = r.attemptId;
  }
  if (!view.attemptId || view.route?.path !== "orca_local" || view.route.state !== "active")
    throw Error("路径不可用");
  const { routeId, generation, fence } = view.route;
  const pin = { expectedRevision: revision, attemptId: view.attemptId, routeId, generation, fence };
  if (action === "dispatch") {
    if (!grant || view.outbox) throw Error("路径已占用或缺少有效授权");
    const { grantId, grantVersion, rootRef } = grant;
    await localJson(space, `${url}/dispatch`, {
      ...pin,
      grantId,
      grantVersion,
      rootRef,
      action: "execute_local",
    });
  } else await localJson(space, `${url}/${action}`, pin);
  return read();
}
