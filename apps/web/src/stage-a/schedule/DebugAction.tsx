import { Button, DropdownMenuItem, Input, SectionHeading } from "@rakazo/ui-web";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Notice } from "../../components/Notice";
import { DebugLookupError, getDebug, useDebugAccess } from "./debug-session";
import { PositionDebugModal } from "./PositionDebugModal";

type Location = { turnId: string; replyId: string; spaceId?: string };
export type ReplyDebugAction = Location & { action: "positionDebug" };
function locationOf(result: unknown, id: string, space?: string): Location | null {
  if (
    !result ||
    typeof result !== "object" ||
    !("turnId" in result) ||
    typeof result.turnId !== "string" ||
    !result.turnId ||
    !("replyId" in result) ||
    typeof result.replyId !== "string" ||
    !result.replyId ||
    ("lookupId" in result ? result.lookupId !== id : result.replyId !== id)
  )
    return null;
  const spaceId = "spaceId" in result ? result.spaceId : space;
  if (
    spaceId !== undefined &&
    (typeof spaceId !== "string" || !spaceId || (space && space !== spaceId))
  )
    return null;
  return { turnId: result.turnId, replyId: result.replyId, ...(spaceId ? { spaceId } : {}) };
}
export async function readReplyAction(
  replyId: string,
  signal: AbortSignal,
  spaceId?: string,
  runId?: string,
): Promise<ReplyDebugAction | null> {
  try {
    const result = await getDebug(
      `/replies/${encodeURIComponent(replyId)}/action`,
      signal,
      spaceId,
    );
    const location = locationOf(result, replyId, spaceId);
    if (
      location &&
      (!runId || location.turnId === runId) &&
      result &&
      typeof result === "object" &&
      "action" in result &&
      result.action === "positionDebug"
    )
      return { ...location, action: "positionDebug" };
  } catch {
    /* Absence of a current grant hides the action. */
  }
  return null;
}
export type DebugSelection = { action: ReplyDebugAction; generation: number };
export const DebugMenuContext = createContext<((selection: DebugSelection) => void) | null>(null);

export function DebugSnapshot({
  selection,
  onClose,
}: {
  selection: DebugSelection;
  onClose: () => void;
}) {
  const generation = useDebugAccess();
  const { turnId, replyId, spaceId } = selection.action;
  return generation === selection.generation ? (
    <PositionDebugModal
      turnId={turnId}
      spaceId={spaceId}
      entry="bubble"
      replyId={replyId}
      onClose={onClose}
    />
  ) : null;
}

export function DebugAction({
  action,
  replyId,
}: {
  action?: ReplyDebugAction | null;
  replyId: string;
}) {
  const generation = useDebugAccess();
  const select = useContext(DebugMenuContext);
  const [opened, setOpened] = useState<DebugSelection | null>(null);
  if (generation === null || action?.action !== "positionDebug" || action.replyId !== replyId)
    return null;
  if (select)
    return (
      <DropdownMenuItem onClick={() => select({ action, generation })}>
        查看本轮调试快照
      </DropdownMenuItem>
    );
  return (
    <>
      <Button variant="ghost" onClick={() => setOpened({ action, generation })}>
        查看本轮调试快照
      </Button>
      {opened?.action === action && (
        <DebugSnapshot selection={opened} onClose={() => setOpened(null)} />
      )}
    </>
  );
}
export function ManagementDebug() {
  const generation = useDebugAccess();
  return generation === null ? null : <Lookup key={generation} />;
}
function Lookup() {
  const [replyId, setReplyId] = useState("");
  const [turn, setTurn] = useState<Location | null>(null);
  const [error, fail] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function open() {
    pending.current?.abort();
    fail("");
    const ctrl = new AbortController();
    pending.current = ctrl;
    try {
      const target = await getDebug(
        `/replies/${encodeURIComponent(replyId.trim())}/turn`,
        ctrl.signal,
      );
      const location = locationOf(target, replyId.trim());
      if (!location) throw Error("Wrong turn");
      if (!ctrl.signal.aborted) setTurn(location);
    } catch (e) {
      if (!ctrl.signal.aborted)
        fail(e instanceof DebugLookupError ? e.message : "调试查询失败，请检查网络后重试。");
    }
  }
  return (
    <section className="space-y-3 pb-4">
      <SectionHeading>岗位注入调试</SectionHeading>
      <div className="flex items-center gap-2">
        <Input
          aria-label="回复 ID"
          placeholder="输入回复 ID 或运行 ID"
          maxLength={256}
          value={replyId}
          onChange={(e) => {
            pending.current?.abort();
            setTurn(null);
            setReplyId(e.target.value);
            fail("");
          }}
        />
        <Button variant="outline" disabled={!replyId.trim()} onClick={() => void open()}>
          查看本轮调试快照
        </Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {turn && <PositionDebugModal entry="management" {...turn} onClose={() => setTurn(null)} />}
    </section>
  );
}
