import type {
  CadDiagnosticCode,
  DwgConversionInput,
  DwgConversionResult,
  IDwgConverterProvider,
} from "@rakazo/contracts/cad-preview";
import {
  dwgCapabilities,
  dwgConversionInput,
  dwgConversionResult,
} from "@rakazo/contracts/cad-preview";
export const cliCapabilities = dwgCapabilities.parse({
  version: "0.15",
  versions: [
    "AC1009",
    "AC1012",
    "AC1014",
    "AC1015",
    "AC1018",
    "AC1021",
    "AC1024",
    "AC1027",
    "AC1032",
  ],
  output: "dxf",
});
export function diagnoseDwg(version: string, stderr: Uint8Array) {
  const log = Buffer.from(stderr.subarray(0, 65536)).toString("utf8");
  const warnings: CadDiagnosticCode[] = [];
  if (/tianzheng|天正|\bTCH_/i.test(log)) warnings.push("tianzheng");
  if (/aec/i.test(log)) warnings.push("aec");
  if (/proxy/i.test(log)) warnings.push("proxy_object");
  if (/missing font|font .*not found/i.test(log)) warnings.push("missing_font");
  if (/unknown (?:entity|object)/i.test(log)) warnings.push("unsupported_entity");
  if (version >= "AC1032" || /unsupported version/i.test(log)) warnings.push("high_version");
  const skipped = Number(/skipped\s+(\d{1,8})\b/i.exec(log)?.[1]) || null;
  if (skipped) warnings.push("skipped_objects");
  const quality = warnings.length ? ("partial" as const) : ("unverified" as const);
  if (!warnings.length) warnings.push("unverified");
  return { version, warnings, skipped, quality };
}
type Result = { exit: number; stderr: Uint8Array; dxf?: Buffer };
// Only the isolated supervisor supplies the fixed CLI transport.
export class LibreDwgProvider implements IDwgConverterProvider {
  readonly capabilities = cliCapabilities;
  readonly run: (input: DwgConversionInput) => Promise<Result>;
  constructor(run: LibreDwgProvider["run"]) {
    this.run = run;
  }
  async convert(request: DwgConversionInput): Promise<DwgConversionResult> {
    const input = dwgConversionInput.parse(request);
    const { version, signal } = input;
    signal.throwIfAborted();
    if (!this.capabilities.versions.includes(version))
      return dwgConversionResult.parse({
        ok: false,
        reason: "unsupported_version",
        diagnostics: diagnoseDwg(version, Buffer.alloc(0)),
      });
    const { stderr, dxf, exit } = await this.run(input);
    signal.throwIfAborted();
    const diagnostics = diagnoseDwg(version, stderr);
    if (exit !== 0 || !dxf?.length || stderr.length > 65536)
      return dwgConversionResult.parse({
        ok: false,
        reason: diagnostics.warnings.includes("high_version")
          ? "unsupported_version"
          : "conversion_failed",
        diagnostics,
      });
    return dwgConversionResult.parse({
      ok: true,
      kind: "dxf",
      diagnostics,
      output: (async function* () {
        signal.throwIfAborted();
        yield dxf;
      })(),
    });
  }
}
