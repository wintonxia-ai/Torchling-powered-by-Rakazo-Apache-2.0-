import { crc32 } from "node:zlib";
import { inspectContent } from "@rakazo/adapters/doc-engine";
import { visualPreviewPath, visualReferencePreviewPath } from "@rakazo/contracts/visual-studio";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MockVisualStudioUpstream } from "./mock-upstream.js";
import {
  sanitizeRecipe,
  sanitizeReferences,
  sanitizeRound,
  sha256,
  validateFinal,
  validatePreview,
} from "./sanitizer.js";
import { LiveVisualStudioUpstream } from "./upstream-client.js";

const sid = "session_01",
  draft = "draft_001",
  ref = "reference_01";
const download = (bytes: Buffer) => ({ bytes, digest: sha256(bytes) });
describe("VETO-01 and VETO-03", () => {
  it("projects nested metadata and rebuilds both relative preview paths", () => {
    const hostile = `https://private.invalid:${8446}/raw`;
    const injection = {
      raw: "original",
      raw_url: hostile,
      previewUrl: hostile,
      nodes: [{ token: "private" }],
    };
    const refs = sanitizeReferences(sid, {
      ...injection,
      references: [
        {
          ...injection,
          ref_id: ref,
          title: hostile,
          elements: [{ ...injection, id: "sky", label: "天空" }],
        },
      ],
    });
    const round = sanitizeRound(sid, 0, "Alice", {
      ...injection,
      draft_id: draft,
      round_no: 1,
      element_tags: ["天空", hostile],
      details: {
        ...injection,
        engine_label: "预览",
        privacy_label: hostile,
        change_summary: "已更新",
      },
    });
    expect(refs[0]?.previewUrl).toBe(visualReferencePreviewPath(sid, ref));
    expect(round.summary.previewUrl).toBe(visualPreviewPath(sid, draft));
    expect(JSON.stringify({ round, refs })).not.toMatch(/raw|8446|https?:|nodes|original/);
    expect(round.elementTags).toEqual(["天空"]);
    expect(() => sanitizeRound(sid, 1, "Alice", { draft_id: draft, round_no: 1 })).toThrow();
    expect(() =>
      sanitizeReferences(sid, { session_id: "other_session", references: [] }),
    ).toThrow();
  });
  it.each(["image/png", "image/svg+xml", "image/svgz", "image/webp", "image/jpeg"])(
    "rejects disguised SVG under %s",
    (mime) => {
      expect(() =>
        validatePreview({ bytes: Buffer.from("<svg onload='alert(1)'/>"), mime }),
      ).toThrow();
    },
  );
  it("allows square and portrait references only within the reference envelope and verifies PNG integrity", async () => {
    const upstream = new MockVisualStudioUpstream();
    const id = await upstream.create({});
    const draft = await upstream.iterate(id, { baseRoundNo: 0 }, "first");
    const image = await upstream.preview(id, draft.draft_id, "preview");
    const { bytes } = image;
    for (const [w, h] of [
      [1024, 1024],
      [720, 1920],
      [1921, 720],
      [720, 1921],
    ] as const) {
      bytes.writeUInt32BE(w, 16);
      bytes.writeUInt32BE(h, 20);
      bytes.writeUInt32BE(crc32(bytes.subarray(12, 29)), 29);
      if (Math.max(w, h) > 1920) expect(() => validatePreview(image, "reference")).toThrow();
      else expect(validatePreview(image, "reference")).toBe(bytes);
      expect(() => validatePreview(image)).toThrow();
    }
    bytes.writeUInt32BE(720, 20);
    expect(() => validatePreview(image, "reference")).toThrow("UPSTREAM_PNG_INVALID");
    expect(() =>
      validatePreview({ ...image, bytes: Buffer.alloc(8 * 1024 * 1024 + 1) }, "reference"),
    ).toThrow("INVALID_PREVIEW");
  });
  it("requires a watermarked 720p draft and a different 1080p PNG ending exactly at IEND", async () => {
    const upstream = new MockVisualStudioUpstream();
    const id = await upstream.create({});
    const turn = await upstream.iterate(id, { baseRoundNo: 0 }, "first");
    const receipt = await upstream.approve(
      id,
      { expected_round_no: 1, defer_cleanup: true },
      "key",
    );
    const draft = validatePreview(await upstream.preview(id, turn.draft_id, "preview"));
    expect(draft.readUInt32BE(20)).toBe(720);
    expect(draft.includes("Watermark")).toBe(true);
    const final = validateFinal(await upstream.download(id, "final"), receipt.final_sha256);
    expect(final.readUInt32BE(16)).toBe(1920);
    expect(final.readUInt32BE(20)).toBe(1080);
    expect(final.toString("ascii", -8 + final.length, final.length - 4)).toBe("IEND");
    expect(final.includes("Watermark")).toBe(false);
    expect(() => validatePreview({ bytes: final, mime: "image/png" })).toThrow();
    expect(() => validateFinal(download(draft), sha256(draft))).toThrow();
    const dirty = download(Buffer.concat([final, Buffer.of(0)]));
    expect(() => validateFinal(dirty, dirty.digest)).toThrow("UPSTREAM_PNG_IEND_INVALID");
    expect(() => validateFinal({ ...download(final), digest: "" }, receipt.final_sha256)).toThrow(
      "UPSTREAM_HASH_MISMATCH",
    );
    await upstream.commitCleanup(id, receipt.cleanup_token);
    await upstream.commitCleanup(id, receipt.cleanup_token);
    await expect(upstream.download(id, "final")).rejects.toThrow();
    await expect(upstream.preview(id, turn.draft_id, "preview")).rejects.toThrow();
  });
  it("checks original recipe hashes, removes private nested fields and rejects script-bearing text", () => {
    const source = download(
      Buffer.from(
        JSON.stringify({
          round_no: 1,
          seed: 43,
          prompt: "<script>run()</script>",
          model: "a onclick=1",
          negative_prompt: "https://host.invalid",
          token: "secret",
          workflow: { node: 1 },
        }),
      ),
    );
    expect(() => sanitizeRecipe(source, "bad", 1)).toThrow();
    expect(() => sanitizeRecipe(source, source.digest, 2)).toThrow();
    const safe = sanitizeRecipe(source, source.digest, 1);
    expect(JSON.parse(safe.toString())).toEqual({ seed: 43, round_no: 1 });
    expect(() => inspectContent("recipe.json", safe)).not.toThrow();
  });
});

describe("live transport, offline", () => {
  afterEach(() => vi.unstubAllGlobals());
  const env = {
    TORCHLING_VISUAL_STUDIO_URL: "http://127.0.0.1",
    D6_COMFY_HMAC_KEY_ID: "test",
    D6_COMFY_HMAC_SECRET: "test",
  };
  it("uses the static origin, signed approved round and exact idempotency key", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        round_no: 1,
        final_sha256: sha256("png"),
        recipe_sha256: sha256("json"),
        cleanup_token: "test",
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const live = new LiveVisualStudioUpstream(env);
    await live.approve(sid, { expected_round_no: 1, defer_cleanup: true }, "same");
    expect(fetch).toHaveBeenCalledWith(
      `http://127.0.0.1/api/v4/sessions/${sid}/approve`,
      expect.objectContaining({
        redirect: "error",
        headers: expect.objectContaining({
          "X-TL-Signature": expect.any(String),
          "Idempotency-Key": "same",
        }),
        body: JSON.stringify({ expected_round_no: 1, defer_cleanup: true }),
      }),
    );
    expect(fetch).toHaveBeenCalledOnce();
    expect(
      () =>
        new LiveVisualStudioUpstream({
          ...env,
          TORCHLING_VISUAL_STUDIO_URL: "https://example.invalid",
        }),
    ).toThrow();
  });
  it("requests reference assets by ID and drafts by session round on D6 v4.2.0", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("image"));
    vi.stubGlobal("fetch", fetch);
    const live = new LiveVisualStudioUpstream(env);
    await live.preview(sid, ref, "reference");
    await live.preview(sid, draft, "preview", 7);
    await live.preview(sid, draft, "clean", 7);
    await live.preview(sid, draft, "legend", 7);
    const root = `${env.TORCHLING_VISUAL_STUDIO_URL}/api/v4`;
    const round = `${root}/sessions/${sid}/drafts/7`;
    expect(fetch.mock.calls.map(([url, init]) => [init?.method, url])).toEqual([
      ["GET", `${root}/references/assets/${ref}`],
      ["GET", `${round}/preview`],
      ["GET", `${round}/sketch/clean`],
      ["GET", `${round}/sketch/legend`],
    ]);
  });
  it("rejects traversal and invalid round numbers before fetching", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const live = new LiveVisualStudioUpstream(env);
    await expect(live.preview(sid, "../raw", "reference")).rejects.toThrow();
    await expect(live.preview(sid, "../raw", "preview", 1)).rejects.toThrow();
    for (const round of [undefined, 0, -1, 1.5, "1", 2147483648]) {
      await expect(live.preview(sid, draft, "preview", round as number)).rejects.toThrow();
    }
    await expect(live.preview(sid, draft, "legend", 0)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("bounds streamed JSON even without Content-Length", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(1024 * 1024));
              c.enqueue(Uint8Array.of(1));
              c.close();
            },
          }),
        ),
    );
    await expect(new LiveVisualStudioUpstream(env).references(sid)).rejects.toMatchObject({
      code: "artifact_too_large",
    });
  });
});
