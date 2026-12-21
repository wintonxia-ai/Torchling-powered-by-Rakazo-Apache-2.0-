import { expect, it } from "vitest";
import { identify, MAX_BYTES, safeName } from "./files.js";

it.each([undefined, "", "%", "%2f", "..", "read%5Cme", "a%0ab", "%E2%80%AEtxt", "a".repeat(181)])(
  "rejects unsafe name %s",
  (name) => expect(safeName(name)).toBeNull(),
);
it("identifies attachments by bytes and treats markup as inert text", () => {
  expect(safeName(encodeURIComponent("计划.pdf"))).toBe("计划.pdf");
  expect(identify(Buffer.alloc(0))).toBeNull();
  expect(identify(Buffer.alloc(MAX_BYTES + 1))).toBeNull();
  expect(identify(Buffer.from("89504e470d0a1a0a", "hex"))).toBe("image/png");
  expect(identify(Buffer.from("ffd8ff", "hex"))).toBe("image/jpeg");
  expect(identify(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
  expect(identify(Buffer.from("<html>测试</html>"))).toBe("text/plain");
  expect(identify(Buffer.from([0, 1, 2]))).toBe("application/octet-stream");
});
