import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attachmentPreview } from "./attachment-preview.js";

const scope = { userId: "u", spaceId: "s", org: "org", role: "member" } as const;
const url = "https://work.invalid/preview?threadId=t&messageId=m&attachmentId=a";
const authorized = vi.fn(async () => true);
const upstream = vi.fn<typeof fetch>();
function metadata(revision = "1", sizeBytes = 5, downloadable = true, name = "file.zip") {
  return Response.json({
    threadId: "t",
    messageId: "m",
    subject: "Test",
    snippet: "data",
    revision,
    attachmentsMeta: [{ id: "a", name, sizeBytes, downloadable }],
  });
}
function part(body = "bc", range = "bytes 1-2/5") {
  return new Response(body, {
    status: 206,
    headers: { "content-range": range, "set-cookie": "blocked", "content-type": "text/html" },
  });
}
beforeEach(() => {
  vi.stubEnv("TORCHLINK_BFF_BASE_URL", "https://bff.invalid");
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_SECRET", "a".repeat(48));
  vi.stubEnv("TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM", "");
  vi.stubGlobal("fetch", upstream.mockReset());
  authorized.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function read(headers: Record<string, string> = {}) {
  const info = await attachmentPreview(new Request(url), scope, false, authorized);
  const { version } = await info.json();
  return attachmentPreview(
    new Request(url, {
      headers: { range: "bytes=1-2", "if-match": `"${version}"`, ...headers },
    }),
    scope,
    true,
    authorized,
  );
}
it("forwards only a single range with an assertion and checks the session again before returning it", async () => {
  upstream
    .mockResolvedValueOnce(metadata())
    .mockResolvedValueOnce(metadata())
    .mockResolvedValueOnce(part())
    .mockResolvedValueOnce(metadata());
  const response = await read();
  expect(response.status).toBe(206);
  expect(await response.text()).toBe("bc");
  expect(response.headers.get("content-range")).toBe("bytes 1-2/5");
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(response.headers.get("content-type")).toBe("application/octet-stream");
  expect(response.headers.get("cache-control")).toContain("no-store");
  const [path, init] = upstream.mock.calls[2]!;
  expect(String(path)).toBe(
    "https://bff.invalid/api/v1/mail/threads/t/messages/m/attachments/a/content",
  );
  const headers = new Headers(init?.headers);
  expect(headers.get("range")).toBe("bytes=1-2");
  expect(headers.has("cookie")).toBe(false);
  expect(headers.has("X-TorchLink-Host-Assertion")).toBe(true);
  expect(authorized).toHaveBeenCalledOnce();
});
it("refuses oversized, unauthorized and multi-range attachment reads before fetching data", async () => {
  upstream
    .mockResolvedValueOnce(metadata("1", 25 * 1048576 + 1))
    .mockResolvedValueOnce(metadata("1", 5, false))
    .mockResolvedValueOnce(metadata());
  expect((await attachmentPreview(new Request(url), scope, false, authorized)).status).toBe(413);
  expect((await attachmentPreview(new Request(url), scope, false, authorized)).status).toBe(403);
  expect((await read({ range: "bytes=1-2,4-4" })).status).toBe(416);
  expect(upstream).toHaveBeenCalledTimes(3);
});
it("rejects a 200 body, mismatched span and incorrect received length", async () => {
  for (const value of [new Response("abcde"), part("bc", "bytes 1-2/8"), part("b"), part("bcd")]) {
    upstream
      .mockResolvedValueOnce(metadata())
      .mockResolvedValueOnce(metadata())
      .mockResolvedValueOnce(value);
    expect((await read()).status).toBe(502);
  }
});
it("discards in-flight bytes on upstream revision changes or a lost session", async () => {
  for (const [revision, status] of [
    ["2", 409],
    ["1", 403],
  ] as const) {
    upstream
      .mockResolvedValueOnce(metadata())
      .mockResolvedValueOnce(metadata())
      .mockResolvedValueOnce(part())
      .mockResolvedValueOnce(metadata(revision));
    authorized.mockResolvedValue(false);
    const result = await read();
    expect(result.status).toBe(status);
    expect(result.body).toBeNull();
  }
});

it("requires authorized transfer for DWG and cloud-sized mail before requesting any range", async () => {
  for (const [name, size] of [
    ["a.dwg", 128],
    ["a.stp", 15 * 1048576 + 1],
  ] as const) {
    upstream.mockResolvedValueOnce(metadata("1", size, true, name));
    const r = await attachmentPreview(new Request(url), scope, false, authorized);
    expect(r.status).toBe(415);
    expect(await r.json()).toEqual({ code: "AUTHORIZED_TRANSFER_REQUIRED" });
  }
  expect(upstream).toHaveBeenCalledTimes(2);
});
it("verifies local mail structure and rejects byte drift even under the same mail revision", async () => {
  const s = "From: me@test.invalid\r\nSubject: OK\r\n\r\nhello";
  const meta = () => metadata("1", s.length, true, "a.eml");
  const body = (v: string) => part(v, `bytes 0-${s.length - 1}/${s.length}`);
  upstream.mockResolvedValueOnce(meta()).mockResolvedValueOnce(body("a".repeat(s.length)));
  expect((await attachmentPreview(new Request(url), scope, false, authorized)).status).toBe(415);
  upstream
    .mockResolvedValueOnce(meta())
    .mockResolvedValueOnce(body(s))
    .mockResolvedValueOnce(meta())
    .mockResolvedValueOnce(meta())
    .mockResolvedValueOnce(body(s.replace("hello", "world")));
  expect((await read()).status).toBe(409);
});
