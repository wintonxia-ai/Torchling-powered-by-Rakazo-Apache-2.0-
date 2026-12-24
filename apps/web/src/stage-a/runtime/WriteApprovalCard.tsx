import type { WriteApproval } from "@rakazo/contracts/stage-a";
import { Button, Card, SectionHeading } from "@rakazo/ui-web";
import { useEffect, useRef, useState } from "react";
import { Notice } from "../../components/Notice";
import { access } from "./harness-schemas";

const review = { pass: "复核通过，仍需本人确认", ask: "请本人核对", error: "复核不可用" };
const risks = {
  file: "文件变更",
  command: "执行命令",
  irreversible: "不可逆变更",
  threshold: "达到授权上限",
};
export function WriteApprovalCard({
  card,
  decide,
}: {
  card: WriteApproval;
  decide: (answer: "allow" | "deny", signal: AbortSignal) => Promise<void>;
}) {
  const { effect: e, change, expiresAt, approvalId } = card;
  const [state, set] = useState<"pending" | "busy" | "allow" | "deny" | "failed">(card.decision);
  const [expired, expire] = useState(() => Date.parse(expiresAt) <= Date.now());
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => expire(true), Math.max(0, Date.parse(expiresAt) - Date.now()));
    return () => {
      clearTimeout(timer);
      current.current?.abort();
    };
  }, [expiresAt]);
  async function submit(answer: "allow" | "deny") {
    if (current.current || state !== "pending" || Date.parse(expiresAt) <= Date.now()) return;
    const controller = new AbortController();
    current.current = controller;
    set("busy");
    try {
      await decide(answer, controller.signal);
      set(answer);
    } catch {
      if (!controller.signal.aborted) set("failed");
    }
  }
  const status =
    state === "allow"
      ? "已允许一次"
      : state === "deny"
        ? "已拒绝"
        : expired
          ? "已过期"
          : state === "busy"
            ? "正在核验"
            : state === "failed"
              ? "结果待核对"
              : "待确认";
  const rows = [
    ["操作", `${e.action === "file" ? "变更文件" : "执行命令"} · ${e.operationId}`],
    ["目标", `${e.target.id} · 版本 ${e.target.rev} · ${e.target.digest}`],
    ["范围与工作树", `${access[card.mode]} · ${card.scopeDigest} · ${card.worktreeRef}`],
    ["数量", `${e.count} 项`],
    ["大小", `${e.bytes} 字节`],
    [
      "内容差异",
      "beforeDigest" in change
        ? `变更前 ${change.beforeDigest} → ${e.contentDigest}`
        : `新增 ${change.added} 行，删除 ${change.removed} 行 · ${e.contentDigest}`,
    ],
    ["可逆性", e.reversible ? "可撤回" : "不可撤回"],
    [
      "策略与复核",
      "第 " +
        card.policyEpoch +
        " 代 · " +
        risks[card.risk] +
        " · " +
        review[card.review] +
        " · " +
        card.policyDigest,
    ],
    ["决定与有效期", `${status} · ${new Date(expiresAt).toLocaleString()} 前有效 · ${approvalId}`],
  ] as const;
  return (
    <Card className="gap-4 p-4">
      <SectionHeading variant="heading">确认本机写入</SectionHeading>
      <dl className="grid gap-2">
        {rows.map(([title, value]) => (
          <div key={title} className="grid gap-1 sm:grid-cols-[8rem_1fr]">
            <dt className="text-muted-foreground">{title}</dt>
            <dd className="min-w-0 break-all">{value}</dd>
          </div>
        ))}
      </dl>
      {state === "failed" && <Notice tone="warning">未能核实审批结果，请刷新目录。</Notice>}
      {state === "pending" && !expired && (
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => submit("deny")}>
            拒绝
          </Button>
          <Button disabled={card.review === "error"} onClick={() => submit("allow")}>
            允许一次
          </Button>
        </div>
      )}
    </Card>
  );
}
