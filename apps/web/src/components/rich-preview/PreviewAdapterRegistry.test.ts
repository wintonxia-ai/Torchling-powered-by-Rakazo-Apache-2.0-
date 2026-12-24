import { expect, it, vi } from "vitest";
import { previews, rangeSource, segmentLimit } from "./PreviewAdapterRegistry";

it("keeps existing editors and routes only the new read-only formats before opening a stream", () => {
  const choose = (ext: string, mode: "view" | "edit" = "view", size = 16, mime = "text/csv") =>
    previews.resolve({ ext, size, mime, label: "交付" }, mode);
  for (const ext of ["glb", "GLTF", "obj", "3mf", "stl"]) expect(choose(ext, "edit")).toBe("model");
  for (const ext of ["ZIP", "ofd", "svg", "tiff", "heic", "drawio", "xmind", "csv"])
    expect(choose(ext)).toBe("formats");
  for (const ext of ["xlsx", "md", "ts", "docx", "pptx", "pdf", "csv"])
    expect(choose(ext, "edit")).toBeUndefined();
  for (const [id, exts] of Object.entries({
    cad2d: ["dxf"],
    cad3d: ["step", "stp", "iges", "igs"],
    cadcloud: ["DWG"],
    bim: ["IFC"],
    extra: ["vsdx", "eml", "msg", "7z", "rar", "mpp"],
  }))
    for (const ext of exts) expect(choose(ext, "edit")).toBe(id);
  expect(choose("ifczip")).toBeUndefined();
  expect(choose("csv", "edit", segmentLimit + 1)).toBe("formats");
  expect(choose("csv", "edit", 45, "text/csv; charset=GB18030")).toBe("formats");
});
it("reads bounded segments only and never accepts whole, inconsistent or truncated responses", async () => {
  const signal = new AbortController().signal;
  const get = vi.fn<() => Promise<Response>>();
  const src = rangeSource(10, get);
  await expect(src.read(9, 2, signal)).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
  for (const [status, range, body] of [
    [200, "bytes 8-9/10", "ab"],
    [416, "bytes */10", ""],
    [206, "bytes 8-9/20", "ab"],
    [206, "bytes 8-9/10", "a"],
    [206, "bytes 8-9/10", "abc"],
  ] as const) {
    get.mockResolvedValueOnce(new Response(body, { status, headers: { "content-range": range } }));
    await expect(src.read(8, 2, signal)).rejects.toThrow();
  }
  get.mockResolvedValueOnce(
    new Response("ab", { status: 206, headers: { "content-range": "bytes 8-9/10" } }),
  );
  expect(new TextDecoder().decode(await src.read(8, 2, signal))).toBe("ab");
  expect(get).toHaveBeenLastCalledWith("bytes=8-9", signal);
});
