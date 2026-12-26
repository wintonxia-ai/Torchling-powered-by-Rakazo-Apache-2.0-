import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyComfySignature } from "../media/comfy-gateway-client.js";
import { createVisualStudioUpstream, visualStudioConfig } from "./upstream.js";
import { LiveVisualStudioUpstream } from "./upstream-client.js";

const sid = "session_01";
const env = {
  TORCHLING_VISUAL_STUDIO_URL: "http://127.0.0.1",
  D6_COMFY_HMAC_KEY_ID: "fixture",
  D6_COMFY_HMAC_SECRET: randomUUID(),
};
function fixture(...responses: unknown[]) {
  const request = vi.fn<typeof fetch>(async () => {
    const next = responses.shift();
    if (!next) throw new Error("Unexpected upstream request");
    return next instanceof Response ? next : Response.json(next);
  });
  vi.stubGlobal("fetch", request);
  return { live: new LiveVisualStudioUpstream(env), request };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("visual gateway wire format", () => {
  it("keeps API and worker disabled unless an explicit mode and all live settings are present", () => {
    expect(createVisualStudioUpstream()).toBeNull();
    expect(createVisualStudioUpstream(visualStudioConfig(env))).toBeNull();
    for (const mode of ["live", "hybrid"]) {
      const input = { ...env, TORCHLING_VISUAL_STUDIO_MODE: mode };
      for (const name of Object.keys(env)) {
        expect(
          createVisualStudioUpstream(visualStudioConfig({ ...input, [name]: "  " })),
        ).toBeNull();
      }
      expect(createVisualStudioUpstream(visualStudioConfig(input))).toBeInstanceOf(
        LiveVisualStudioUpstream,
      );
    }
    expect(() =>
      createVisualStudioUpstream({
        ...env,
        TORCHLING_VISUAL_STUDIO_MODE: "live",
        TORCHLING_VISUAL_STUDIO_URL: "https://example.invalid",
      }),
    ).toThrow();
  });
  it.each([true, false])(
    "accepts wrapped=%s and projects only approved fields",
    async (wrapped) => {
      const session = { session_id: sid, extra: "ignored" };
      const draft = { session_id: sid, draft_id: "draft_01", round_no: 1, extra: "ignored" };
      const ref = { ref_id: "reference_01", title: "Sky", elements: [] };
      const { live } = fixture(
        wrapped ? { ok: true, session } : session,
        wrapped ? { ok: true, draft } : draft,
        wrapped
          ? { ok: true, cards: [{ ...ref, extra: "ignored" }] }
          : { session_id: sid, references: [ref] },
      );
      expect(await live.create({})).toBe(sid);
      expect(await live.iterate(sid, { baseRoundNo: 0, prompt: "Sky" }, "first")).toEqual({
        session_id: sid,
        draft_id: "draft_01",
        round_no: 1,
      });
      expect(await live.references(sid, "sky")).toEqual({ session_id: sid, references: [ref] });
    },
  );
  it("signs the serialized sketch, preserving the round fence and the retry key", async () => {
    const { live, request } = fixture({ ok: true, draft: { round_no: 4, draft_id: "draft_04" } });
    await live.iterate(
      sid,
      {
        baseRoundNo: 3,
        underlayTarget: "draft:2",
        sketchGroups: [
          {
            id: "grp_1",
            colorSlot: 1,
            note: "加亮",
            strokes: [
              [
                { x: 0, y: 1 },
                { x: 0.25, y: 0.75 },
              ],
            ],
          },
        ],
        wantElements: [{ refId: "ref_a", elementId: "sky" }],
      },
      "same-key",
    );
    const [url, init] = request.mock.calls[0]!;
    const path = `/api/v4/sessions/${sid}/iterate`;
    expect(url).toBe(env.TORCHLING_VISUAL_STUDIO_URL + path);
    expect(init?.redirect).toBe("error");
    const headers = new Headers(init?.headers);
    const body = String(init?.body);
    expect(headers.get("Idempotency-Key")).toBe("same-key");
    expect(JSON.parse(body)).toEqual({
      expected_round_no: 3,
      sketch_target: "draft:2",
      sketch_groups: [
        {
          id: "grp_1",
          index: 1,
          color: "red",
          color_name: "红色",
          label: "加亮",
          strokes: [
            {
              tool: "pen",
              width: 3,
              points: [
                [0, 1],
                [0.25, 0.75],
              ],
            },
          ],
        },
      ],
      want_elements: [{ ref_id: "ref_a", element_id: "sky" }],
    });
    expect(
      verifyComfySignature({
        method: "POST",
        path,
        body,
        nonce: headers.get("X-TL-Nonce")!,
        timestamp: headers.get("X-TL-Timestamp")!,
        signature: headers.get("X-TL-Signature")!,
        secret: env.D6_COMFY_HMAC_SECRET,
      }),
    ).toBe(true);
  });
  it("never accepts mismatched session envelopes, false success or a forged reference path", async () => {
    const session = { session_id: sid };
    const { live } = fixture(
      { ok: false, session },
      { ok: true, session_id: "other_01", draft: { draft_id: "draft_01", round_no: 1 } },
      { ok: true, session: { session_id: "other_01" } },
      {
        ok: true,
        cards: [{ id: "ref_a", title: "Sky", asset_url: "/api/v4/references/assets/ref_b" }],
      },
      { ok: true, cards: [{ id: "../raw", title: "Sky" }] },
    );
    await expect(live.create({})).rejects.toThrow();
    await expect(live.iterate(sid, { baseRoundNo: 0 }, "test")).rejects.toThrow();
    await expect(live.references(sid)).rejects.toThrow();
    await expect(live.references(sid, "sky")).rejects.toThrow();
    await expect(live.references(sid, "sky")).rejects.toThrow();
  });
  it("binds only the latest successful card list to the requesting session", async () => {
    const session = { ok: true, session: { session_id: sid } };
    const ids = ["ref_a", "ref_b", "ref_c", "ref_d"];
    const { live, request } = fixture(
      {
        ok: true,
        cards: ids.map((id) => ({ id, title: id, asset_path: `/api/v4/references/assets/${id}` })),
      },
      session,
      { ok: true, session: { session_id: "other_01" } },
      new Response("png"),
      { ok: true, cards: [] },
      session,
    );
    const found = await live.references(sid, "garden");
    expect(found.references.map((c) => c.ref_id)).toEqual(ids);
    expect(await live.references(sid)).toEqual(found);
    expect((await live.references("other_01")).references).toEqual([]);
    await live.preview(sid, "ref_a", "reference");
    expect(request.mock.calls[3]?.[0]).toBe(
      `${env.TORCHLING_VISUAL_STUDIO_URL}/api/v4/references/assets/ref_a`,
    );
    await live.references(sid, "empty");
    expect((await live.references(sid)).references).toEqual([]);
  });
  it("uses cold-start timeouts for generation and approval only", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { live } = fixture(
      { session_id: sid },
      { draft_id: "draft_001", round_no: 1 },
      { references: [] },
      new Response("png"),
      {
        round_no: 1,
        final_sha256: "a".repeat(64),
        recipe_sha256: "b".repeat(64),
        cleanup_token: "test",
      },
      { remaining_cache_bytes: 0 },
    );
    await live.create({ initialPrompt: "Sky" });
    await live.iterate(sid, { baseRoundNo: 0 }, "first");
    await live.references(sid, "sky");
    await live.preview(sid, "draft_001", "preview", 1);
    await live.approve(sid, { expected_round_no: 1, defer_cleanup: true }, "approve");
    await live.commitCleanup(sid, "test");
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([
      180_000, 180_000, 30_000, 30_000, 180_000, 30_000,
    ]);
  });
});
