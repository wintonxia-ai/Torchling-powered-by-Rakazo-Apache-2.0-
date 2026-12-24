import { expect, it } from "vitest";
import { cadArgv, cadProfile, deadlineMs } from "./cad-sandbox.js";

const image = `offline/tool@sha256:${"a".repeat(64)}`,
  id = "10000000-0000-4000-8000-000000000001";
it("binds format and digest and refuses unpinned tags or user paths", () => {
  const args = cadArgv(image, "dwg", id);
  expect(args.slice(-3)).toEqual([image, "dwg", id]);
  expect(args.join(" ")).not.toMatch(/docker\.sock|--mount|--volume/);
  expect(() => cadArgv("untrusted:latest", "step", id)).toThrow();
  expect(() => cadArgv(image, "ifc", "../../file")).toThrow();
  expect(cadProfile(image, "step")).not.toBe(cadProfile(image, "ifc"));
  expect(deadlineMs("dwg")).toBe(90000);
  expect(deadlineMs("step")).toBe(120000);
});
