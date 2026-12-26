import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { CompanionSkillSlotId, TorchlingCompanionBridge } from "../companion-bridge/index.js";
import { COMPANION_SKILL_SLOT_IDS } from "../companion-bridge/index.js";
import { CanvasHandoffSchema } from "../dual-mode/index.js";
import {
  CanvasHandoffBlockSchema,
  MessageBlock,
  VisualStudioCardBlockSchema,
} from "../threads/message-blocks.js";
import {
  SAFE_VISUAL_ID_RE,
  VisualApproveRequestSchema,
  VisualCardSchema,
  VisualCreateSessionRequestSchema,
  VisualIdSchema,
  VisualIterateRequestSchema,
  VisualReferenceItemSchema,
  VisualRoundSummarySchema,
  VisualSessionSchema,
  VisualSketchGroupSchema,
  visualPreviewPath,
  visualReferencePreviewPath,
} from "./index.js";

const sessionId = "session_01";
const draftId = "draft-01";
const previewUrl = visualPreviewPath(sessionId, draftId);
const card = {
  sessionId,
  title: "Studio",
  status: "draft",
  currentRoundNo: 1,
  stateVersion: 3,
  previewUrl,
};
const round = {
  roundNo: 1,
  draftId,
  previewUrl,
  updatedBy: "Alex",
  updatedAt: "2026-12-25T00:00:00Z",
};
const scope = { scopeType: "bot_thread", threadId: "thread", botId: "bot" };
const session = {
  ...card,
  scope,
  cardMessageId: "message",
  busy: false,
  versions: [round],
  references: [],
  permissions: { canCreate: true, canView: true, canIterate: true, canApprove: false },
};
const approval = { baseRoundNo: 3, targetRoundNo: 1, ignoredUnsent: true };

describe("Visual studio wire contracts", () => {
  it.each([
    "sketch_groups",
    "want_elements",
    "avoid_elements",
    "seed",
    "denoise",
    "approverRule",
    "approvedBy",
    "finalFileId",
    "sketchGroups",
    "wantElements",
    "avoidElements",
    "cleanupToken",
    "prompt",
    "raw_url",
  ])("refuses approval field %s, including explicit null", (field) => {
    expect(VisualApproveRequestSchema.safeParse({ ...approval, [field]: null }).success).toBe(
      false,
    );
  });
  it("approves an existing historical round with no draft payload", () => {
    expect(VisualApproveRequestSchema.parse(approval)).toEqual(approval);
    for (const targetRoundNo of [0, 1.5, 4, "2"]) {
      expect(VisualApproveRequestSchema.safeParse({ ...approval, targetRoundNo }).success).toBe(
        false,
      );
    }
  });
  it.each([
    "../raw",
    "..%2fraw",
    "%252e%252e%252fRAW",
    "draft000/RAW",
    "a".repeat(65),
    "a",
    "aaaaaaa\n",
    "draft_01?path=x",
    "draft_01\\raw",
  ])("rejects path input %s", (value) => {
    expect(SAFE_VISUAL_ID_RE.test(value)).toBe(false);
    expect(VisualIdSchema.safeParse(value).success).toBe(false);
    expect(() => visualPreviewPath(value, draftId)).toThrow();
    expect(() => visualPreviewPath(sessionId, value)).toThrow();
    expect(() => visualReferencePreviewPath(value, "ref_0001")).toThrow();
    expect(() => visualReferencePreviewPath(sessionId, value)).toThrow();
    expect(
      VisualReferenceItemSchema.safeParse({ refId: value, title: "Book", elements: [] }).success,
    ).toBe(false);
  });
  it("allows short safe ids for references only", () => {
    for (const refId of [
      "ab",
      "ref_a",
      "ref_b",
      "ref_c",
      "ref_d",
      "a".repeat(7),
      "A-0_".repeat(16),
    ]) {
      const previewUrl = visualReferencePreviewPath(sessionId, refId);
      expect(
        VisualReferenceItemSchema.parse({ refId, title: "Book", elements: [], previewUrl }).refId,
      ).toBe(refId);
      expect(
        VisualIterateRequestSchema.parse({
          baseRoundNo: 0,
          referenceId: refId,
          wantElements: [{ refId, elementId: "sky" }],
        }).referenceId,
      ).toBe(refId);
      if (refId.length < 8) {
        expect(VisualIdSchema.safeParse(refId).success).toBe(false);
        expect(() => visualPreviewPath(sessionId, refId)).toThrow();
      }
    }
  });
  it("admits only same-session preview routes and strict nested data", () => {
    expect(VisualSessionSchema.parse(session)).toEqual(session);
    expect(VisualSessionSchema.safeParse({ ...session, sessionId: "../raw" }).success).toBe(false);
    expect(
      VisualSessionSchema.safeParse({ ...session, versions: [{ ...round, draftId: "%2fraw" }] })
        .success,
    ).toBe(false);
    expect(
      VisualSessionSchema.safeParse({ ...session, cardMessageId: "https://example.invalid" })
        .success,
    ).toBe(false);
    expect(VisualIdSchema.parse("A-0_".repeat(16))).toHaveLength(64);
    for (const url of [
      `https://example.invalid:${8446}/preview`,
      `${previewUrl}/../raw`,
      `${previewUrl}?q=1`,
      previewUrl.replace("preview", "%72aw"),
      previewUrl.replace(draftId, "draft_02"),
    ]) {
      expect(VisualRoundSummarySchema.safeParse({ ...round, previewUrl: url }).success).toBe(false);
    }
    expect(
      VisualSessionSchema.safeParse({
        ...session,
        versions: [{ ...round, previewUrl: visualPreviewPath("other_01", draftId) }],
      }).success,
    ).toBe(false);
    expect(
      VisualSessionSchema.safeParse({ ...session, versions: [{ ...round, raw_url: "secret" }] })
        .success,
    ).toBe(false);
    expect(
      VisualSessionSchema.safeParse({
        ...session,
        permissions: { ...session.permissions, raw: true },
      }).success,
    ).toBe(false);
    expect(
      VisualReferenceItemSchema.safeParse({
        refId: "ref_0001",
        title: "Book",
        elements: [],
        raw: "file",
      }).success,
    ).toBe(false);
    expect(
      VisualCreateSessionRequestSchema.safeParse({ ...scope, approverUserIds: ["user"] }).success,
    ).toBe(false);
  });
  it("binds a reference preview to its session and reference, independently of draft routes", () => {
    const refId = "ref_0001";
    const url = visualReferencePreviewPath(sessionId, refId);
    expect(url).toBe(
      `/api/v1/torchling/visual-studio/sessions/${sessionId}/references/${refId}/preview`,
    );
    const item = { refId, title: "Book", elements: [] };
    expect(VisualReferenceItemSchema.parse(item)).toEqual(item);
    const references = [{ ...item, previewUrl: url }];
    expect(VisualSessionSchema.parse({ ...session, references }).references).toEqual(references);
    for (const invalid of [
      visualPreviewPath(sessionId, refId),
      visualReferencePreviewPath(sessionId, "ref_0002"),
      `https://example.invalid${url}`,
      `${url}?x=1`,
      url.replace("/preview", "/raw"),
      url.replace(sessionId, "..%2fraw"),
    ]) {
      expect(VisualReferenceItemSchema.safeParse({ ...item, previewUrl: invalid }).success).toBe(
        false,
      );
    }
    expect(
      VisualRoundSummarySchema.safeParse({
        ...round,
        previewUrl: visualReferencePreviewPath(sessionId, draftId),
      }).success,
    ).toBe(false);
    expect(
      VisualSessionSchema.safeParse({
        ...session,
        references: [{ ...item, previewUrl: visualReferencePreviewPath("other_01", refId) }],
      }).success,
    ).toBe(false);
  });
  it.each([scope, { scopeType: "managed_group", groupId: "group" }])(
    "accepts an optional initial brief only on $scopeType creation",
    (target) => {
      expect(VisualCreateSessionRequestSchema.parse(target)).toEqual(target);
      const initialPrompt = "x".repeat(4000);
      expect(
        VisualCreateSessionRequestSchema.parse({
          ...target,
          title: " Book ",
          initialPrompt: ` ${initialPrompt} `,
        }),
      ).toEqual({ ...target, title: "Book", initialPrompt });
      for (const fields of [
        { title: " " },
        { title: "x".repeat(161) },
        { initialPrompt: "  " },
        { initialPrompt: "x".repeat(4001) },
        { approverUserIds: ["bob"] },
        { approvedBy: "bob" },
      ]) {
        expect(VisualCreateSessionRequestSchema.safeParse({ ...target, ...fields }).success).toBe(
          false,
        );
      }
      expect(
        VisualSessionSchema.safeParse({
          ...session,
          scope: { ...target, initialPrompt: "private" },
        }).success,
      ).toBe(false);
    },
  );
  it("bounds merge slots and accepts only valid element IDs", () => {
    const slots = Array.from({ length: 32 }, (_, i) => `slot_${i}`);
    const request = { baseRoundNo: 1, allowMergeSlots: slots };
    expect(VisualIterateRequestSchema.parse(request)).toEqual(request);
    for (const allowMergeSlots of [
      [...slots, "extra"],
      ["../raw"],
      [""],
      ["x".repeat(65)],
      "slot",
    ]) {
      expect(VisualIterateRequestSchema.safeParse({ ...request, allowMergeSlots }).success).toBe(
        false,
      );
    }
  });
  it("accepts only the three sanitized labels in optional round details", () => {
    const details = { engineLabel: "Studio", privacyLabel: "Private", changeSummary: "Brighter" };
    expect(VisualRoundSummarySchema.parse({ ...round, details }).details).toEqual(details);
    for (const invalid of [
      { ...details, raw_url: "hidden" },
      { ...details, engineLabel: " " },
      { ...details, privacyLabel: "https://example.invalid" },
      { ...details, changeSummary: "x".repeat(161) },
      { engineLabel: "Studio" },
    ]) {
      expect(VisualRoundSummarySchema.safeParse({ ...round, details: invalid }).success).toBe(
        false,
      );
    }
  });
  it("requires a non-negative integer base and keeps historical underlays on the same timeline", () => {
    for (const baseRoundNo of [undefined, null, -1, 1.1, "1", NaN]) {
      expect(VisualIterateRequestSchema.safeParse({ baseRoundNo }).success).toBe(false);
    }
    expect(VisualIterateRequestSchema.parse({ baseRoundNo: 0, prompt: "" }).baseRoundNo).toBe(0);
    expect(
      VisualIterateRequestSchema.parse({ baseRoundNo: 3, underlayTarget: "draft:1" })
        .underlayTarget,
    ).toBe("draft:1");
    for (const underlayTarget of ["draft:0", "draft:4", "draft:01", "draft:1/../raw"]) {
      expect(VisualIterateRequestSchema.safeParse({ baseRoundNo: 3, underlayTarget }).success).toBe(
        false,
      );
    }
    const element = { refId: "ref_0001", elementId: "e1" };
    expect(
      VisualIterateRequestSchema.safeParse({
        baseRoundNo: 2,
        wantElements: [element],
        avoidElements: [element],
      }).success,
    ).toBe(false);
  });
  it("bounds sketch points and semantic slots", () => {
    const group = { id: "a", colorSlot: 1, strokes: [[{ x: 0, y: 1 }]] };
    for (const colorSlot of [0, 1, 2, 3, 4, 5, 6, 2.5]) {
      expect(VisualSketchGroupSchema.safeParse({ ...group, colorSlot }).success).toBe(
        [1, 2, 3, 4, 5].includes(colorSlot),
      );
    }
    for (const x of [-0.001, 1.001, Infinity]) {
      expect(
        VisualSketchGroupSchema.safeParse({ ...group, strokes: [[{ x, y: 1 }]] }).success,
      ).toBe(false);
    }
  });
  it("separates the native slot from external handoffs at runtime and in the type surface", () => {
    expect(COMPANION_SKILL_SLOT_IDS).toEqual(["visual-studio"]);
    expect(Object.isFrozen(COMPANION_SKILL_SLOT_IDS)).toBe(true);
    expectTypeOf<CompanionSkillSlotId>().toEqualTypeOf<"visual-studio">();
    expectTypeOf<TorchlingCompanionBridge["version"]>().toEqualTypeOf<"1.0">();
    const block = { kind: "visual_studio_card", ...card };
    expect(MessageBlock.parse(block)).toEqual(block);
    expect(CanvasHandoffSchema.safeParse(block).success).toBe(false);
    expect(CanvasHandoffBlockSchema.safeParse(block).success).toBe(false);
    for (const field of ["canvasOrigin", "exchange_code", "url", "iframe", "bindingId", "raw"]) {
      expect(
        VisualStudioCardBlockSchema.safeParse({ ...block, [field]: "unexpected" }).success,
      ).toBe(false);
    }
    for (const path of [
      "../companion-bridge/types.ts",
      "../companion-bridge/index.ts",
      "schemas.ts",
    ]) {
      expect(readFileSync(new URL(path, import.meta.url), "utf8")).not.toMatch(
        /dual-mode|CanvasHandoff|exchange_code|iframe/i,
      );
    }
  });
  it("only exposes complete asset pairs on approved cards and never mixes them with previews", () => {
    const assets = {
      finalEntryId: "bed3ed9d-42bd-4f58-897b-41c859260903",
      recipeEntryId: "9c362dda-859f-4cfd-a814-e07e0407e111",
    };
    const approved = { ...card, status: "approved", approvedRoundNo: 1, ...assets };
    expect(VisualCardSchema.safeParse({ ...card, ...assets }).success).toBe(false);
    expect(VisualCardSchema.safeParse(approved).success).toBe(false);
    expect(VisualCardSchema.safeParse({ ...approved, previewUrl: undefined }).success).toBe(true);
    expect(
      VisualCardSchema.safeParse({ ...approved, previewUrl: undefined, recipeEntryId: undefined })
        .success,
    ).toBe(false);
  });
});
