// @vitest-environment jsdom
import type { Bot, ThreadSnapshot } from "@rakazo/contracts";
import { TOOL_REPLY_FAILURE, withLiveStreamingProgress } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rememberSeenRunErrorId } from "../../../lib/chat/run-error-storage";
import { rpc } from "../../../lib/query/rpc";
import { directRunReceipt } from "../../../lib/query/thread-events";
import { RUN_RECEIPT_STALL_TIMEOUT_MS, RunReceipt } from "./RunReceipt";
import { Transcript } from "./transcript";
import { useTranscriptView } from "./use-transcript-view";

vi.mock("./message-view", () => ({ MessageView: () => <span>请求</span> }));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => children,
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
  }),
}));

const snap = (status: string, error: string | null = null) =>
  ({
    threadId: "thread",
    botId: "bot",
    cursor: 20,
    messages: [
      {
        id: "source",
        seq: 1,
        createdAt: "2026-12-18T03:00:00Z",
        role: "user",
        threadId: "thread",
        runId: "run",
        blocks: [{ kind: "text", text: "test" }],
      },
    ],
    run: {
      id: "run",
      userId: "user",
      botId: "bot",
      threadId: "thread",
      trigger: "user",
      status,
      error,
      retryable: true,
    },
  }) as unknown as ThreadSnapshot;
const receipt = (s: ThreadSnapshot) => directRunReceipt(s, "user", "space")!;
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shows send, acceptance, queue and generation independently of progress blocks and stalls after 30s without resending", async () => {
  vi.useFakeTimers();
  expect(RUN_RECEIPT_STALL_TIMEOUT_MS).toBe(30_000);
  const read = vi.fn(async () => {}),
    retry = vi.fn();
  for (const accepted of [false, true]) {
    act(() => root.render(<RunReceipt pendingAccepted={accepted} onRefresh={read} />));
    expect(host.textContent).toContain(accepted ? "已发送，等待处理" : "发送中");
  }
  for (const status of ["queued", "running"]) {
    const snapshot = withLiveStreamingProgress(snap(status), false)!;
    act(() =>
      root.render(<RunReceipt receipt={receipt(snapshot)} onRefresh={read} onRetry={retry} />),
    );
    expect(host.textContent).toContain(status === "queued" ? "排队中" : "正在生成");
  }
  act(() => vi.advanceTimersByTime(29_999));
  expect(host.textContent).toContain("正在生成");
  act(() => vi.advanceTimersByTime(1));
  expect(host.textContent).toContain("仍在等待");
  expect(host.textContent).toContain("检查状态");
  await act(async () => host.querySelector("button")!.click());
  expect(read).toHaveBeenCalledOnce();
  expect(retry).not.toHaveBeenCalled();
  act(() =>
    root.render(
      <RunReceipt receipt={{ ...receipt(snap("running")), progress: 21 }} onRefresh={read} />,
    ),
  );
  expect(host.textContent).toContain("正在生成");
});

it("offers a stop action once stalled and prevents duplicate clicks or hides it on failure", async () => {
  vi.useFakeTimers();
  const pendingStop = deferred<void>();
  const stop = vi.fn(() => pendingStop.promise);
  const read = vi.fn(async () => {});
  act(() =>
    root.render(<RunReceipt receipt={receipt(snap("running"))} onRefresh={read} onStop={stop} />),
  );
  expect(host.textContent).not.toContain("停止当前生成");
  act(() => vi.advanceTimersByTime(RUN_RECEIPT_STALL_TIMEOUT_MS));
  const stopButton = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "停止当前生成",
  );
  expect(stopButton).toBeTruthy();
  await act(async () => {
    stopButton!.click();
    stopButton!.click();
  });
  expect(stop).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("停止中…");
  await act(async () => {
    pendingStop.resolve();
    await pendingStop.promise;
  });
  expect(host.textContent).toContain("停止当前生成");

  const failingStop = vi.fn(async () => {
    throw new Error("network");
  });
  act(() =>
    root.render(
      <RunReceipt
        receipt={{ ...receipt(snap("running")), progress: 22 }}
        onRefresh={read}
        onStop={failingStop}
      />,
    ),
  );
  act(() => vi.advanceTimersByTime(RUN_RECEIPT_STALL_TIMEOUT_MS));
  const retryStopButton = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "停止当前生成",
  );
  await act(async () => retryStopButton!.click());
  expect(host.textContent).toContain("暂时无法停止");

  act(() =>
    root.render(
      <RunReceipt receipt={receipt(snap("failed", "timeout"))} onRefresh={read} onStop={stop} />,
    ),
  );
  expect(host.textContent).not.toContain("停止当前生成");
});

it("recovers a previously seen tool failure on remount without exposing details or replaying a tool", async () => {
  const read = vi.fn(async () => {}),
    retry = vi.fn();
  rememberSeenRunErrorId("run");
  for (const failure of [TOOL_REPLY_FAILURE, "出站历史与本轮输入不一致 [private]"]) {
    const snapshot = snap("failed", failure);
    act(() =>
      root.render(<RunReceipt receipt={receipt(snapshot)} onRefresh={read} onRetry={retry} />),
    );
    expect(host.textContent).toContain("工具结果未能继续处理");
    expect(host.textContent).not.toMatch(/private|重新生成/);
    await act(async () => host.querySelector("button")!.click());
    act(() => root.unmount());
    root = createRoot(host);
  }
  expect(read).toHaveBeenCalledTimes(2);
  expect(retry).not.toHaveBeenCalled();
});
it("scopes the receipt to its sender, space, thread, source and run", () => {
  const snapshot = snap("failed", "private");
  expect(directRunReceipt(snapshot, "other", "space")).toBeNull();
  expect(receipt(snapshot).key).not.toBe(directRunReceipt(snapshot, "user", "other")?.key);
  expect(receipt({ ...snapshot, botId: "other" })).toBeNull();
  expect(receipt({ ...snapshot, threadId: "other" })).toBeNull();
  expect(receipt({ ...snapshot, messages: [] })).toBeNull();
  expect(receipt({ ...snapshot, run: null })).toBeNull();
  const retry = vi.fn();
  act(() =>
    root.render(
      <RunReceipt receipt={receipt(snapshot)} onRefresh={async () => {}} onRetry={retry} />,
    ),
  );
  expect(host.textContent).not.toContain("private");
  const button = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "重新生成",
  );
  button!.click();
  expect(retry).toHaveBeenCalledWith("run");
});

it("anchors live and restored receipts to the original bubble with both display switches off", () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  HTMLElement.prototype.scrollTo = vi.fn();
  const active = { id: "bot", spaceId: "space", threadId: "thread" } as Bot;
  const noop = () => undefined,
    resolved = async () => undefined;
  function Host({ status }: { status: string }) {
    const snapshot = withLiveStreamingProgress(snap(status, TOOL_REPLY_FAILURE), false);
    const view = useTranscriptView({
      snapshot,
      inGroup: false,
      groupId: undefined,
      active,
      activeGroup: undefined,
      bots: [active],
      archivedBots: [],
      meId: "user",
    });
    return (
      <Transcript
        {...view.transcriptProps}
        rpc={rpc}
        meId="user"
        scrollRef={{ current: null }}
        scrollRequest={null}
        onScrollRequestHandled={noop}
        followRequest={0}
        showToolActivity={false}
        unreadAfterSeq={null}
        loadingOlder={false}
        onLoadOlder={noop}
        onOpenBot={noop}
        onAnswer={resolved}
        onReply={noop}
        onMarkUnread={noop}
        onQuote={noop}
        onReact={resolved}
        onJumpToMessage={noop}
        onOpenPeerMessages={noop}
        onRefresh={resolved}
        onBotChanged={resolved}
        onAddRoutine={noop}
        voiceReady={false}
        speakingMessageId={null}
        callHoldsSpeaker={false}
        onSpeak={noop}
        onOpenComputer={noop}
        onReleaseComputer={resolved}
      />
    );
  }
  for (const [status, label] of [
    ["queued", "排队中"],
    ["running", "正在生成"],
    ["failed", "工具结果未能继续处理"],
  ] as const) {
    act(() => root.render(<Host status={status} />));
    expect(host.querySelector('[data-message-id="source"]')?.textContent).toContain(label);
  }
  act(() => root.render(<Host status="completed" />));
  expect(host.textContent).not.toMatch(/工具结果|检查状态|正在生成/);
});

it("forwards explicit onStop or falls back to rpc.threads.stop + onRefresh for stalled runs in Transcript", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  HTMLElement.prototype.scrollTo = vi.fn();
  const active = { id: "bot", spaceId: "space", threadId: "thread" } as Bot;
  const noop = () => undefined;
  const resolved = async () => undefined;
  const explicitStop = vi.fn(async () => {});
  const rpcStop = vi.fn(async () => ({ stopped: true }));
  const refresh = vi.fn(async () => {});
  const mockRpc = { threads: { stop: rpcStop } } as unknown as typeof rpc;

  function Host({ onStop }: { onStop?: () => void | Promise<void> }) {
    const snapshot = snap("running");
    const view = useTranscriptView({
      snapshot,
      inGroup: false,
      groupId: undefined,
      active,
      activeGroup: undefined,
      bots: [active],
      archivedBots: [],
      meId: "user",
    });
    return (
      <Transcript
        {...view.transcriptProps}
        onStop={onStop}
        rpc={mockRpc}
        meId="user"
        scrollRef={{ current: null }}
        scrollRequest={null}
        onScrollRequestHandled={noop}
        followRequest={0}
        showToolActivity={false}
        unreadAfterSeq={null}
        loadingOlder={false}
        onLoadOlder={noop}
        onOpenBot={noop}
        onAnswer={resolved}
        onReply={noop}
        onMarkUnread={noop}
        onQuote={noop}
        onReact={resolved}
        onJumpToMessage={noop}
        onOpenPeerMessages={noop}
        onRefresh={refresh}
        onBotChanged={resolved}
        onAddRoutine={noop}
        voiceReady={false}
        speakingMessageId={null}
        callHoldsSpeaker={false}
        onSpeak={noop}
        onOpenComputer={noop}
        onReleaseComputer={resolved}
      />
    );
  }

  act(() => root.render(<Host onStop={explicitStop} />));
  act(() => vi.advanceTimersByTime(RUN_RECEIPT_STALL_TIMEOUT_MS));
  const explicitButton = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "停止当前生成",
  );
  expect(explicitButton).toBeTruthy();
  await act(async () => explicitButton!.click());
  expect(explicitStop).toHaveBeenCalledOnce();
  expect(rpcStop).not.toHaveBeenCalled();

  act(() => root.render(<Host />));
  const fallbackButton = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "停止当前生成",
  );
  expect(fallbackButton).toBeTruthy();
  await act(async () => fallbackButton!.click());
  expect(rpcStop).toHaveBeenCalledWith({ botId: "bot" });
  expect(refresh).toHaveBeenCalledOnce();
});
