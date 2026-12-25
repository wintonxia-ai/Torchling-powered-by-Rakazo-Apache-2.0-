// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import type { Draft } from "./TeachCard";
import { TeachCard } from "./TeachCard";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../../torchling/permissions/client", () => ({
  api: apiMock,
}));

const sampleDraft: Draft = {
  draftId: "11111111-1111-4111-8111-111111111111",
  revision: 1,
  draft: {
    name: "整理周报",
    playbook: {
      whenToUse: "每周五下午整理本周进展与风险",
      inputs: ["本周任务记录"],
      steps: ["汇总已完成项", "列出风险和下一步"],
      howToCheck: "逐项核对原始记录",
      whatToReturn: "结构化周报摘要",
      approvalBoundaries: "仅使用已授权资料，外发前须审批",
      failureHandling: "资料缺失时停止并说明原因",
    },
  },
};

function findButton(host: HTMLElement, label: string) {
  return [...host.querySelectorAll("button")].find((btn) => btn.textContent?.trim() === label);
}

afterEach(() => {
  apiMock.mockReset();
  vi.unstubAllGlobals();
});

it("YI-EXP-SKILL-SAVE-UI renders enabled preview and confirm-save buttons on a valid 9-field draft and saves via preview + confirm", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const digest = "a".repeat(64);
  apiMock
    .mockResolvedValueOnce({
      revision: 2,
      digest,
      result: {
        output: "只读模拟输出",
        boundaries: sampleDraft.draft.playbook.approvalBoundaries,
        failure: sampleDraft.draft.playbook.failureHandling,
      },
    })
    .mockResolvedValueOnce({ skillId: sampleDraft.draftId, scope: "personal" });

  const saved = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(host);
  try {
    await act(async () => {
      root.render(
        <TeachCard
          base="bots/bot-main"
          value={sampleDraft}
          spaceId="home-space"
          threadId="thread-1"
          close={vi.fn()}
          saved={saved}
        />,
      );
    });
    const previewBtn = findButton(host, "只读试跑");
    const confirmBtn = findButton(host, "确认保存为个人技能");
    expect(previewBtn).toBeTruthy();
    expect(previewBtn?.disabled).toBe(false);
    expect(confirmBtn).toBeTruthy();
    expect(confirmBtn?.disabled).toBe(false);

    await act(async () => {
      confirmBtn!.click();
      await flush();
      await flush();
    });

    expect(apiMock).toHaveBeenCalledTimes(2);
    expect(apiMock).toHaveBeenNthCalledWith(
      1,
      "bots/bot-main/teach-task",
      expect.objectContaining({
        action: "preview",
        captureSource: "chat_teach",
        draftId: sampleDraft.draftId,
        threadId: "thread-1",
        revision: 1,
        sample: sampleDraft.draft.playbook.whenToUse,
      }),
      "POST",
      undefined,
      "home-space",
    );
    expect(apiMock).toHaveBeenNthCalledWith(
      2,
      `bots/bot-main/teach-task/${sampleDraft.draftId}/confirm`,
      { threadId: "thread-1", digest, revision: 2 },
      "POST",
      undefined,
      "home-space",
    );
    expect(saved).toHaveBeenCalledWith("已保存到个人技能库 · 整理周报");
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    host.remove();
  }
});

it("allows read-only preview first and confirms without re-running preview", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const digest = "b".repeat(64);
  apiMock
    .mockResolvedValueOnce({
      revision: 2,
      digest,
      result: {
        output: "模拟周报输出",
        boundaries: sampleDraft.draft.playbook.approvalBoundaries,
        failure: sampleDraft.draft.playbook.failureHandling,
      },
    })
    .mockResolvedValueOnce({ skillId: sampleDraft.draftId, scope: "personal" });

  const saved = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(host);
  try {
    await act(async () => {
      root.render(
        <TeachCard
          base="bots/bot-main"
          value={sampleDraft}
          spaceId="home-space"
          threadId="thread-1"
          close={vi.fn()}
          saved={saved}
        />,
      );
    });
    const sampleBox = document.getElementById(
      `${sampleDraft.draftId}-sample`,
    ) as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(sampleBox, "本周完成 3 项交付");
      sampleBox.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      findButton(host, "只读试跑")!.click();
      await flush();
      await flush();
    });
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("模拟预览，未执行操作");
    expect(host.textContent).toContain("本周完成 3 项交付");

    await act(async () => {
      findButton(host, "确认保存为个人技能")!.click();
      await flush();
      await flush();
    });
    expect(apiMock).toHaveBeenCalledTimes(2);
    expect(apiMock).toHaveBeenNthCalledWith(
      2,
      `bots/bot-main/teach-task/${sampleDraft.draftId}/confirm`,
      { threadId: "thread-1", digest, revision: 2 },
      "POST",
      undefined,
      "home-space",
    );
    expect(saved).toHaveBeenCalledWith("已保存到个人技能库 · 整理周报");
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    host.remove();
  }
});

it("keeps action buttons enabled with trailing blank lines in steps and disables when name is empty", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(host);
  try {
    await act(async () => {
      root.render(
        <TeachCard
          base="bots/bot-main"
          value={{
            ...sampleDraft,
            draft: {
              ...sampleDraft.draft,
              playbook: {
                ...sampleDraft.draft.playbook,
                steps: ["第一步", "第二步", ""],
              },
            },
          }}
          spaceId="home-space"
          threadId="thread-1"
          close={vi.fn()}
          saved={vi.fn()}
        />,
      );
    });
    expect(findButton(host, "确认保存为个人技能")?.disabled).toBe(false);

    const nameInput = document.getElementById(`${sampleDraft.draftId}-name`) as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(nameInput, "   ");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(findButton(host, "只读试跑")?.disabled).toBe(true);
    expect(findButton(host, "确认保存为个人技能")?.disabled).toBe(true);
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    host.remove();
  }
});
