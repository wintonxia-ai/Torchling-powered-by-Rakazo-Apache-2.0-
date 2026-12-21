import { multiPositionAfterTool as ex } from "@rakazo/contracts/stage-a/fixtures";
import { expect, it } from "vitest";
import type { WireProof } from "./inference-trace.js";
import { guardPosition, inspectPosition, recordInference } from "./inference-trace.js";
import { receipt } from "./samples.js";

const pin = ex.after.position;
if (!pin) throw Error();
const text = JSON.stringify(pin.six);
const body = JSON.stringify({
  messages: [
    { role: "system", content: `platform\n${text}` },
    { role: "user", content: "private" },
  ],
});
const wire = guardPosition(body, pin);
const proof: WireProof = {
  ...wire,
  replyId: "R",
  ordinal: 2,
  inferenceId: "I2",
  attempt: "B",
  expected: pin,
  operationId: receipt.operationId,
  rootId: receipt.rootId,
  tokens: { value: 34, basis: "estimate" },
};
const event = { phase: "usage" as const, wireDigest: wire.wireDigest };
it.each([0, 35, null])("RT-13 cache only from this attempt %s", (cacheRead) => {
  const data = recordInference(ex.after.trace, event, receipt, {
    ...proof,
    provider: { attempt: "B", inferenceId: "I2", cacheRead },
  });
  expect(Object.keys(data.metrics)).toHaveLength(8);
  expect(data.metrics).toMatchObject({
    cacheHitTokens: cacheRead,
    usedLockedVersion: true,
    activationReason: "inFlight",
    injectedText: text,
    duplicateCount: 0,
    compression: "notRun",
  });
  expect(JSON.stringify(data)).not.toContain("private");
  expect(
    recordInference(ex.after.trace, event, receipt, {
      ...proof,
      provider: { attempt: "A", inferenceId: "I1", cacheRead: 23 },
    }).metrics.cacheHitTokens,
  ).toBeNull();
});
it("no observations cannot reconstruct text, cache, active role or token count", () => {
  const record = recordInference(ex.after.trace, { phase: "unverified", wireDigest: null }, null, {
    ...proof,
    wireDigest: null,
  });
  expect(record.metrics).toMatchObject({
    active: null,
    injectedText: null,
    cacheHitTokens: null,
    usedLockedVersion: null,
    positionTokens: null,
    duplicateCount: null,
    compression: "unknown",
  });
  expect(record.reason).toBe("内部请求未验证");
});
it("duplicate, non-system, missing and forged fragments", () => {
  if (!pin) throw Error();
  for (const b of [{ system: text + text }, { system: text, tool: text }, { user: text }, {}]) {
    const raw = JSON.stringify(b);
    expect(() => guardPosition(raw, pin)).toThrow();
    const observed = inspectPosition(raw, pin);
    const r = recordInference(
      ex.after.trace,
      { phase: "blocked", wireDigest: observed.wireDigest },
      null,
      { ...proof, ...observed },
    );
    expect(r.observation).toBe("blocked");
    if ("system" in b) expect(r.metrics.duplicateCount).toBe(1);
    else expect(r.missingPosition).toBe(true);
    expect(r.metrics.injectedText).toBeNull();
  }
  expect(
    recordInference(ex.after.trace, event, receipt, { ...proof, systemFragment: body }).metrics
      .injectedText,
  ).toBeNull();
  expect(() => recordInference(ex.before.trace, event, receipt, proof)).toThrow();
});
it("compression compares text and version, requires a legitimate change reason", () => {
  if (!pin) throw Error();
  const compare = (beforeCompression: typeof pin, changeReason?: string) =>
    recordInference(ex.after.trace, event, receipt, { ...proof, beforeCompression, changeReason })
      .metrics.compression;
  expect(compare(pin)).toBe("same");
  expect(
    compare({
      ...pin,
      six: ["旧岗位", pin.six[1], pin.six[2], pin.six[3], pin.six[4], pin.six[5]],
    }),
  ).toBe("different");
  const old = { ...pin, primary: { ...pin.primary, rev: "6" } };
  expect(compare(old)).toBe("different");
  expect(compare(old, "已核准切换")).toBe("versionChanged");
});
