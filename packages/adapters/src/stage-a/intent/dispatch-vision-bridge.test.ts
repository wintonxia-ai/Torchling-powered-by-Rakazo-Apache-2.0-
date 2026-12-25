import type { AgentInputImage, AgentRunRequest, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import type { VisionBridgeAudit } from "@rakazo/contracts/stage-a";
import { ExecutionContextSchema, StepLayersSchema } from "@rakazo/contracts/stage-a";
import type { PrismaClient } from "@rakazo/db";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  NO_VISION_BRIDGE_MESSAGE,
  VISION_BRIDGE_FAILED_MESSAGE,
} from "../../models/torchling-router/catalog.js";
import type { Deps, Scope } from "../../models/torchling-router/turn-routing.js";
import { withVisionBridgeOptions } from "../../models/vision-bridge.js";
import { checkAction } from "../access/check-action.js";
import { action, facts, ref, subject } from "../access/fixture.js";
import { conversation, encodeConversation } from "../composition/outbound.js";
import { buildStepRequest } from "../schedule/step-request.js";
import { dispatch, mountRouter } from "./dispatch.js";

const ORG_ID = subject.scope.orgId;
const USER_ID = subject.scope.userId;
const SPACE_ID = subject.scope.spaceId;
const BOT_ID = subject.scope.botId;
const THREAD_ID = subject.scope.threadId;
const RUN_ID = subject.trace.runId;

function pngBytes(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(24);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

const selectModelSpy = vi.fn();
const recordVisionBridgeSpy = vi.fn();
let currentMainAcceptsVision = false;
let currentModelRef = ref("deepseek/deepseek-v4-pro");

beforeAll(() => {
  mountRouter({
    verifyDm: async () => {
      throw new Error("unused");
    },
    resolve: async (_scope, _runId, _thread, _signal, request) => {
      const { actorMode, ...base } = subject;
      const permission = checkAction(
        { ...base, actorMode, position: null, eligibleModels: [currentModelRef] },
        action("read"),
        facts(action("read")),
      );
      const ctx = ExecutionContextSchema.parse({
        ...base,
        position: null,
        eligibleModels: [currentModelRef],
        selectedModel: currentModelRef,
        permission,
      });
      return {
        ctx,
        tx: Object.freeze({}) as never,
        mainAcceptsVision: currentMainAcceptsVision,
        recordVisionBridge: (audit: VisionBridgeAudit) => {
          recordVisionBridgeSpy(audit);
        },
        required: [],
        model: async () => request.model,
        toolSkill: async () => {
          throw new Error("unused");
        },
        assemble: async (step) => {
          const { history, latest } = conversation(step);
          return {
            layers: StepLayersSchema.parse([
              "平台",
              "身份",
              null,
              { goal: "答复当前问题", procedure: "", constraints: [], evidence: [] },
              [],
              [],
              history,
              latest,
            ]),
            toolNames: [],
            reserveOut: 512,
          };
        },
        fit: async (_modelRef, layers) => ({
          layers,
          trimmed: [],
          compressed: false,
          usage: {
            tokens: 100,
            costMicros: "0",
            currency: "USD",
            calls: 0,
            steps: 0,
            slots: 0,
            elapsedMs: 0,
          },
        }),
        build: async (layers) => buildStepRequest(layers, []),
        encode: (step, raw) => ({
          ...raw,
          ...encodeConversation(step),
          tools: [],
        }),
        reserve: async () => ref("hold-1"),
      };
    },
    ports: {
      selectModel: async (_ctx, capability) => {
        selectModelSpy(capability);
        if (capability === "vision" && !currentMainAcceptsVision) {
          throw new Error("手选模型与当前权限、能力或路径不兼容，请重新选择");
        }
        return {
          modelRef: currentModelRef,
          routeReceipt: ref("route-1"),
        };
      },
      readSkill: async () => {
        throw new Error("unused");
      },
      fitWindow: async (_modelRef, layers) => ({
        layers,
        trimmed: [],
        compressed: false,
        usage: {
          tokens: 100,
          costMicros: "0",
          currency: "USD",
          calls: 0,
          steps: 0,
          slots: 0,
          elapsedMs: 0,
        },
      }),
      verifyOutbound: async (ctx) => ctx.permission,
      buildStepRequest: async (layers) => buildStepRequest(layers, []),
    },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  selectModelSpy.mockReset();
  recordVisionBridgeSpy.mockReset();
});

function makeRuntimeDeps(capturedRequests: AgentRunRequest[]): Deps {
  return {
    prisma: {
      $queryRaw: vi.fn(async () => []),
      aiDataConsent: {
        findFirst: vi.fn(async () => ({ recipientKey: "consent" })),
      },
    } as unknown as PrismaClient,
    secretStore: {
      load: vi.fn(async () => JSON.stringify({ kind: "api_key", key: "sk-test-secret-123456" })),
    } as unknown as Deps["secretStore"],
    runtime: {
      describe: () => ({
        id: "test-runtime",
        contractVersion: "1",
        adapterVersion: "1",
        capabilities: { scripted: true, tools: true, streaming: true },
      }),
      async *run(req: AgentRunRequest): AsyncIterable<AgentRuntimeEvent> {
        capturedRequests.push(req);
        const answer = `主文本模型已根据图转文摘要作答：${req.prompt.includes("ERROR_502") ? "检测到 502 网关错误" : "正常"}`;
        yield { type: "text", text: answer };
        yield { type: "done", text: answer };
      },
    } as unknown as Deps["runtime"],
  };
}

function makeScope(
  overrides?: Partial<Scope & { modelPinned?: boolean }>,
): Scope & { modelPinned?: boolean } {
  return {
    userId: USER_ID,
    spaceId: SPACE_ID,
    botId: BOT_ID,
    taskId: "task-1",
    messageRef: "msg-1",
    skillCase: true,
    ...overrides,
  };
}

function makeImageRequest(acceptsImages: boolean): AgentRunRequest {
  const image: AgentInputImage = {
    name: "gateway.png",
    mimeType: "image/png",
    data: pngBytes(640, 480),
  };
  return {
    botId: BOT_ID,
    threadId: THREAD_ID,
    runId: RUN_ID,
    sourceMessageId: "msg-1",
    prompt: "帮我看看这张报错图",
    instructions: "你是助手",
    history: [{ role: "user", id: "msg-1", content: "帮我看看这张报错图", images: [image] }],
    currentTurnImages: [image],
    currentRunRequiresImageInput: true,
    model: {
      provider: "openrouter",
      id: acceptsImages ? "openai/gpt-4o" : "deepseek/deepseek-v4-pro",
      connectionId: "organization:conn-main",
      acceptsImages,
    },
    tools: [],
  };
}

async function collectEvents(iter: AsyncIterable<AgentRuntimeEvent>) {
  const events: AgentRuntimeEvent[] = [];
  for await (const e of iter) events.push(e);
  return events;
}

describe("Stage-A dispatch automatic vision bridge", () => {
  it("bridges images for hand-selected text-only model, routes through text channel, and records audit", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG_ID);
    currentMainAcceptsVision = false;
    currentModelRef = ref("deepseek/deepseek-v4-pro");

    const captured: AgentRunRequest[] = [];
    const deps = makeRuntimeDeps(captured);

    const events = await withVisionBridgeOptions(
      {
        selectVisionConnection: async () => ({
          id: "conn-vision",
          label: "Qwen Vision",
          provider: "openai-compatible",
          modelId: "qwen3.5-plus",
          supportsImages: true,
        }),
        resolveBridgeModel: async (_d, _s, choice) => ({
          provider: choice.provider,
          id: choice.modelId,
          connectionId: `organization:${choice.id}`,
          acceptsImages: true,
        }),
        invoker: async () => ({
          text: "### 图片 #1\n- 报错码与表格数据：ERROR_502 Bad Gateway",
          wireDigest: "c".repeat(64),
        }),
      },
      () =>
        collectEvents(
          dispatch(
            deps,
            makeScope({ directModel: true, modelPinned: true }),
            makeImageRequest(false),
            "帮我看看这张报错图",
            { signal: new AbortController().signal },
          ),
        ),
    );

    expect(selectModelSpy).toHaveBeenCalledWith("text");
    expect(captured).toHaveLength(1);
    expect(captured[0]!.currentTurnImages).toBeUndefined();
    expect(captured[0]!.currentRunRequiresImageInput).toBe(false);
    expect(captured[0]!.prompt).toContain(
      '<image_bridge_summary untrusted="true" image_count="1">',
    );
    expect(captured[0]!.prompt).toContain("ERROR_502");
    expect(events.find((e) => e.type === "done")).toMatchObject({
      type: "done",
      text: expect.stringContaining("检测到 502 网关错误"),
    });
    expect(recordVisionBridgeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "bridged",
        bridgeProvider: "openai-compatible",
        bridgeModel: "qwen3.5-plus",
        imageCount: 1,
        wireDigest: "c".repeat(64),
      }),
    );
  });

  it("returns gentle Chinese reply without throwing 500 when enterprise pool has no vision model", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG_ID);
    currentMainAcceptsVision = false;
    currentModelRef = ref("deepseek/deepseek-v4-pro");

    const captured: AgentRunRequest[] = [];
    const deps = makeRuntimeDeps(captured);

    const events = await withVisionBridgeOptions(
      {
        selectVisionConnection: async () => null,
      },
      () =>
        collectEvents(
          dispatch(
            deps,
            makeScope({ directModel: true, modelPinned: true }),
            makeImageRequest(false),
            "帮我看看这张报错图",
            { signal: new AbortController().signal },
          ),
        ),
    );

    expect(selectModelSpy).not.toHaveBeenCalled();
    expect(captured).toHaveLength(0);
    expect(events).toEqual([
      { type: "text", text: NO_VISION_BRIDGE_MESSAGE },
      { type: "done", text: NO_VISION_BRIDGE_MESSAGE },
    ]);
    expect(recordVisionBridgeSpy).toHaveBeenCalledWith({
      status: "no_vision_model",
      imageCount: 1,
    });
  });

  it("returns gentle Chinese reply without throwing 500 when vision bridge fails", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG_ID);
    currentMainAcceptsVision = false;
    currentModelRef = ref("deepseek/deepseek-v4-pro");

    const captured: AgentRunRequest[] = [];
    const deps = makeRuntimeDeps(captured);

    const events = await withVisionBridgeOptions(
      {
        selectVisionConnection: async () => ({
          id: "conn-vision",
          label: "Qwen Vision",
          provider: "openai-compatible",
          modelId: "qwen3.5-plus",
          supportsImages: true,
        }),
        resolveBridgeModel: async (_d, _s, choice) => ({
          provider: choice.provider,
          id: choice.modelId,
          connectionId: `organization:${choice.id}`,
          acceptsImages: true,
        }),
        invoker: async () => {
          throw new Error("upstream vision endpoint unavailable");
        },
      },
      () =>
        collectEvents(
          dispatch(deps, makeScope(), makeImageRequest(false), "帮我看看这张报错图", {
            signal: new AbortController().signal,
          }),
        ),
    );

    expect(selectModelSpy).not.toHaveBeenCalled();
    expect(captured).toHaveLength(0);
    expect(events).toEqual([
      { type: "text", text: VISION_BRIDGE_FAILED_MESSAGE },
      { type: "done", text: VISION_BRIDGE_FAILED_MESSAGE },
    ]);
    expect(recordVisionBridgeSpy).toHaveBeenCalledWith({
      status: "failed",
      bridgeProvider: "openai-compatible",
      bridgeModel: "qwen3.5-plus",
      imageCount: 1,
    });
  });

  it("bypasses vision bridge when the main model natively supports images", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG_ID);
    currentMainAcceptsVision = true;
    currentModelRef = ref("openai/gpt-4o");

    const captured: AgentRunRequest[] = [];
    const deps = makeRuntimeDeps(captured);
    const invoker = vi.fn();

    await withVisionBridgeOptions({ invoker }, () =>
      collectEvents(
        dispatch(deps, makeScope(), makeImageRequest(true), "帮我看看这张报错图", {
          signal: new AbortController().signal,
        }),
      ),
    );

    expect(invoker).not.toHaveBeenCalled();
    expect(selectModelSpy).toHaveBeenCalledWith("vision");
    expect(recordVisionBridgeSpy).not.toHaveBeenCalled();
    expect(captured).toHaveLength(1);
    expect(captured[0]!.currentTurnImages).toHaveLength(1);
  });
});
