import { expect, it } from "vitest";
import { cleanNormTitle, nextNormVersion, usedNormVersions } from "./norm-display";

it("strips the default version suffix from public template titles", () => {
  expect(cleanNormTitle("企业通用安全与协作底线规范（默认 v1.0）")).toBe(
    "企业通用安全与协作底线规范",
  );
});

it("picks the next unused version after the current publication", () => {
  expect(nextNormVersion("v1.6", ["v1.6", "v1.5"])).toBe("v1.7");
  expect(nextNormVersion("V14", ["V14"])).toBe("V15");
  expect(nextNormVersion("v1.6", ["v1.6", "v1.7"])).toBe("v1.8");
  expect(nextNormVersion(undefined, usedNormVersions())).toBe("v1.0");
});
