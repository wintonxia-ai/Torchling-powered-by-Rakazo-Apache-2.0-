import { t } from "@lingui/core/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { z } from "zod";
import { Notice } from "../../components/Notice";
import { useSave } from "../../lib/query/query";
import { selectedSpaceId } from "../../lib/query/rpc";
import { useBoundSpaceId } from "../../lib/query/space-rpc";

const confirmation = z.object({
  leader: z.string().trim().min(1),
  summary: z.string().trim().min(1),
  command: z.string(),
  expiresAt: z.iso.datetime({ offset: true }).nullish(),
});
export type PendingWorkflow = z.infer<typeof confirmation>;
const commands: Record<string, string> = {
  publish: "确认发布工作流",
  start: "确认启动工作流",
  bind_routine: "确认绑定例行任务工作流",
};

export function readConfirmation(
  status: number,
  value: unknown,
  action: string,
): PendingWorkflow | null {
  if (status !== 409 || !Object.hasOwn(commands, action)) return null;
  const parsed = confirmation.safeParse(value);
  if (!parsed.success) return null;
  const [verb, id, ...extra] = parsed.data.command.split(" ");
  return verb === commands[action] && !extra.length && z.uuid().safeParse(id).success
    ? parsed.data
    : null;
}

export function WorkflowConfirmation({
  pending,
  dismiss,
}: {
  pending: PendingWorkflow;
  dismiss: () => void;
}) {
  const navigate = useNavigate();
  const bound = useBoundSpaceId();
  const space = bound === undefined ? selectedSpaceId() : bound;
  const [hint, show] = useState("");
  const deadline = pending.expiresAt ? Date.parse(pending.expiresAt) : null;
  const [now, setNow] = useState(Date.now);
  const expired = deadline !== null && now >= deadline;
  useTimeout(
    () => setNow(Date.now()),
    deadline === null || expired ? null : Math.min(deadline - now, 2_147_483_647),
    deadline,
  );
  function active() {
    const current = Date.now();
    if (deadline === null || current < deadline) return true;
    // A suspended tab may receive a click or RPC result before its timer fires.
    setNow(current);
    return false;
  }
  const open = useSave<void, string>({
    save: async (_, rpc) => {
      const { current, spaces } = await rpc.spaces.list();
      const leader = spaces.find((s) => s.id === space)?.aiLeaderBotId;
      if (
        !space ||
        current.id !== space ||
        !leader ||
        !current.bots.some(
          (b) => b.id === leader && b.spaceId === space && b.name === pending.leader,
        )
      )
        throw Error(t`负责人信息已变化，请重新申请确认。`);
      return `/app/${encodeURIComponent(leader)}?spaceId=${encodeURIComponent(space)}`;
    },
    failed: t`无法核实当前负责人，请重试。`,
    onSaved: (url) => {
      if (active()) return navigate(url);
    },
  });
  return (
    <section className="my-3 space-y-2 rounded-xl border p-4 text-body-sm" aria-live="polite">
      <SectionHeading as="h4">{pending.summary}</SectionHeading>
      {expired ? (
        <Notice tone="warning">{t`确认已过期，请收起指令，核对版本后重新申请。`}</Notice>
      ) : (
        <>
          <p>{t`尚未执行。请核对版本，向负责人「${pending.leader}」单独发送下方指令。`}</p>
          {deadline === null ? (
            <p>{t`有效期由服务端校验。如已过期，请收起指令后重新申请。`}</p>
          ) : (
            <p>{t`截止时间　${new Date(deadline).toLocaleString()}`}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <code className="select-all break-all rounded-lg bg-muted p-2">{pending.command}</code>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                if (!active()) return;
                try {
                  await navigator.clipboard.writeText(pending.command);
                  show(t`已复制，尚未执行`);
                } catch {
                  show(t`请选中并复制指令`);
                }
              }}
            >
              {t`复制确认指令`}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={open.pending || !space}
              onClick={() => {
                if (active()) open.run();
              }}
            >{t`进入负责人会话`}</Button>
            {hint && <span>{hint}</span>}
          </div>
          {open.error && (
            <Notice tone="error">{t`无法核实当前负责人，请重新读取组织信息。`}</Notice>
          )}
        </>
      )}
      <Button
        size="xs"
        variant="ghost"
        disabled={!expired && open.pending}
        onClick={dismiss}
      >{t`收起指令`}</Button>
    </section>
  );
}
