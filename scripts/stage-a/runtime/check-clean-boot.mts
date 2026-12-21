// Offline probe. Pipe one synthetic {profile, provenance, resolved} JSON document to stdin.
// Node 22.15+ native type stripping, no package loader or environment configuration.
import { registerHooks } from "node:module";
import { counters } from "./probe-counters.mts";

async function loadGate() {
  // Workspace NodeNext sources use emitted .js specifiers. Resolve only these two
  // sibling modules for the standalone source probe, then immediately remove the hook.
  const core = new URL("../../../packages/core/src/node/stage-a-preflight/", import.meta.url);
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (
        context.parentURL?.startsWith(core.href) &&
        (specifier === "./profile.js" || specifier === "./validate.js")
      ) {
        return next(specifier.replace(/\.js$/, ".ts"), context);
      }
      return next(specifier, context);
    },
  });
  try {
    return await import(new URL("index.ts", core).href);
  } finally {
    hook.deregister();
  }
}

async function readSample() {
  process.stdin.setEncoding("utf8");
  let json = "";
  for await (const chunk of process.stdin) {
    json += chunk;
    if (json.length > 65536) throw new Error("Invalid sample.");
  }
  const sample = JSON.parse(json);
  if (
    !sample ||
    typeof sample !== "object" ||
    Array.isArray(sample) ||
    Object.keys(sample).some((key) => !["profile", "resolved", "provenance"].includes(key))
  ) {
    throw new Error("Invalid sample.");
  }
  return sample;
}

async function run() {
  const { assertCleanBootSources, assertCleanBoot, CleanBootViolationError } = await loadGate();
  try {
    const sample = await readSample();
    assertCleanBootSources(sample.profile, sample.provenance);
    assertCleanBoot(sample.profile, sample.resolved, sample.provenance);
    await import("./simulated-start.mts");
    process.stdout.write(`${JSON.stringify({ ok: true, ...counters })}\n`);
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !(error instanceof CleanBootViolationError) ||
      !("code" in error && "profile" in error && "violations" in error)
    )
      throw error;
    const { code, profile, violations } = error;
    process.exitCode = 1;
    process.stderr.write(
      `${JSON.stringify({ ok: false, code, profile, violations, ...counters })}\n`,
    );
  }
}

try {
  await run();
} catch {
  process.exitCode = 2;
  process.stderr.write(
    `${JSON.stringify({
      ok: false,
      code: "PROBE_FAILED",
      violations: [
        {
          category: "probe",
          sanitizedReason: "Invalid input or probe failure.",
          fixEntry: "runtime/check-clean-boot",
        },
      ],
      ...counters,
    })}\n`,
  );
}
