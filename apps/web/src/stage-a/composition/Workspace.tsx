import { Button } from "@rakazo/ui-web";
import type { ComponentProps, ReactNode } from "react";
import { createContext, useContext, useEffect, useState } from "react";
import { Notice } from "../../components/Notice";
import { ReviewSummary } from "../intent/ReviewSummary";
import { LiveWorkspace } from "../live/LiveWorkspace";
import type { ModeProps, ReviewProps, Slots } from "../live/slots";
import { LiveSlot, LiveSlots } from "../live/slots";
import type { ReplyDebugAction } from "../schedule/DebugAction";
import { DebugAction, readReplyAction } from "../schedule/DebugAction";
import { useDebugAccess } from "../schedule/debug-session";
import { ModeEditor } from "../schedule/ModeEditor";

type RemoteMode = Omit<ModeProps, "onChange"> & { revision: string };
const root = "/api/v1/torchling/stage-a/";
export const views = { ReviewSummary, ModeEditor, DebugAction };
function Menu({
  replyId,
  space,
  runId,
  inMenu,
}: {
  replyId: string;
  space: string;
  runId?: string;
  inMenu?: boolean;
}) {
  const [opened, set] = useState(!!inMenu);
  const [action, save] = useState<ReplyDebugAction | null>(null);
  const version = useDebugAccess();
  useEffect(() => {
    if (!opened || version === null) return;
    const ac = new AbortController();
    void readReplyAction(replyId, ac.signal, space, runId).then((value) => {
      if (!ac.signal.aborted) save(value);
    });
    return () => ac.abort();
  }, [opened, replyId, version, space, runId]);
  return version === null ? null : (
    <>
      {!inMenu && (
        <Button
          variant="ghost"
          aria-label="回复操作"
          aria-expanded={opened}
          onClick={() => {
            save(null);
            set(!opened);
          }}
        >
          …
        </Button>
      )}
      {opened && action && (
        <LiveSlots.Provider value={{ DebugAction, debug: () => action }}>
          <LiveSlot name="DebugAction" objectId={action.replyId} />
        </LiveSlots.Provider>
      )}
    </>
  );
}
function Projection({
  space,
  name,
  objectId,
}: {
  space: string;
  name: "ModeEditor" | "ReviewSummary";
  objectId: string;
}) {
  const [data, show] = useState<{ mode?: RemoteMode; summary?: ReviewProps }>({});
  const [failure, fail] = useState(false);
  const [reviewStatus, setReviewStatus] = useState("");
  const [attempt, retry] = useState(0);
  const path =
    root + (name === "ModeEditor" ? "modes/" : "reviews/") + encodeURIComponent(objectId);
  const [request] = useState(() => new AbortController());
  useEffect(() => {
    const lifecycle = new AbortController();
    const signal = AbortSignal.any([request.signal, lifecycle.signal]);
    void fetch(path, { signal, cache: "no-store", headers: { "x-rakazo-space-id": space } })
      .then(async (response) => {
        if (!response.ok) {
          if (name === "ModeEditor" || ![403, 404].includes(response.status)) throw Error();
          const reason = response.headers?.get("content-type")?.includes("json")
            ? await response.json()
            : null;
          if (!signal.aborted)
            setReviewStatus(
              response.status === 404
                ? "本工作单暂无单独的审查记录。"
                : reason?.code === "UNVERIFIED_RUNTIME"
                  ? "本机小助手待连接，请先核实连接。"
                  : "当前账号无权查看此工作单的审查记录。",
            );
          return;
        }
        const value = await response.json();
        if (name === "ModeEditor" && !value?.mode) throw Error();
        if (!signal.aborted) {
          show(value);
          if (
            name === "ReviewSummary" &&
            (!value?.summary?.review || value.summary.review.status === "exempt") &&
            !value?.summary?.issue
          )
            setReviewStatus("本工作单暂无单独的审查记录。");
        }
      })
      .catch(() => {
        if (!signal.aborted) fail(true);
      });
    return () => lifecycle.abort();
  }, [name, path, request, space, attempt]);
  const mode = data.mode;
  const value: Slots = {
    ...views,
    review: () => data.summary,
    mode: () =>
      mode && {
        ...mode,
        phase: "phase1",
        onChange: (dims, source) => {
          const signal = request.signal;
          void fetch(path, {
            method: "PUT",
            cache: "no-store",
            signal,
            headers: { "x-rakazo-space-id": space, "content-type": "application/json" },
            body: JSON.stringify({ dims, source, previous: mode.revision }),
          })
            .then(async (response) => {
              if (!response.ok) throw Error();
              const next = await response.json();
              if (!signal.aborted) {
                show(next);
                fail(false);
              }
            })
            .catch(() => {
              if (!signal.aborted) {
                show({});
                fail(true);
              }
            });
        },
      },
  };
  return (
    <LiveSlots.Provider value={value}>
      {reviewStatus && (
        <p role="status" className="my-2 text-body-sm text-muted-foreground">
          {reviewStatus}
        </p>
      )}
      {failure && (
        <Notice tone="error">
          {name === "ModeEditor" ? (
            "无法读取或保存工作模式，请核对权限后重新打开。"
          ) : (
            <>
              审查记录读取失败，请检查网络。
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  fail(false);
                  retry((n) => n + 1);
                }}
              >
                重试
              </Button>
            </>
          )}
        </Notice>
      )}
      <LiveSlot name={name} objectId={objectId} />
    </LiveSlots.Provider>
  );
}
export function StageWorkspace({
  uid,
  space,
  id,
  children,
}: {
  uid: string;
  space: string | null;
  id?: string;
  children: ReactNode;
}) {
  if (!space || !id) return children;
  return (
    <Boundary key={JSON.stringify([uid, space, id])} space={space} id={id}>
      {children}
    </Boundary>
  );
}
const CurrentSpace = createContext<string | null>(null);
function Provide({
  name,
  objectId,
  spaceId,
  runId,
  inMenu,
}: ComponentProps<NonNullable<Slots["Provide"]>>) {
  const current = useContext(CurrentSpace);
  const space = spaceId ?? current;
  if (!space) return null;
  return name === "DebugAction" ? (
    <Menu key={objectId} replyId={objectId} space={space} runId={runId} inMenu={inMenu} />
  ) : (
    <Projection
      key={JSON.stringify([name, objectId])}
      space={space}
      name={name}
      objectId={objectId}
    />
  );
}
const slots: Slots = { ...views, Provide };
function Boundary({ id, space, children }: { id: string; space: string; children: ReactNode }) {
  return (
    <CurrentSpace.Provider value={space}>
      <LiveWorkspace spaceId={space} subscriptionId={id} slots={slots}>
        {children}
      </LiveWorkspace>
    </CurrentSpace.Provider>
  );
}
