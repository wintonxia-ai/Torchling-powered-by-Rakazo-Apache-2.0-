import { expect, it } from "vitest";
import { LibreDwgProvider } from "./index.js";

const signal = new AbortController().signal,
  input = (async function* () {
    yield Buffer.from("AC1027");
  })();
it("sanitizes partial imports and never returns tool paths", async () => {
  const provider = new LibreDwgProvider(async () => ({
    exit: 0,
    stderr: Buffer.from("/private/name TCH_Wall AEC proxy skipped 4 missing font"),
    dxf: Buffer.from("DXF"),
  }));
  const value = await provider.convert({ version: "AC1027", signal, input });
  expect(value).toMatchObject({
    ok: true,
    diagnostics: {
      quality: "partial",
      skipped: 4,
      warnings: ["tianzheng", "aec", "proxy_object", "missing_font", "skipped_objects"],
    },
  });
  expect(JSON.stringify(value)).not.toContain("private");
});
it("does not start an unsupported version or return failed CLI output", async () => {
  const p = new LibreDwgProvider(async () => ({ exit: 1, stderr: Buffer.from("proxy") }));
  expect(await p.convert({ version: "AC9999", signal, input })).toMatchObject({
    ok: false,
    reason: "unsupported_version",
    diagnostics: { warnings: ["high_version"] },
  });
  expect(await p.convert({ version: "AC1027", signal, input })).toMatchObject({
    ok: false,
    reason: "conversion_failed",
  });
  await expect(
    p.convert({ version: "AC1027", input, signal: AbortSignal.abort() }),
  ).rejects.toThrow();
});
