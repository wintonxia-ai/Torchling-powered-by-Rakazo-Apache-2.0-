import { Button } from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { z } from "zod";
import { TorchlingModal } from "../../components/TorchlingModal";
import { FailureNotice } from "./FailureNotice";
import { announce, currentGrant } from "./transport";
export const cards = z.array(
  z.object({
    eventId: z.uuid(),
    actor: z.string(),
    at: z.string(),
    target: z.string(),
    before: z.string().nullish(),
    after: z.string().nullish(),
    versionText: z.string().optional(),
    change: z.string(),
    difference: z.string().nullish(),
  }),
);
export type Audit = z.infer<typeof cards>[number];
const diffs: Record<string, string> = {
  evo_create_ai_org: "新建组织",
  evo_org_charter: "调整组织纲领",
  evo_enterprise_standard: "企业规范变更",
  evo_workflow: "工作流变更",
  evo_skill: "技能与挂载变更",
  evo_member_bot: "组织成员变更",
  evo_position: "岗位六栏变更",
  add: "新增成员",
  attach: "加入已有成员",
  remove: "移除成员，停止后续派工",
  assign: "调整岗位和职责",
  link: "关联外部成员",
  charter: "更新纲领，后续审查使用新版本",
};
// permitted_diff can contain a legacy audit envelope. Keep it out of
// the result copy, including for older events and unknown evolution kinds.
const confirmed: Record<string, string> = {
  evo_create_ai_org: "组织已建成，专属空间与首任负责人已就绪。",
  evo_org_charter: "组织纲领已更新。后续意图审查将使用新版纲领。",
  evo_enterprise_standard: "企业规范变更已生效。后续意图审查按当前启用状态执行。",
  evo_workflow: "工作流已生效。新任务按最新流程执行，在途任务继续沿用原版本。",
  evo_skill: "技能变更已生效。下轮对话将按已确认的可用范围读取技能。",
  evo_member_bot: "成员已加入组织。可在组织页查看其职责和协作权限。",
  evo_position: "岗位六栏已更新。下轮对话将使用新版岗位要求。",
};
function humanLabel(value: string) {
  return /\p{Script=Han}/u.test(value) && !/[{}_[\]]|[a-z]+[A-Z]|[a-z]+:/u.test(value) ? value : "";
}
export function AuditCard({
  card,
  children,
  rejected,
}: {
  card: Audit;
  children?: ReactNode;
  rejected?: boolean;
}) {
  const governance = ["evo_create_ai_org", "evo_org_charter", "evo_enterprise_standard"].includes(
    card.change,
  );
  const target = governance ? humanLabel(card.target) : card.target;
  const actor = governance ? humanLabel(card.actor) || "负责人" : card.actor;
  const at = Number.isFinite(Date.parse(card.at))
    ? " 于 " + new Date(card.at).toLocaleString("zh-CN")
    : "";
  const result = card.change.startsWith("evo_")
    ? rejected
      ? null
      : (confirmed[card.change] ?? "组织变更已生效。")
    : card.difference;
  return (
    <article
      className="min-w-0 rounded-xl border bg-card p-3 wrap-anywhere text-body-sm"
      aria-label="组织变更记录"
    >
      <strong>
        {target && target + "　"}
        {diffs[card.change] ?? "组织变更"}
      </strong>
      <p>
        {actor}
        {at} {rejected ? "拒绝" : "确认"}
      </p>
      {(!governance || rejected) && (
        <p>
          {rejected ? (
            "未执行变更。"
          ) : (
            <>
              依据负责人的本人确认
              {card.change.startsWith("evo_") ? (
                card.versionText ? (
                  "，" + card.versionText
                ) : (
                  "。"
                )
              ) : (
                <>
                  ，版本 {card.before} → {card.after}
                </>
              )}
            </>
          )}
        </p>
      )}
      {result && <p className="whitespace-pre-wrap break-words py-2">{result}</p>}
      {children && <div className="my-2 flex flex-wrap items-center gap-3">{children}</div>}
      <details>
        <summary className="cursor-pointer py-2.5">审计详情</summary>记录编号 {card.eventId}
      </details>
    </article>
  );
}
const preview = z.object({
  revision: z.number(),
  memberRevision: z.number(),
  digest: z.string(),
  summary: z.string(),
  name: z.string(),
});
export function ConfirmHere({
  team,
  space,
  kind,
  id,
}: {
  team: string;
  space: string;
  kind: "member" | "charter";
  id: string;
}) {
  const opener = useRef<HTMLButtonElement>(null);
  const [plan, set] = useState<z.infer<typeof preview>>();
  const [busy, wait] = useState(false),
    [error, fail] = useState(false),
    [saved, done] = useState(false);
  const client = useQueryClient();
  async function submit() {
    const signal = currentGrant();
    wait(true);
    fail(false);
    const base = "/api/v1/torchling/stage-a/org-changes/" + encodeURIComponent(id) + "/confirm";
    try {
      const r = await fetch(plan ? base : base + "?" + new URLSearchParams({ team, kind }), {
        method: plan ? "POST" : "GET",
        signal,
        redirect: "error",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "x-rakazo-space-id": space, "content-type": "application/json" },
        body: plan
          ? JSON.stringify({
              team,
              kind,
              digest: plan.digest,
              revision: plan.revision,
              memberRevision: plan.memberRevision,
              confirm: true,
              requestId: crypto.randomUUID(),
            })
          : undefined,
      });
      if (r.status === 403) {
        announce("revoked");
        set(undefined);
        return;
      }
      if (!r.ok) throw Error();
      const data = await r.json();
      signal.throwIfAborted();
      if (!plan) set(preview.parse(data));
      else {
        z.object({ eventId: z.uuid() }).parse(data);
        set(undefined);
        done(true);
        for (const queryKey of [
          ["ai-organizations"],
          ["ai-member-inbox"],
          ["torchling", "position-settings"],
        ])
          void client.invalidateQueries({ queryKey });
      }
    } catch {
      set(undefined);
      fail(true);
    } finally {
      wait(false);
    }
  }
  if (saved) return <p role="status">已生效，变更记录保存在负责人会话中。</p>;
  return (
    <>
      <Button ref={opener} size="sm" disabled={busy} onClick={() => void submit()}>
        核对并确认
      </Button>
      {error && <FailureNotice reason="unknown" />}
      {plan && (
        <TorchlingModal
          size="md"
          returnFocus={opener}
          title={
            <span className="inline-flex gap-2">
              <span>确认变更</span>
              <span className="text-muted-foreground">{plan.name}</span>
            </span>
          }
          busy={busy}
          onClose={() => set(undefined)}
          footer={
            <>
              <Button disabled={busy} variant="outline" onClick={() => set(undefined)}>
                取消
              </Button>
              <Button disabled={busy} onClick={() => void submit()}>
                确认生效
              </Button>
            </>
          }
        >
          <p className="whitespace-pre-wrap break-words">{plan.summary}</p>
          <p className="mt-3">
            {kind === "charter"
              ? "后续审查和例行增量使用新纲领。"
              : "受影响的岗位和成员权限将重新核定。"}
            确认后会在负责人会话保留记录。
          </p>
        </TorchlingModal>
      )}
    </>
  );
}
