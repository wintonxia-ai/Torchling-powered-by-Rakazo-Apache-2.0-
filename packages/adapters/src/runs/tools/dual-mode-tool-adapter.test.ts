import { CanvasHandoffBlockSchema, MessageBlock } from "@rakazo/contracts";
import { isMidTurnCardMessage, selectableMessageText } from "@rakazo/core";
import { describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import {
  containsInternalCodeLeak,
  DUAL_MODE_FALLBACK_COPY,
  prepareDualModeToolCall,
  processDualModeToolResult,
  resolveDualModeToolName,
  sanitizeDualModeDisplayText,
} from "./dual-mode-tool-adapter.js";
import type { ToolCall } from "./run-tool-gate.js";
import { connectorTool } from "./run-tools-integrations.js";

const VALID_UUID = "11111111-1111-4111-8111-111111111111";
const SECOND_UUID = "22222222-2222-4222-8222-222222222222";
const VALID_SHA256 = "a".repeat(64);

function makeValidFilePointer(nowMs = Date.UTC(2026, 11, 26, 0, 0, 0)) {
  return {
    download_url: "https://files.example.com/objects/spec-sheet.pdf",
    sha256: VALID_SHA256,
    mime: "application/pdf",
    bytes: 4096,
    issued_at: new Date(nowMs - 60_000).toISOString(),
    expires_at: new Date(nowMs + 10 * 60_000).toISOString(),
    allow_redirects: false as const,
    ref_kind: "pdf_ref" as const,
  };
}

describe("MessageBlock canvas_handoff & isMidTurnCardMessage", () => {
  it("validates canvas_handoff block with 9 frozen fields plus runtime auxiliary fields", () => {
    const parsed = MessageBlock.safeParse({
      kind: "canvas_handoff",
      resourceId: "res-101",
      resourceType: "engineering_sheet",
      title: "设备台账草稿",
      summary: "已完成基础参数提取，待人工确认",
      rev: 3,
      anchorLabel: "参数核对区",
      thumbnailUrl: "https://cdn.example.com/preview/sheet.png",
      statusBadge: "待核对",
      actionLabel: "打开画布",
      bindingId: VALID_UUID,
      jobId: "job-001",
      jobStatus: "running",
      progressPct: 60,
      terminal: false,
      canvasOrigin: "https://canvas.example.com",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.kind === "canvas_handoff") {
      expect(isMidTurnCardMessage([parsed.data])).toBe(true);
      expect(selectableMessageText({ blocks: [parsed.data] })).toContain("设备台账草稿");
    }
  });

  it("rejects svg/data/javascript thumbnails and non-UUIDv4 bindingId in CanvasHandoffBlockSchema", () => {
    const base = {
      kind: "canvas_handoff" as const,
      resourceId: "res-102",
      resourceType: "canvas_doc",
      title: "画布卡片",
      summary: "摘要",
      rev: 1,
      anchorLabel: "定位",
      thumbnailUrl: "https://cdn.example.com/thumb.png",
      statusBadge: "处理中",
      actionLabel: "打开画布",
      bindingId: VALID_UUID,
    };
    expect(
      CanvasHandoffBlockSchema.safeParse({
        ...base,
        thumbnailUrl: "https://cdn.example.com/evil.svg",
      }).success,
    ).toBe(false);
    expect(
      CanvasHandoffBlockSchema.safeParse({
        ...base,
        thumbnailUrl: "data:image/svg+xml,<svg/>",
      }).success,
    ).toBe(false);
    expect(
      CanvasHandoffBlockSchema.safeParse({
        ...base,
        thumbnailUrl: "javascript:alert(1)",
      }).success,
    ).toBe(false);
    expect(
      CanvasHandoffBlockSchema.safeParse({
        ...base,
        bindingId: "not-a-uuid-v4",
      }).success,
    ).toBe(false);
  });
});

describe("RT-13: Prechecked disclaimer variants blocked before schema validation", () => {
  const tenForbiddenKeyVariants = [
    "disclaimerAccepted",
    "disclaimer_prechecked",
    "disclaimerAgreed",
    "disclaimerChecked",
    "disclaimerConfirmed",
    "acceptedDisclaimer",
    "autoAgree",
    "skipDisclaimer",
    "termsAccepted",
    "pre_checked",
  ] as const;

  const injectedValues = [true, false, 1, "true"] as const;

  it("blocks all 10 forbidden prechecked disclaimer keys at top-level with PRECHECKED_DISCLAIMER_FORBIDDEN (zero SCHEMA_INVALID fallback)", () => {
    for (const key of tenForbiddenKeyVariants) {
      for (const value of injectedValues) {
        const commitRes = prepareDualModeToolCall("nx_device_commit", {
          expected_version: "v1",
          draft_id: "draft-1",
          noPrecheckedDisclaimer: true,
          [key]: value,
        });
        expect(commitRes.ok, `nx_device_commit top-level ${key}=${String(value)}`).toBe(false);
        if (!commitRes.ok) {
          expect(commitRes.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
          expect(commitRes.errorResult.error.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
        }

        const reviewRes = prepareDualModeToolCall("nx_public_review_action", {
          rev: 1,
          review_id: "rev-1",
          action: "approve",
          noPrecheckedDisclaimer: true,
          item_verifications: [{ item_id: "i1", verified: true }],
          skip_item_by_item_verification: false,
          [key]: value,
        });
        expect(reviewRes.ok, `nx_public_review_action top-level ${key}=${String(value)}`).toBe(
          false,
        );
        if (!reviewRes.ok) {
          expect(reviewRes.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
        }
      }
    }
  });

  it("blocks all 10 forbidden prechecked disclaimer keys when deeply nested inside objects/arrays", () => {
    for (const key of tenForbiddenKeyVariants) {
      const nestedCommit = prepareDualModeToolCall("nx_device_commit", {
        expected_version: "v1",
        draft_id: "draft-1",
        noPrecheckedDisclaimer: true,
        meta: {
          auditTrail: [{ nested: { [key]: true } }],
        },
      });
      expect(nestedCommit.ok, `nested commit ${key}`).toBe(false);
      if (!nestedCommit.ok) {
        expect(nestedCommit.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
      }

      const nestedReview = prepareDualModeToolCall("nx_public_review_action", {
        rev: 1,
        review_id: "rev-1",
        action: "approve",
        noPrecheckedDisclaimer: true,
        item_verifications: [{ item_id: "i1", verified: true, extra: { [key]: "true" } }],
        skip_item_by_item_verification: false,
      });
      expect(nestedReview.ok, `nested review ${key}`).toBe(false);
      if (!nestedReview.ok) {
        expect(nestedReview.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
      }
    }
  });

  it("rejects missing or false noPrecheckedDisclaimer with PRECHECKED_DISCLAIMER_FORBIDDEN even before schema checks", () => {
    for (const badFlag of [undefined, false, "true", 1]) {
      const res = prepareDualModeToolCall("nx_device_commit", {
        draft_id: "draft-1",
        ...(badFlag !== undefined ? { noPrecheckedDisclaimer: badFlag } : {}),
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
      }
    }
  });
});

describe("Pre-invocation guardrails: UUIDv4 auto-fill, file_pointer, selection_anchor, open canvas", () => {
  it("auto-fills missing UUIDv4 idempotency_key for non-read-only tools and validates file_pointer", () => {
    const nowMs = Date.UTC(2026, 11, 26, 0, 0, 0);
    const prepared = prepareDualModeToolCall(
      "nx_device_ingest_draft",
      { file_pointer: makeValidFilePointer(nowMs) },
      { generateUuid: () => VALID_UUID, nowMs },
    );
    expect(prepared.ok).toBe(true);
    if (prepared.ok) {
      expect(prepared.autoFilledIdempotencyKey).toBe(true);
      expect(prepared.args.idempotency_key).toBe(VALID_UUID);
    }

    const badPointer = prepareDualModeToolCall(
      "nx_device_ingest_draft",
      {
        file_pointer: {
          ...makeValidFilePointer(nowMs),
          download_url: "http://insecure.example.com/file.pdf",
        },
      },
      { generateUuid: () => VALID_UUID, nowMs },
    );
    expect(badPointer.ok).toBe(false);
    if (!badPointer.ok) {
      expect(badPointer.code).toBe("FILE_POINTER_INVALID");
    }
  });

  it("rejects selection_anchor exceeding 8192 UTF-8 bytes", () => {
    const oversized = prepareDualModeToolCall(
      "nx_engineering_propose",
      {
        expected_version: "v2",
        resource_id: "res-1",
        selection_anchor: { text: "中".repeat(3000) },
      },
      { generateUuid: () => VALID_UUID },
    );
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) {
      expect(oversized.code).toBe("SELECTION_ANCHOR_TOO_LARGE");
    }
  });

  it("auto-fills idempotency_key and binding_id for nx_open_canvas_session", () => {
    let seq = 0;
    const prepared = prepareDualModeToolCall(
      "nx_open_canvas_session",
      {
        target_origin: "https://canvas.example.com",
        resource_id: "res-9",
        mode: "scoped-window",
      },
      {
        generateUuid: () => (seq++ === 0 ? VALID_UUID : SECOND_UUID),
      },
    );
    expect(prepared.ok).toBe(true);
    if (prepared.ok) {
      expect(prepared.args.idempotency_key).toBe(VALID_UUID);
      expect(prepared.args.binding_id).toBe(SECOND_UUID);
      expect(prepared.bindingId).toBe(SECOND_UUID);
    }
  });

  it("resolves prefixed and direct dual-mode tool names", () => {
    expect(resolveDualModeToolName("nx_device_commit")).toBe("nx_device_commit");
    expect(resolveDualModeToolName("nexus__nx_device_ingest_draft")).toBe("nx_device_ingest_draft");
    expect(resolveDualModeToolName("alias", "nx_public_review_action")).toBe(
      "nx_public_review_action",
    );
    expect(resolveDualModeToolName("some_other_tool")).toBeNull();
  });
});

describe("RT-14: HTTP 412 VERSION_ADVANCED, review return/verification guardrails, terminal settlement", () => {
  it("preserves HTTP 412 VERSION_ADVANCED with latest_version and human_patch_summary (never 409)", () => {
    const processed = processDualModeToolResult(
      "nx_device_commit",
      {
        idempotency_key: VALID_UUID,
        expected_version: "v3",
        draft_id: "draft-9",
        noPrecheckedDisclaimer: true,
      },
      {
        isError: true,
        error: {
          code: "VERSION_ADVANCED",
          http_status: 412,
          latest_version: "v4",
          human_patch_summary: "人工在画布中更新了外形尺寸与接线标注（已跳过 mat_l1 内部码）",
          markdown_summary: "请先审阅 v4 最新人工变更后再提交",
        },
      },
      { bindingId: SECOND_UUID },
    );

    expect(processed.ok).toBe(false);
    expect(processed.error?.code).toBe("VERSION_ADVANCED");
    expect(processed.error?.http_status).toBe(412);
    expect(processed.error?.http_status).not.toBe(409);
    expect(processed.error?.latest_version).toBe("v4");
    expect(processed.error?.human_patch_summary).toContain("人工在画布中更新了外形尺寸");
    expect(processed.error?.human_patch_summary).not.toContain("mat_l1");
  });

  it("rejects nx_public_review_action return without return_reason and approve skipping item verification", () => {
    const missingReason = prepareDualModeToolCall(
      "nx_public_review_action",
      {
        rev: 2,
        review_id: "review-1",
        action: "return",
        noPrecheckedDisclaimer: true,
        item_verifications: [{ item_id: "item-1", verified: true }],
        skip_item_by_item_verification: false,
      },
      { generateUuid: () => VALID_UUID },
    );
    expect(missingReason.ok).toBe(false);
    if (!missingReason.ok) {
      expect(missingReason.code).toBe("SCHEMA_INVALID");
    }

    const blankReason = prepareDualModeToolCall(
      "nx_public_review_action",
      {
        rev: 2,
        review_id: "review-1",
        action: "return",
        return_reason: "   ",
        noPrecheckedDisclaimer: true,
        item_verifications: [{ item_id: "item-1", verified: true }],
        skip_item_by_item_verification: false,
      },
      { generateUuid: () => VALID_UUID },
    );
    expect(blankReason.ok).toBe(false);

    const unverifiedApprove = prepareDualModeToolCall(
      "nx_public_review_action",
      {
        rev: 2,
        review_id: "review-1",
        action: "approve",
        noPrecheckedDisclaimer: true,
        item_verifications: [
          { item_id: "item-1", verified: true },
          { item_id: "item-2", verified: false },
        ],
        skip_item_by_item_verification: false,
      },
      { generateUuid: () => VALID_UUID },
    );
    expect(unverifiedApprove.ok).toBe(false);

    const skipVerificationFlag = prepareDualModeToolCall(
      "nx_public_review_action",
      {
        rev: 2,
        review_id: "review-1",
        action: "approve",
        noPrecheckedDisclaimer: true,
        item_verifications: [{ item_id: "item-1", verified: true }],
        skip_item_by_item_verification: true,
      },
      { generateUuid: () => VALID_UUID },
    );
    expect(skipVerificationFlag.ok).toBe(false);
  });

  it("auto-settles terminal state when nx_public_review_action returns terminal=true", () => {
    const processed = processDualModeToolResult(
      "nx_public_review_action",
      {
        idempotency_key: VALID_UUID,
        rev: 5,
        review_id: "review-88",
        action: "approve",
        noPrecheckedDisclaimer: true,
        item_verifications: [{ item_id: "item-1", verified: true }],
        skip_item_by_item_verification: false,
      },
      {
        review_id: "review-88",
        rev: 5,
        terminal: true,
        markdown_summary: "复核已通过并完成归档。",
        display_status_zh: "已通过归档",
        canvas_handoff: {
          resourceId: "review-88",
          resourceType: "review_record",
          title: "审核记录",
          summary: "所有条目逐项核验完成",
          rev: 5,
          anchorLabel: "审核结论",
          thumbnailUrl: "https://cdn.example.com/review.png",
          statusBadge: "已通过归档",
          actionLabel: "查看画布",
        },
      },
      { bindingId: SECOND_UUID },
    );

    expect(processed.ok).toBe(true);
    expect(processed.terminal).toBe(true);
    expect(processed.toolResult.terminal).toBe(true);
    expect(processed.toolResult.settled).toBe(true);
    expect(processed.canvasHandoffBlock?.terminal).toBe(true);
    expect(processed.canvasHandoffBlock?.jobStatus).toBe("succeeded");
    expect(processed.canvasHandoffBlock?.progressPct).toBe(100);
  });

  it("parses ACL_REVOKED, SCOPE_DENIED, and SERVICE_OFFLINE with standard hints and Chinese copy", () => {
    const acl = processDualModeToolResult(
      "nx_device_commit",
      {},
      { isError: true, error: { code: "ACL_REVOKED", http_status: 401, kill_connection: true } },
    );
    expect(acl.ok).toBe(false);
    expect(acl.error?.code).toBe("ACL_REVOKED");
    expect(acl.error?.kill_connection).toBe(true);
    expect(acl.error?.display_status_zh).toBe(DUAL_MODE_FALLBACK_COPY.statusAclRevoked);

    const scope = processDualModeToolResult(
      "nx_device_commit",
      {},
      {
        isError: true,
        error: { code: "SCOPE_DENIED", http_status: 403, reject_this_call_only: true },
      },
    );
    expect(scope.ok).toBe(false);
    expect(scope.error?.code).toBe("SCOPE_DENIED");
    expect(scope.error?.reject_this_call_only).toBe(true);

    const offline = processDualModeToolResult(
      "nx_device_ingest_draft",
      {},
      { isError: true, error: { code: "SERVICE_OFFLINE", http_status: 503 } },
    );
    expect(offline.ok).toBe(false);
    expect(offline.error?.code).toBe("SERVICE_OFFLINE");
    expect(offline.error?.http_status).toBe(503);
    expect(offline.error?.display_status_zh).toBe(DUAL_MODE_FALLBACK_COPY.statusServiceOffline);
  });
});

describe("RT-15 (Adapter): Zero internal code leak, Chinese fallback, and scoped-window exchange_code isolation", () => {
  it("strips mat_l1/doc_draft/gate_model and falls back to generic Chinese copy when absent or empty", () => {
    const legacy = ["Living", "Nexus"].join(" ");
    const dirty = `mat_l1 / doc_draft / gate_model (${legacy}) L1`;
    expect(containsInternalCodeLeak(dirty)).toBe(true);
    const cleaned = sanitizeDualModeDisplayText(dirty, DUAL_MODE_FALLBACK_COPY.statusProcessing);
    expect(cleaned).toBe(DUAL_MODE_FALLBACK_COPY.statusProcessing);
    expect(containsInternalCodeLeak(cleaned)).toBe(false);

    const processed = processDualModeToolResult(
      "nx_device_ingest_draft",
      {},
      {
        job_id: "job-7",
        markdown_summary: "当前状态：doc_draft，待处理 mat_l2 与 gate_rules",
        display_status_zh: "mat_l1",
      },
    );
    expect(processed.ok).toBe(true);
    expect(processed.toolResult.markdown_summary).not.toMatch(/mat_l|doc_draft|gate_rules/i);
    expect(processed.toolResult.display_status_zh).toBe(DUAL_MODE_FALLBACK_COPY.statusProcessing);
  });

  it("never persists exchange_code into canvasHandoffBlock or canvasOrigin for nx_open_canvas_session", () => {
    const secretCode = "one_time_secret_exchange_code_123456";
    const processed = processDualModeToolResult(
      "nx_open_canvas_session",
      {
        idempotency_key: VALID_UUID,
        binding_id: SECOND_UUID,
        target_origin: "https://canvas.example.com",
        resource_id: "res-77",
        mode: "scoped-window",
      },
      {
        exchange_code: secretCode,
        exchange_code_ttl_sec: 30,
        canvas_url: `https://canvas.example.com/view/res-77?exchange_code=${secretCode}`,
        binding_id: SECOND_UUID,
        markdown_summary: "已创建临时画布会话",
        display_status_zh: "会话就绪",
        canvas_handoff: {
          resourceId: "res-77",
          resourceType: "canvas_view",
          title: "协同画布",
          summary: "点击进入受限画布窗口",
          rev: 2,
          anchorLabel: "主视图",
          thumbnailUrl: "https://cdn.example.com/thumb.png",
          statusBadge: "会话就绪",
          actionLabel: "打开画布",
        },
      },
      { bindingId: SECOND_UUID },
    );

    expect(processed.ok).toBe(true);
    expect(processed.scopedWindow?.exchangeCode).toBe(secretCode);
    expect(processed.scopedWindow?.exchangeCodeTtlSec).toBe(30);
    expect(processed.canvasHandoffBlock?.canvasOrigin).toBe("https://canvas.example.com");
    expect(JSON.stringify(processed.canvasHandoffBlock)).not.toContain(secretCode);
  });

  it("drops unsafe svg/data/javascript thumbnails when building canvasHandoffBlock", () => {
    for (const badThumb of [
      "https://cdn.example.com/icon.svg",
      "https://cdn.example.com/icon.SVG?v=1",
      "data:image/svg+xml,<svg/>",
      "javascript:alert(1)",
    ]) {
      const processed = processDualModeToolResult(
        "nx_device_ingest_draft",
        {},
        {
          job_id: "job-bad-thumb",
          markdown_summary: "已受理",
          display_status_zh: "处理中",
          canvas_handoff: {
            resourceId: "res-bad",
            resourceType: "canvas_view",
            title: "卡片",
            summary: "摘要",
            rev: 1,
            anchorLabel: "定位",
            thumbnailUrl: badThumb,
            statusBadge: "处理中",
            actionLabel: "打开画布",
          },
        },
      );
      expect(processed.canvasHandoffBlock).toBeUndefined();
    }
  });
});

describe("connectorTool Dual-Mode guardrail integration", () => {
  it("blocks prechecked disclaimer BEFORE invoking deps.connector.execute", async () => {
    const execute = vi.fn();
    const finish = vi.fn(async (result: unknown) => result);

    const ctx = {
      deps: {
        connector: { execute },
        events: { append: vi.fn() },
      },
      run: {
        id: "run-1",
        spaceId: "space-1",
        threadId: "thread-1",
        botId: "bot-1",
        trigger: "user",
      },
      bot: { id: "bot-1" },
      thread: { id: "thread-1" },
      context: {},
      secrets: [],
    } as unknown as RunContext;

    const call = {
      name: "nx_device_commit",
      args: {
        expected_version: "v1",
        draft_id: "draft-1",
        noPrecheckedDisclaimer: true,
        disclaimerAccepted: true,
      },
      effectKey: "eff-1",
      connectorCall: { route: { toolName: "nx_device_commit", connectorId: "mcp-1" } },
      finish,
    } as unknown as ToolCall;

    const outcome = (await connectorTool(ctx, call)) as {
      isError: boolean;
      error: { code: string };
    };
    expect(execute).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(outcome.isError).toBe(true);
    expect(outcome.error.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
  });

  it("auto-fills idempotency_key, calls connector, and preserves 412 VERSION_ADVANCED", async () => {
    const capturedArgs: Record<string, unknown>[] = [];
    const execute = vi.fn(async function* (req: { args: Record<string, unknown> }) {
      capturedArgs.push(req.args);
      yield {
        type: "result" as const,
        data: {
          isError: true,
          error: {
            code: "VERSION_ADVANCED",
            http_status: 412,
            latest_version: "v9",
            human_patch_summary: "人工已在画布保存最新修订",
          },
        },
      };
    });
    const finish = vi.fn(async (result: unknown) => result);

    const ctx = {
      deps: {
        connector: { execute },
        events: { append: vi.fn() },
      },
      run: {
        id: "run-2",
        spaceId: "space-1",
        threadId: "thread-1",
        botId: "bot-1",
        trigger: "user",
      },
      bot: { id: "bot-1" },
      thread: { id: "thread-1" },
      context: {},
      secrets: [],
    } as unknown as RunContext;

    const call = {
      name: "nx_device_commit",
      args: {
        expected_version: "v8",
        draft_id: "draft-2",
        noPrecheckedDisclaimer: true,
      },
      effectKey: "eff-2",
      connectorCall: { route: { toolName: "nx_device_commit", connectorId: "mcp-1" } },
      finish,
    } as unknown as ToolCall;

    const outcome = (await connectorTool(ctx, call)) as {
      isError: boolean;
      error: { code: string; http_status: number; latest_version: string };
    };
    expect(execute).toHaveBeenCalledTimes(1);
    expect(typeof capturedArgs[0]?.idempotency_key).toBe("string");
    expect(outcome.isError).toBe(true);
    expect(outcome.error.code).toBe("VERSION_ADVANCED");
    expect(outcome.error.http_status).toBe(412);
    expect(outcome.error.latest_version).toBe("v9");
  });

  it("P2-3: blocks nx_open_canvas_session when target_origin or returned canvas_url matches torchlingOrigin", () => {
    const torchlingOrigin = "https://torchling.example.test";
    const prepBlocked = prepareDualModeToolCall(
      "nx_open_canvas_session",
      {
        target_origin: `${torchlingOrigin}/settings`,
        resource_id: "res-1",
        mode: "scoped-window",
      },
      { generateUuid: () => VALID_UUID, torchlingOrigin },
    );
    expect(prepBlocked.ok).toBe(false);
    if (!prepBlocked.ok) {
      expect(prepBlocked.code).toBe("CANVAS_ORIGIN_FORBIDDEN");
    }

    const resBlocked = processDualModeToolResult(
      "nx_open_canvas_session",
      {
        idempotency_key: VALID_UUID,
        binding_id: SECOND_UUID,
        target_origin: "https://canvas.example.com",
        resource_id: "res-1",
        mode: "scoped-window",
      },
      {
        exchange_code: "one_time_secret_exchange_code_123456",
        exchange_code_ttl_sec: 30,
        canvas_url: `${torchlingOrigin}/internal/admin`,
        binding_id: SECOND_UUID,
      },
      { bindingId: SECOND_UUID, torchlingOrigin },
    );
    expect(resBlocked.ok).toBe(false);
    expect(resBlocked.error?.code).toBe("CANVAS_ORIGIN_FORBIDDEN");
    expect(resBlocked.error?.http_status).toBe(403);
    expect(resBlocked.scopedWindow).toBeUndefined();
    expect(resBlocked.canvasHandoffBlock).toBeUndefined();

    const resAllowed = processDualModeToolResult(
      "nx_open_canvas_session",
      {
        idempotency_key: VALID_UUID,
        binding_id: SECOND_UUID,
        target_origin: "https://canvas.example.com",
        resource_id: "res-1",
        mode: "scoped-window",
      },
      {
        exchange_code: "one_time_secret_exchange_code_123456",
        exchange_code_ttl_sec: 30,
        canvas_url: "https://canvas.example.com/view/res-1",
        binding_id: SECOND_UUID,
      },
      { bindingId: SECOND_UUID, torchlingOrigin },
    );
    expect(resAllowed.ok).toBe(true);
    expect(resAllowed.scopedWindow?.canvasOrigin).toBe("https://canvas.example.com");
  });
});
