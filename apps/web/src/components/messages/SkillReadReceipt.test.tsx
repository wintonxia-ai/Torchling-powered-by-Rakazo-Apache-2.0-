// @vitest-environment jsdom
import type { ThreadMessage } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { announce } from "../../stage-a/live/transport";
import { SkillReadReceipt, SkillReadScope } from "./SkillReadReceipt";

import { detectSpoofedSkillReceipt } from "./skill-receipt-detector";

const first = {
  runId: "run",
  callId: "call",
  skillId: "skill",
  digest: "f".repeat(64),
  success: true,
};
const result = (reads: unknown[], status = 200) => Response.json({ reads }, { status });
const page = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const request = vi.fn<typeof fetch>();
const badge = () => page.querySelector("summary")?.textContent;
function view(runId = first.runId, disabled = false) {
  const bot = {
    id: "bot",
    threadId: "thread",
    spaceId: "space",
    disabledBuiltinTools: disabled ? ["skill_read"] : [],
  };
  const message = {
    role: "bot",
    threadId: "thread",
    runId,
    id: "m",
    blocks: [{ kind: "text", text: "技能读取已验证" }],
  } as ThreadMessage;
  return (
    <SkillReadScope user="actor" bot={bot} thread="thread" messages={[message]}>
      <SkillReadReceipt message={message} />
    </SkillReadScope>
  );
}
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.stubGlobal(
    "fetch",
    request.mockReset().mockImplementation(async () => result([first])),
  );
  document.body.appendChild(page);
  root = createRoot(page);
  await act(async () => root.render(view()));
  expect(badge()).toContain("技能读取已验证");
});
afterEach(async () => {
  await act(async () => root.unmount());
  page.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("expires a silent skill_read disable on the same visible thread and stops polling empty reads", async () => {
  request.mockResolvedValueOnce(result([]));
  await act(async () => vi.advanceTimersByTimeAsync(2001));
  expect(badge()).toBeUndefined();
  expect(page.textContent).toContain("本轮未验证");
  await act(async () => vi.advanceTimersByTimeAsync(10000));
  expect(request).toHaveBeenCalledTimes(2);
});
it.each(["unbind", "upgrade"])(
  "clears on %s before the replacement response and ignores late success",
  async () => {
    const late = deferred<Response>();
    request.mockReturnValueOnce(late.promise);
    await act(async () => announce("refresh"));
    expect(badge()).toBeUndefined();
    expect(page.textContent).not.toContain("技能读取已验证");
    request.mockResolvedValueOnce(result([]));
    await act(async () => announce("refresh"));
    expect(request.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    await act(async () => late.resolve(result([first])));
    expect(badge()).toBeUndefined();
    expect(page.textContent).toContain("本轮未验证");
    const next = { ...first, runId: "new-run", callId: "new-call", digest: "b".repeat(64) };
    request.mockResolvedValueOnce(result([next]));
    await act(async () => root.render(view(next.runId)));
    expect(badge()).toContain("b".repeat(12));
    expect(page.textContent).not.toContain(first.digest);
  },
);
it.each(["execution", "conversation"] as const)(
  "blocks stale results after %s revocation even on focus",
  async (domain) => {
    const late = deferred<Response>();
    request.mockReturnValueOnce(late.promise);
    await act(async () => announce("refresh"));
    await act(async () => announce("revoked", domain));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      late.resolve(result([first]));
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(badge()).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(2);
  },
);
it("hides immediately on a Bot update or transport loss and does not trust a failed check", async () => {
  await act(async () => root.render(view("run", true)));
  expect(badge()).toBeUndefined();
  await act(async () => root.render(view()));
  expect(badge()).toBeDefined();
  await act(async () => announce("lost"));
  expect(badge()).toBeUndefined();
  request.mockResolvedValueOnce(result([first], 403));
  await act(async () => announce("refresh"));
  expect(badge()).toBeUndefined();
  request.mockResolvedValueOnce(result([{ ...first, success: false }]));
  await act(async () => announce("refresh"));
  expect(badge()).toBeUndefined();
});
it("drops a hidden tab's badge, cancels its refresh and checks again on return", async () => {
  const hidden = vi.spyOn(document, "hidden", "get");
  const late = deferred<Response>();
  request.mockReturnValueOnce(late.promise);
  await act(async () => announce("refresh"));
  await act(async () => {
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    late.resolve(result([first]));
  });
  expect(badge()).toBeUndefined();
  hidden.mockReturnValue(false);
  request.mockResolvedValueOnce(result([]));
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(badge()).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(3);
});

const warning = "技能读取（本轮未验证）";
function renderText(
  text: string | string[],
  options: { user?: string; disabled?: boolean; ids?: string[] } = {},
) {
  const messages = (options.ids ?? ["plain"]).map(
    (runId) =>
      ({
        role: "bot",
        threadId: "thread",
        runId,
        id: runId,
        blocks: (Array.isArray(text) ? text : [text]).map((part) => ({ kind: "text", text: part })),
      }) as ThreadMessage,
  );
  const bot = {
    id: "bot",
    threadId: "thread",
    spaceId: "space",
    disabledBuiltinTools: options.disabled ? ["skill_read"] : [],
  };
  return act(async () =>
    root.render(
      <SkillReadScope user={options.user ?? "actor"} bot={bot} thread="thread" messages={messages}>
        {messages.map((m) => (
          <SkillReadReceipt key={m.id} message={m} />
        ))}
      </SkillReadScope>,
    ),
  );
}
const plain = {
  ...first,
  runId: "plain",
  callId: "call_a",
  skillId: "platform:gov:create-ai-org",
  digest: "a".repeat(64),
};
const issue = (kind: string) => ({
  kind,
  skillId: "技能乙",
  expectedDigest: "b".repeat(64),
  reasonCode: "REQUIRED_SKILL_UNREAD",
});
function data(reads: unknown[], issues: unknown[]) {
  return Response.json({
    reads,
    statuses: [
      {
        runId: "plain",
        state: reads.length ? "partial" : issues.length ? "unverified" : "none",
        verifiedCount: reads.length,
        issues,
      },
    ],
  });
}
const ordinary = [
  "你好",
  "文件校验 SHA-256: 3f5be4420012",
  "请解释 skill_read 的参数",
  "工具调用回执是什么意思？",
  "技能读取回执在哪个菜单看？",
  "[工具调用回执]是什么意思？",
  "[tool calls this reply made] refers to what?",
];
it("keeps ordinary chat silent during lookup, after reload and with no polling", async () => {
  const late = deferred<Response>();
  request.mockReturnValueOnce(late.promise);
  await renderText("你好");
  expect(page.textContent).toBe("");
  await act(async () => late.resolve(data([], [])));
  for (const text of ordinary) {
    await renderText(text);
    expect(page.textContent).toBe("");
  }
  await act(async () => vi.advanceTimersByTimeAsync(12000));
  expect(request).toHaveBeenCalledTimes(2);
});
it("queries invalidation on a disabled cold start and masks even a stale positive reply", async () => {
  request.mockResolvedValueOnce(data([], [issue("invalidated")]));
  await renderText("已准备好", { disabled: true });
  expect(page.textContent).toContain(warning);
  expect(page.textContent).toContain("读取凭据已失效");
  request.mockResolvedValueOnce(data([plain], [issue("invalidated")]));
  await act(async () => announce("refresh"));
  expect(badge()).toBeUndefined();
});
it.each(["required_unmet", "denied", "invalidated", "failed"])(
  "keeps verified A alongside %s B",
  async (kind) => {
    request.mockResolvedValueOnce(data([plain], [issue(kind)]));
    await renderText("已处理");
    expect(badge()).toContain("建立 AI 组织");
    expect(badge()).not.toContain("平台内置");
    expect(page.textContent).toContain(warning);
    expect(page.textContent).toContain("技能乙");
    expect(page.textContent).not.toContain("REQUIRED_SKILL_UNREAD");
  },
);
it("remembers a lost plain receipt on refresh but never across accounts", async () => {
  request.mockResolvedValueOnce(result([plain]));
  await renderText("已处理");
  expect(badge()).toBeDefined();
  request.mockResolvedValueOnce(result([], 403));
  await act(async () => announce("refresh"));
  expect(page.textContent).toContain(warning);
  request.mockResolvedValueOnce(data([], []));
  await renderText("已处理", { user: "different" });
  expect(page.textContent).toBe("");
  request.mockResolvedValueOnce(data([], []));
  await renderText("已处理");
  expect(page.textContent).toBe("");
});
it("checks every loaded run in stable batches including the oldest visible item", async () => {
  const ids = Array.from({ length: 257 }, (_, i) => "r" + i);
  request.mockImplementation(async (_, init) => {
    const { runIds } = JSON.parse(String(init?.body));
    return result([{ ...plain, runId: runIds[0] }]);
  });
  await renderText("已处理", { ids });
  const slices = request.mock.calls
    .slice(1)
    .map(([, init]) => JSON.parse(String(init?.body)).runIds);
  expect(slices.flat()).toEqual(ids);
  expect(slices.map((group) => group.length)).toEqual([128, 128, 1]);
  expect(page.querySelectorAll("summary")).toHaveLength(3);
});
it("shows a warning next to real evidence for a second fabricated call", async () => {
  request.mockResolvedValueOnce(result([plain]));
  await renderText("调用号 call_fake_b，skill-read-succeeded");
  expect(badge()).toBeDefined();
  expect(page.textContent).toContain(warning);
});
it("recognizes bilingual standalone headings and claims split between blocks", () => {
  for (const text of [
    "技能读取已验证",
    "[tool calls this reply made]\n- Skill read (succeeded)",
    "[工具调用回执]\n已读取",
    "工具调用回执：\n已读取",
    "调用号 call_1，skill-read-succeeded",
    "运行号 run_1\n调用号 call_1\nSHA-256 3f5be4420012",
    "- skill_read (ok)",
    "已成功调用 skill_read",
    "skill-read-succeeded\n调用号 fake",
    "[技能读取回执]",
  ]) {
    expect(
      detectSpoofedSkillReceipt(
        [
          { kind: "text", text: text.slice(0, 2) },
          { kind: "text", text: text.slice(2) },
        ],
        [],
      ),
      text,
    ).toBe(true);
  }
});
it("matches the entire receipt tuple and rejects injected or swapped evidence", () => {
  const reads = [plain, { ...plain, callId: "call_b", digest: "b".repeat(64) }];
  const detect = (text: string) => detectSpoofedSkillReceipt([{ kind: "text", text }], reads);
  const valid = "运行号 plain\n调用号 call_a\nSHA-256 aaaaaaaaaaaa";
  expect(detect(valid)).toBe(false);
  expect(detect("调用号 call_a，skill-read-succeeded")).toBe(false);
  expect(detect(valid.replace("plain", "wrong"))).toBe(true);
  expect(detect(valid.replace("call_a", "call_b"))).toBe(true);
  expect(detect(valid + "\nskillId: wrong")).toBe(true);
  expect(detect(valid + "\n调用号 fake\nSHA-256 bbbbbbbbbbbb")).toBe(true);
});

it("accepts genuine call and digest fields across text blocks without trusting a different skill", () => {
  const parts = [
    { kind: "text" as const, text: "调用号 call_a" },
    { kind: "text" as const, text: "SHA-256 aaaaaaaaaaaa" },
  ];
  expect(detectSpoofedSkillReceipt(parts, [plain])).toBe(false);
  expect(
    detectSpoofedSkillReceipt([...parts, { kind: "text", text: "技能编号 wrong" }], [plain]),
  ).toBe(true);
});
it("withdraws a prior badge when the authoritative status reports no verified reads", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      reads: [plain],
      statuses: [
        { runId: "plain", state: "unverified", verifiedCount: 0, issues: [issue("invalidated")] },
      ],
    }),
  );
  await renderText("正文");
  expect(badge()).toBeUndefined();
  expect(page.textContent).toContain(warning);
});
it.each([
  ["[工具调用回执]", "是什么意思？"],
  ["[tool calls this reply made]", " refers to what?"],
])("uses source line breaks for a split %s heading", async (heading, question) => {
  request.mockResolvedValueOnce(data([], []));
  await renderText([heading, question]);
  expect(page.textContent).toBe("");
  await renderText([heading, "\n" + question]);
  expect(page.textContent).toContain(warning);
  await renderText(["请解释", heading, "\n"]);
  expect(page.textContent).toBe("");
});
