import { getEventListeners } from "node:events";
import type {
  Api,
  AssistantMessage,
  Model,
  Models,
  ModelsSimpleStreamOptions,
} from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import { afterEach, expect, it, vi } from "vitest";
import { reliableModelStream } from "./pi-runtime-stream.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type Observe = NonNullable<AgentRunRequest["onProviderDispatch"]>;
const endpoint = "https://provider.example.test/v1/responses";
function streamFixture(
  observe: Observe,
  fetch: NonNullable<ModelsSimpleStreamOptions["fetch"]>,
  api: Api = "openai-responses",
  signal?: AbortSignal,
) {
  const inner = new AssistantMessageEventStream();
  const run = vi.fn((_options: ModelsSimpleStreamOptions) => inner);
  const stream = reliableModelStream(
    {} as Models,
    { api, provider: "test" } as Model<Api>,
    { messages: [] },
    { fetch, signal },
    undefined,
    undefined,
    run,
    undefined,
    { run: "run", model: "model", provider: "test", observe },
  );
  const request = () => run.mock.calls[0]![0].fetch!(endpoint, { method: "POST", body: "{}" });
  const finish = () => {
    const message: AssistantMessage = {
      role: "assistant",
      api,
      provider: "test",
      model: "model",
      content: [{ type: "text", text: "ok" }],
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      timestamp: 0,
      stopReason: "stop",
    };
    inner.push({ type: "done", reason: "stop", message });
  };
  return { stream, request, finish, options: run.mock.calls[0]![0] };
}

it("stops before transport when the dispatch observer rejects", async () => {
  const failure = new Error("dispatch observation failed");
  const fetch = vi.fn();
  const { request } = streamFixture(vi.fn().mockRejectedValue(failure), fetch);
  await expect(request()).rejects.toBe(failure);
  expect(fetch).not.toHaveBeenCalled();
});

it("cancels an unconsumed response and does not misreport a response observer failure as a transport failure", async () => {
  const failure = new Error("response observation failed");
  const cancel = vi.fn();
  const observe = vi.fn<Observe>().mockResolvedValueOnce(undefined).mockRejectedValue(failure);
  const { request } = streamFixture(
    observe,
    async () => new Response(new ReadableStream({ cancel })),
  );
  await expect(request()).rejects.toBe(failure);
  expect(observe.mock.calls.map(([event]) => event.phase)).toEqual(["dispatch", "response"]);
  expect(cancel).toHaveBeenCalledWith(failure);
});

it("keeps both failures when the transport and its observer reject", async () => {
  const transport = new Error("transport failed");
  const observation = new Error("observation failed");
  const observe = vi.fn<Observe>().mockResolvedValueOnce(undefined).mockRejectedValue(observation);
  const { request } = streamFixture(observe, vi.fn().mockRejectedValue(transport));
  await expect(request()).rejects.toMatchObject({
    cause: transport,
    errors: [transport, observation],
  });
  expect(observe.mock.calls[1]?.[0].phase).toBe("transport_error");
});

it("surfaces unsupported-transport observation failure to a result-only consumer", async () => {
  const failure = new Error("unsupported observation failed");
  const observe = vi.fn<Observe>().mockRejectedValue(failure);
  const { stream, finish } = streamFixture(observe, vi.fn(), "google-vertex");
  finish();
  await expect(stream.result()).rejects.toBe(failure);
  expect(observe).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ phase: "unsupported" }),
  );
});

it("delivers a single SDK observation failure to both terminal event and result consumers", async () => {
  const failure = new Error("result observation failed");
  const observe = vi.fn<Observe>(async (event) => {
    if (event.phase === "sdk_result") throw failure;
  });
  const { stream, request, finish } = streamFixture(observe, async () => new Response(null));
  await request();
  finish();
  await expect(stream[Symbol.asyncIterator]().next()).rejects.toBe(failure);
  await expect(stream.result()).rejects.toBe(failure);
  expect(observe.mock.calls.map(([e]) => e.phase)).toEqual(["dispatch", "response", "sdk_result"]);
});

it("records the final attempt once and links retries before returning the successful message", async () => {
  const observe = vi.fn<Observe>().mockResolvedValue(undefined);
  const { stream, request, finish } = streamFixture(observe, async () => new Response(null));
  await request();
  await request();
  finish();
  await expect(stream.result()).resolves.toMatchObject({ stopReason: "stop" });
  await expect(stream[Symbol.asyncIterator]().next()).resolves.toMatchObject({
    value: { type: "done" },
  });
  const events = observe.mock.calls.map(([event]) => event);
  expect(events).toHaveLength(5);
  expect(events[2]?.previousAttempt).toBe(events[0]?.id);
  expect(events[4]).toMatchObject({
    id: events[2]?.id,
    phase: "sdk_result",
    usage: { input: 1, output: 1 },
  });
});

it.each(["iterator", "result", "both"])(
  "cancels a pending SDK observation for %s before the observer settles",
  async (mode) => {
    vi.useFakeTimers();
    const parent = new AbortController();
    const reason = new Error("cancel observation");
    const write = deferred();
    const observe = vi.fn<Observe>(async (event) => {
      if (event.phase === "sdk_result") await write.promise;
    });
    const { stream, request, finish, options } = streamFixture(
      observe,
      async () => new Response(null),
      "openai-responses",
      parent.signal,
    );
    await request();
    const waiting: Promise<unknown>[] = [];
    if (mode !== "result") waiting.push(stream[Symbol.asyncIterator]().next());
    if (mode !== "iterator") waiting.push(stream.result());
    const settled = vi.fn();
    const outcome = Promise.allSettled(waiting).then(settled);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(observe.mock.calls.map(([e]) => e.phase)).toEqual([
      "dispatch",
      "response",
      "sdk_result",
    ]);
    expect(settled).not.toHaveBeenCalled();
    parent.abort(reason);
    await vi.advanceTimersByTimeAsync(0);
    const immediate = settled.mock.calls.length;
    const pendingTimers = vi.getTimerCount();
    await vi.advanceTimersByTimeAsync(600_000);
    const afterDeadline = settled.mock.calls.length;
    if (mode === "result") write.reject(new Error("late observer error"));
    else write.resolve();
    await outcome;
    expect({ immediate, afterDeadline }).toEqual({ immediate: 1, afterDeadline: 1 });
    expect(pendingTimers).toBe(0);
    expect(settled).toHaveBeenCalledExactlyOnceWith(
      waiting.map(() => ({ status: "rejected", reason })),
    );
    expect(options.signal?.reason).toBe(reason);
    await expect(stream.result()).rejects.toBe(reason);
    expect(getEventListeners(parent.signal, "abort")).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("bounds final observation independently of model idle time and shares the deadline failure", async () => {
  vi.useFakeTimers();
  vi.stubEnv("MODEL_STREAM_IDLE_TIMEOUT_MS", "1000");
  const parent = new AbortController();
  const write = deferred();
  const { stream, request, finish, options } = streamFixture(
    async (event) => {
      if (event.phase === "sdk_result") await write.promise;
    },
    async () => new Response(null),
    "openai-responses",
    parent.signal,
  );
  await request();
  await options.onResponse?.({ status: 200, headers: {} }, {
    api: "openai-responses",
    provider: "test",
  } as Model<Api>);
  const settled = vi.fn();
  const outcome = Promise.allSettled([stream[Symbol.asyncIterator]().next(), stream.result()]).then(
    settled,
  );
  finish();
  await vi.advanceTimersByTimeAsync(9_999);
  expect(settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  const bounded = settled.mock.calls.length;
  write.resolve();
  await outcome;
  expect(bounded).toBe(1);
  const [event, result] = settled.mock.calls[0]![0];
  expect(event).toMatchObject({
    status: "rejected",
    reason: { message: "Model result observation timed out" },
  });
  expect(result.status).toBe("rejected");
  expect(result.reason).toBe(event.reason);
  expect(options.signal?.aborted).toBe(false);
  expect(parent.signal.aborted).toBe(false);
  expect(getEventListeners(parent.signal, "abort")).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);
});
