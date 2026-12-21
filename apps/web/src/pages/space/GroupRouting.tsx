import type { Group, MessageBlock } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { Notice } from "../../components/Notice";
import { useSave, useSpaceQueries } from "../../lib/query/query";

export function GroupRouteLabel({
  blocks,
  memberName,
}: {
  blocks: readonly MessageBlock[];
  memberName: (id: string) => string | undefined;
}) {
  const recipients = [
    ...new Set(blocks.flatMap((block) => (block.kind === "handoff" ? [block.toBotId] : []))),
  ];
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-caption font-normal text-muted-foreground">
      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5">AI 发送</span>
      {recipients.length > 0 && (
        <span className="truncate">
          → {recipients.map((id) => memberName(id) ?? "群成员").join("、")}
        </span>
      )}
    </span>
  );
}

export function GroupPauseBar({ group }: { group: Pick<Group, "id" | "pauseState"> }) {
  const queries = useSpaceQueries();
  const resume = useSave<void>({
    save: (_, rpc) => rpc.groups.resumePause({ groupId: group.id }),
    stale: [
      queries.groups.get.key({ input: { groupId: group.id } }),
      queries.groups.list.key(),
      queries.spaces.list.key(),
    ],
    failed: "未能恢复群聊，请重试",
  });
  if (!group.pauseState) return null;
  return (
    <Notice tone="warning" className="mx-3 mb-2 items-center">
      群内协作连续 {group.pauseState.stagnationCount} 轮没有新进展，已自动暂停。
      <Button
        className="ms-2"
        variant="outline"
        size="sm"
        disabled={resume.pending}
        onClick={() => resume.run()}
      >
        {resume.pending ? "正在恢复…" : "恢复继续"}
      </Button>
    </Notice>
  );
}
