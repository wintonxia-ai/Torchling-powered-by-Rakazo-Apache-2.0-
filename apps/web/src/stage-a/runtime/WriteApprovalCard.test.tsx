// @vitest-environment jsdom
import type { WriteApproval } from "@rakazo/contracts/stage-a";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { WriteApprovalCard } from "./WriteApprovalCard";

const id = "00000000-0000-4000-8000-000000000001",
  digest = "a".repeat(64);
const card: WriteApproval = {
  approvalId: id,
  commandId: "c",
  runId: "r",
  rpcId: "rpc",
  fence: "1",
  policyEpoch: "2",
  policyDigest: digest,
  isolationDigest: digest,
  scopeDigest: digest,
  worktreeRef: digest,
  effect: {
    action: "file",
    approvalId: id,
    operationId: id,
    target: { id, rev: "1", digest },
    contentDigest: "b".repeat(64),
    reversible: false,
    count: 1,
    bytes: 120,
  },
  mode: "approve_writes",
  decision: "pending",
  risk: "irreversible",
  review: "ask",
  change: { added: 2, removed: 1 },
  expiresAt: new Date(Date.now() + 60000).toISOString(),
};
it("displays nine fields and prevents repeated approvals", async () => {
  const el = document.createElement("div"),
    root = createRoot(el),
    decide = vi.fn(async () => {});
  try {
    await act(async () => root.render(<WriteApprovalCard card={card} decide={decide} />));
    expect(el.querySelectorAll("dt")).toHaveLength(9);
    for (const text of [
      id,
      digest,
      card.effect.contentDigest,
      "120 字节",
      "新增 2 行，删除 1 行",
      "不可撤回",
      "第 2 代",
    ])
      expect(el.textContent).toContain(text);
    const allow = el.querySelectorAll("button")[1]!;
    await act(async () => {
      allow.click();
      allow.click();
    });
    expect(decide).toHaveBeenCalledOnce();
    expect(decide).toHaveBeenCalledWith("allow", expect.anything());
    expect(el.textContent).toContain("已允许一次");
  } finally {
    await act(async () => root.unmount());
  }
});
it("removes both decisions on expiry", async () => {
  const el = document.createElement("div"),
    root = createRoot(el);
  vi.useFakeTimers();
  try {
    await act(async () =>
      root.render(
        <WriteApprovalCard
          card={{ ...card, expiresAt: new Date(Date.now() + 500).toISOString() }}
          decide={vi.fn()}
        />,
      ),
    );
    await act(async () => {
      vi.advanceTimersByTime(501);
    });
    expect(el.textContent).toContain("已过期");
    expect(el.querySelector("button")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});
