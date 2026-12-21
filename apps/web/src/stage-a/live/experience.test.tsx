import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AuditCard } from "./AuditCard";
import { FailureNotice } from "./FailureNotice";
import { Outcome } from "./RecallAction";
import { LiveSlot } from "./slots";

it("offers retry only for a safe read", () => {
  for (const reason of ["access", "unknown", "config", "read"] as const) {
    const html = renderToStaticMarkup(<FailureNotice reason={reason} retry={() => {}} />);
    expect(html.includes("<button")).toBe(reason === "read");
    expect(html).not.toContain("没有改动");
  }
});
it("keeps the audit card read only with escaped text", () => {
  const html = renderToStaticMarkup(
    <AuditCard
      card={{
        target: "<script>团队</script>",
        actor: "负责人",
        at: "2026-12-16T10:00:00Z",
        change: "assign",
        before: "4",
        after: "5",
        eventId: "event",
      }}
    />,
  );
  expect(html).not.toMatch(/<script>|<button|撤回/);
  expect(html).toContain("4 → 5");
});
it("hides missing integrations", () =>
  expect(renderToStaticMarkup(<LiveSlot name="DebugAction" objectId="r" />)).toBe(""));
it("shows unknown and retained receipts together", () => {
  const html = renderToStaticMarkup(
    <Outcome
      state={{
        state: "reconciling",
        pendingRuns: ["a"],
        stoppedBranches: [],
        dispositionId: "d",
        receipts: [{ id: "mail:1", digest: "f".repeat(64), rev: "1" }],
      }}
    />,
  );
  expect(html).toContain("邮件已送达，无法撤回。");
  expect(html).toContain("已暂停后续操作");
});

import { LiveSlots } from "./slots";

it("uses authorized props for review, debug and device slot rendering", () => {
  const html = renderToStaticMarkup(
    <LiveSlots.Provider
      value={{
        ReviewSummary: ({ review }) => <span>{review?.status}</span>,
        review: (id) => ({ review: { status: "已审查" + id, conditions: [] } }),
        DebugAction: ({ replyId, action }) => (
          <span>
            {replyId}/{action?.turnId}
          </span>
        ),
        debug: (id) => ({ replyId: id, turnId: "本轮", action: "positionDebug" }),
        NativeBindingSlot: ({ botId, provider }) => (
          <span>
            {botId}/{provider.bindings.size}
          </span>
        ),
        native: () => ({ bindings: new Map(), manage: () => {} }),
      }}
    >
      <LiveSlot name="ReviewSummary" objectId="单" />
      <LiveSlot name="DebugAction" objectId="回复" />
      <LiveSlot name="NativeBindingSlot" objectId="助手" />
    </LiveSlots.Provider>,
  );
  for (const s of ["已审查单", "回复/本轮", "助手/0"]) expect(html).toContain(s);
});
it("renders permitted field changes without treating them as markup", () => {
  const html = renderToStaticMarkup(
    <AuditCard
      card={{
        target: "组",
        actor: "人",
        at: "2026-12-16T08:00:00Z",
        eventId: "e",
        change: "assign",
        before: "1",
        after: "2",
        difference: "ROLE-001 → ROLE-002 <script>",
      }}
    />,
  );
  expect(html).toContain("ROLE-001 → ROLE-002 &lt;script&gt;");
});

it.each([
  ["evo_workflow", "工作流已生效"],
  ["evo_skill", "技能变更已生效"],
  ["evo_member_bot", "成员已加入组织"],
  ["evo_position", "岗位六栏已更新"],
] as const)("renders %s receipt text without its private audit envelope", (change, summary) => {
  const card = {
    eventId: "event",
    at: "2026-12-18T00:00:00Z",
    target: "交付组",
    actor: "负责人",
    change,
    before: "1",
    after: "2",
    difference: JSON.stringify({
      proposalId: "id",
      kind: change,
      baseRevision: 1,
      diffDigest: "hash",
      requiresScopeExpansion: false,
    }),
  };
  const html = renderToStaticMarkup(
    <AuditCard card={card}>
      <button type="button">查看差异</button>
    </AuditCard>,
  );
  expect(html).toContain(summary);
  expect(html).toContain("查看差异");
  expect(html).not.toMatch(/[{}]|proposalId|baseRevision|kind|diffDigest|requiresScopeExpansion/);
  expect(renderToStaticMarkup(<AuditCard card={card} rejected />)).not.toContain(summary);
});

it.each([
  ["evo_workflow", "流程版本 2 → 3（物理版本 6 → 8）"],
  ["evo_skill", "技能版本 第 2 版 · bbbbbbbbbbbb → 第 3 版 · aaaaaaaaaaaa"],
  ["evo_member_bot", "组织修订 3 → 4"],
  ["evo_position", "岗位修订 2 → 3"],
])("shows only the verified %s version, never old team counters", (change, versionText) => {
  const card = {
    change: change!,
    eventId: "id",
    at: "2026-12-18",
    target: "研发",
    actor: "负责人",
    before: "1",
    after: "2",
    difference: "{kind: internal}",
  };
  const old = renderToStaticMarkup(<AuditCard card={card} />);
  expect(old).not.toMatch(/版本 1|修订 1|kind|→/);
  const html = renderToStaticMarkup(<AuditCard card={{ ...card, versionText }} />);
  expect(html).toContain(versionText);
  expect(html).not.toMatch(/版本 1|修订 1|kind/);
});
