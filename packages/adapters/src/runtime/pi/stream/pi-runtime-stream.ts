import type {AgentRunRequest} from "@rakazo/adapter-kit";
import { randomUUID } from "node:crypto";
import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  Context,
  Model,
  Models,
  ModelsSimpleStreamOptions,
  ProviderHeaders,
} from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { Dispatcher } from "undici";
import { createNodeFetchDispatcher } from "../../../network/proxy-dispatcher.js";
import { fetchPairedWithDispatcher, isNodeFetch } from "../../../network/undici-fetch.js";
import { codexComputeResidency } from "../models/pi-oauth.js";
import {
  modelStreamIdleTimeoutMs,
  modelStreamMaxRetries,
  modelStreamTimeoutMs,
  operatorMaxTokens,
  resolveCompletionMaxTokens,
} from "../pi-runtime-limits.js";

/** Stable OpenCode affinity id for a bot conversation (and optional nested agent). */
export function conversationSessionId(threadId: string, botId: string, agentId?: string): string {
  return agentId ? `${threadId}:${botId}:${agentId}` : `${threadId}:${botId}`;
}

export function isOpenCodeProvider(provider: string): boolean {
  return provider === "opencode" || provider === "opencode-go";
}

export function isCodexModel(model: Pick<Model<Api>, "api" | "provider">): boolean {
  return model.provider === "openai-codex" || model.api === "openai-codex-responses";
}

/** Abort reason recorded when a model stream goes silent past the idle bound. */
export const MODEL_STREAM_IDLE_TIMEOUT_MESSAGE = "Model stream idle timeout";

export interface StreamIdleWatchdog {
  signal: AbortSignal;
  /** Re-arms the idle bound; invoke on response headers and each delivered event. */
  ping(): void;
  /** Wraps the provider stream so every delivered event re-arms the idle bound. */
  wrap(stream: AssistantMessageEventStream): AssistantMessageEventStream;
  dispose(): void;
}

/**
 * `timeoutMs` bounds only time-to-headers; after that pi reads the body until it
 * ends or the signal aborts, so silence can stall a run. The watchdog arms only on
 * a 2xx response, keeping time-to-headers and retry backoff outside the idle bound.
 * pi reports any abort as "Request was aborted", so the wrapper relabels it as an
 * idle timeout when the watchdog fired.
 */
export function modelStreamIdleWatchdog(
  upstream: AbortSignal | undefined,
  idleTimeoutMs: number = modelStreamIdleTimeoutMs(),
): StreamIdleWatchdog {
  const controller = new AbortController();
  let timedOut = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const onUpstreamAbort = () => controller.abort(upstream?.reason);
  if (upstream?.aborted) controller.abort(upstream.reason);
  else upstream?.addEventListener("abort", onUpstreamAbort, { once: true });

  const arm = () => {
    if (disposed || controller.signal.aborted || idleTimeoutMs === 0) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (controller.signal.aborted) return;
      timedOut = true;
      controller.abort(new Error(MODEL_STREAM_IDLE_TIMEOUT_MESSAGE));
    }, idleTimeoutMs);
    timer.unref?.();
  };

  const dispose = () => {
    disposed = true;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    upstream?.removeEventListener("abort", onUpstreamAbort);
  };

  // Nothing arms the timer before a successful response's headers land: the
  // pre-headers window is bounded per attempt by timeoutMs and retry backoff
  // by maxRetryDelayMs, so idle budget must not burn there and a retry always
  // starts from a fresh full budget.
  const ping = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    arm();
  };

  const describeTimeout = (message: AssistantMessage): AssistantMessage =>
    timedOut && message.stopReason === "aborted"
      ? {
          ...message,
          stopReason: "error",
          errorMessage: MODEL_STREAM_IDLE_TIMEOUT_MESSAGE,
        }
      : message;

  const rewrite = (event: AssistantMessageEvent): AssistantMessageEvent => {
    if (event.type !== "error") return event;
    const error = describeTimeout(event.error);
    return error === event.error ? event : { type: "error", reason: "error", error };
  };

  return {
    signal: controller.signal,
    ping,
    dispose,
    wrap(inner) {
      class Watched extends AssistantMessageEventStream {
        override async *[Symbol.asyncIterator](): AsyncGenerator<AssistantMessageEvent> {
          try {
            for await (const event of inner) {
              ping();
              yield rewrite(event);
            }
          } finally {
            dispose();
          }
        }
        override result(): Promise<AssistantMessage> {
          return inner.result().then(describeTimeout).finally(dispose);
        }
      }
      return new Watched();
    },
  };
}

/**
 * Fails a non-2xx body that stays open. The shared idle watchdog stays
 * unarmed: aborting it would skip pi's retry backoff, and a thrown read error
 * is retried like any other transport failure.
 */
function boundRetryableErrorBody(response: Response, idleTimeoutMs: number): Response {
  if (idleTimeoutMs === 0 || response.ok || response.body == null) return response;
  const reader = response.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const read = reader.read().then(
        (chunk) => ({ kind: "chunk" as const, chunk }),
        (error: unknown) => ({ kind: "error" as const, error }),
      );
      const timeout = new Promise<{ kind: "timeout" }>((resolve) => {
        timer = setTimeout(() => resolve({ kind: "timeout" }), idleTimeoutMs);
        timer.unref?.();
      });
      const outcome = await Promise.race([read, timeout]);
      clear();
      if (outcome.kind === "timeout") {
        const error = new Error(MODEL_STREAM_IDLE_TIMEOUT_MESSAGE);
        void reader.cancel(error).catch(() => undefined);
        controller.error(error);
        return;
      }
      if (outcome.kind === "error") {
        controller.error(outcome.error);
        return;
      }
      if (outcome.chunk.done) controller.close();
      else controller.enqueue(outcome.chunk.value);
    },
    cancel(reason) {
      clear();
      return reader.cancel(reason);
    },
  });
  const headers = new Headers(response.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

let modelDispatcher: Dispatcher | undefined;

type WireObserver={captureVisibleOutput?:boolean;run:string;provider:string;model:string;observe:NonNullable<AgentRunRequest["onProviderDispatch"]>};
function modelRequestFetch(
  fetchImpl: ModelsSimpleStreamOptions["fetch"],
  idleTimeoutMs: number,
  streamSignal: AbortSignal,
  wire?:WireObserver,
): NonNullable<ModelsSimpleStreamOptions["fetch"]> {
  return async (input, init) => {
    // Compatible providers attach a package undici Agent after this wrapper is installed.
    // A request bound for Node's own fetch gets one too: Node's global dispatcher gives each
    // address of a connect only 250 ms. Pair that dispatcher; any other fetch is kept as is.
    const viaNodeFetch =
      !(init && "dispatcher" in init) && isNodeFetch(fetchImpl ?? globalThis.fetch);
    if (viaNodeFetch) modelDispatcher ??= createNodeFetchDispatcher();
    const request = viaNodeFetch ? { ...init, dispatcher: modelDispatcher } : init;
    const transport =
      request && "dispatcher" in request
        ? fetchPairedWithDispatcher(fetchImpl)
        : (fetchImpl ?? globalThis.fetch);
    const id=wire?randomUUID():"";
    let endpoint: string | undefined;
    if(wire)try{
      const url = new URL(input instanceof Request ? input.url : String(input));
      const suffix = url.pathname.match(/\/(?:chat\/completions|messages|responses)$/)?.[0] ?? "";
      endpoint = url.origin + suffix;
    }catch{}
    const trace=async(phase:"dispatch"|"response"|"transport_error",status?:number)=>{
      if(wire)await wire.observe({id,run:wire.run,model:wire.model,provider:wire.provider,phase,status,endpoint,body:phase==="dispatch" && typeof init?.body==="string"?init.body:undefined}).catch(() => undefined);
    };
    await trace("dispatch");
    try {
      const response=await transport(input,request);
      await trace("response",response.status);
      return boundRetryableErrorBody(response, idleTimeoutMs);
    } catch (error) {
      await trace("transport_error");
      const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      // The SDK's per-request timer aborts its fetch while the stream's signal is still live.
      // Keep that distinction before the SDK flattens both the error and its cause into text.
      if (
        error instanceof DOMException &&
        error.name === "AbortError" &&
        requestSignal?.aborted &&
        !streamSignal.aborted
      ) {
        throw new DOMException("Model request timed out", "TimeoutError");
      }
      throw error;
    }
  };
}

// These Pi adapters reject fetch overrides other than globalThis.fetch.
const APIS_WITHOUT_CUSTOM_FETCH = new Set<Api>(["google-generative-ai", "google-vertex"]);

export function reliableModelStream(
  models: Models,
  model: Model<Api>,
  context: Context,
  options: ModelsSimpleStreamOptions | undefined,
  configuredMaxTokens: number | undefined,
  accessToken?: string | (() => string | undefined),
  runStream?: (options: ModelsSimpleStreamOptions) => AssistantMessageEventStream,
  cacheRetention?: ModelsSimpleStreamOptions["cacheRetention"],
  wire?:WireObserver,
): AssistantMessageEventStream {
  const watchdog = modelStreamIdleWatchdog(options?.signal);
  let lastAttempt: string | undefined;
  const observer: WireObserver | undefined = wire && {...wire, observe: async event => {
    const previousAttempt = lastAttempt;
    if (event.phase === "dispatch") lastAttempt = event.id;
    await wire.observe({...event, previousAttempt: event.phase === "dispatch" ? previousAttempt : undefined});
  }};
  if (wire && APIS_WITHOUT_CUSTOM_FETCH.has(model.api)) {
    lastAttempt = randomUUID();
    void wire.observe({id:lastAttempt,run:wire.run,model:wire.model,provider:wire.provider,phase:"unsupported"}).catch(()=>undefined);
  }
  try {
    const preparedOptions = reliableStreamOptions(
      model,
      {
        ...options,
        signal: watchdog.signal,
        fetch: APIS_WITHOUT_CUSTOM_FETCH.has(model.api)
          ? options?.fetch
          : modelRequestFetch(options?.fetch, modelStreamIdleTimeoutMs(), watchdog.signal,observer),
        // Only a 2xx arms the shared watchdog. Error bodies are bounded by
        // the fetch wrapper where supported; caller hooks still see every status.
        onResponse: (response, requestModel) => {
          if (response.status >= 200 && response.status < 300) watchdog.ping();
          return options?.onResponse?.(response, requestModel);
        },
      },
      configuredMaxTokens,
      accessToken,
      cacheRetention,
    );
    const stream = runStream
      ? runStream(preparedOptions)
      : models.streamSimple(model, context, preparedOptions);
    if(wire) void stream.result().then(async message => {
      if(!lastAttempt)return;
      const {input,output,cacheRead,cacheWrite}=message.usage;
      const visible=wire.captureVisibleOutput ? message.content.filter(part=>part.type==="text").map(part=>part.text).join("") : undefined;
      await wire.observe({id:lastAttempt,run:wire.run,model:wire.model,provider:wire.provider,phase:"sdk_result",
        visibleOutput:visible?.slice(0,500_000),outputTruncated:visible!==undefined && visible.length>500_000,
        finishReason:message.stopReason,usage:{input,output,cacheRead,cacheWrite},
        toolNames:message.content.flatMap(part=>part.type==="toolCall"?[part.name]:[]).slice(0,128)});
    }).catch(()=>undefined);
    return watchdog.wrap(stream);
  } catch (error) {
    watchdog.dispose();
    throw error;
  }
}

const CODEX_RESIDENCY_HEADER = "x-openai-internal-codex-residency";

/** Header names are case-insensitive: any caller-set casing counts as explicit. */
function hasHeader(headers: ProviderHeaders | undefined, name: string): boolean {
  return Object.keys(headers ?? {}).some((key) => key.toLowerCase() === name);
}

export function reliableStreamOptions(
  model: Pick<Model<Api>, "api" | "provider" | "maxTokens" | "reasoning"> &
    Partial<Pick<Model<Api>, "contextWindow">>,
  options?: ModelsSimpleStreamOptions,
  configuredMaxTokens?: number,
  accessToken?: string | (() => string | undefined),
  cacheRetention?: ModelsSimpleStreamOptions["cacheRetention"],
): ModelsSimpleStreamOptions {
  let next: ModelsSimpleStreamOptions = {
    ...options,
    ...(cacheRetention ? { cacheRetention } : {}),
    timeoutMs: options?.timeoutMs ?? modelStreamTimeoutMs(),
    maxRetries: options?.maxRetries ?? modelStreamMaxRetries(),
    maxTokens: resolveCompletionMaxTokens(
      model.maxTokens,
      configuredMaxTokens,
      options?.maxTokens,
      model.reasoning,
      model.contextWindow,
      operatorMaxTokens(model),
    ),
  };

  if (isCodexModel(model)) {
    // Pi cannot fall back after a WebSocket has emitted its start event. Long tool
    // runs then surface abnormal close 1006 as a terminal model error. SSE has
    // bounded network retries and no long-lived connection between tool turns.
    next = { ...next, transport: "sse" };
    // Compute residency routes the Codex backend to the right region. An OAuth
    // refresh can swap the credential after these options are built, so the claim
    // is read in transformHeaders at request time. Explicit headers win.
    const callerTransform = next.transformHeaders;
    next = {
      ...next,
      transformHeaders: (headers) => {
        const residency = codexComputeResidency(
          typeof accessToken === "function" ? accessToken() : accessToken,
        );
        const merged =
          residency && !hasHeader(headers, CODEX_RESIDENCY_HEADER)
            ? { ...headers, [CODEX_RESIDENCY_HEADER]: residency }
            : headers;
        return callerTransform ? callerTransform(merged) : merged;
      },
    };
  }

  // OpenCode Go/Zen require a sticky x-opencode-session header (affinity + some
  // models 400 without it). Pi 0.85.1 does not attach that header on its own.
  if (isOpenCodeProvider(model.provider)) {
    const sessionId = next.sessionId?.trim() || randomUUID();
    next = {
      ...next,
      sessionId,
      headers: {
        "x-opencode-session": sessionId,
        "x-opencode-client": "rakazo",
        ...next.headers,
      },
    };
  }

  return next;
}
