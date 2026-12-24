import { createHash } from "node:crypto";
import { createCadPreviewVectors } from "@rakazo/contracts/cad-preview";
import { afterEach, expect, it, vi } from "vitest";
import { permitsPart, resources } from "./cad-resources";

afterEach(() => {
  vi.unstubAllGlobals();
});
const meta = { ext: "eml", mime: "message/rfc822", label: "x", size: 32 };
const sha256 = createHash("sha256").update("abc").digest("hex");
const access = () =>
  resources("extra", meta, { route: "local", parts: [], warnings: [] }, undefined, {
    pages: ["extra"],
    manifest: { "eml-worker": { sha256, size: 3, mime: "text/javascript" } },
  });
it("rejects paths, sibling workers and unlisted output kinds", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  for (const bad of ["../path", "msg-worker", "ifc-js", "font-sc-120"])
    await expect(access().asset(bad as never, new AbortController().signal)).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  const { manifest } = createCadPreviewVectors();
  const summary = { route: "cloud" as const, parts: manifest.parts, warnings: [] };
  expect(permitsPart("cadcloud", summary, "front")).toBe(true);
  for (const kind of ["glb", "dxf", "thumb", "../bom", "https://example.invalid"])
    expect(permitsPart("cadcloud", summary, kind)).toBe(false);
  expect(permitsPart("extra", summary, "bom")).toBe(false);
});
it("checks bytes, MIME and digest with no redirects or credentials", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  for (const [body, mime] of [
    ["aa", "text/javascript"],
    ["abcd", "text/javascript"],
    ["xyz", "text/javascript"],
    ["abc", "text/html"],
    ["abc", "text/javascript"],
  ] as const) {
    fetcher.mockResolvedValueOnce(new Response(body, { headers: { "content-type": mime } }));
    const result = access().asset("eml-worker", new AbortController().signal);
    if (body === "abc" && mime === "text/javascript")
      expect(new TextDecoder().decode(await result)).toBe("abc");
    else await expect(result).rejects.toThrow();
  }
  expect(fetcher).toHaveBeenCalledWith(
    `/cad-assets/${sha256}.js`,
    expect.objectContaining({ mode: "same-origin", credentials: "omit", redirect: "error" }),
  );
});
