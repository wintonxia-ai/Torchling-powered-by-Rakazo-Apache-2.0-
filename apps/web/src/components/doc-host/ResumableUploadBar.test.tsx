// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ResumableUploadBar } from "./ResumableUploadBar";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function sha256Hex(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

function makeFile(name: string, content: string, type = "application/octet-stream") {
  const file = new File([content], name, { type });
  if (typeof file.arrayBuffer !== "function") {
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => new TextEncoder().encode(content).buffer,
    });
  }
  return file;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.spyOn(crypto.subtle, "digest").mockImplementation(async (_algo, data) => {
    const view =
      data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array();
    const digest = createHash("sha256").update(view).digest();
    return digest.buffer.slice(digest.byteOffset, digest.byteOffset + digest.byteLength);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("uploads 26 files with bounded concurrency <= 3, retries transient 429/network errors, and blocks .html with 0 requests", async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const initFailures = new Map<string, number>();
  const chunkFailures = new Map<string, number>();
  const uploadedIds = new Map<string, { fileName: string; sha: string; size: number }>();
  const completedNames: string[] = [];

  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await new Promise((r) => setTimeout(r, 4));
      if (url.endsWith("/init")) {
        const body = JSON.parse(String(init?.body)) as {
          fileName: string;
          expectedSizeBytes: number;
          expectedSha256: string;
        };
        const count = initFailures.get(body.fileName) ?? 0;
        // Simulate transient 429 on files #3 and #11 (fails once, succeeds on retry)
        if ((body.fileName === "batch-03.pdf" || body.fileName === "batch-11.pdf") && count < 1) {
          initFailures.set(body.fileName, count + 1);
          return new Response(JSON.stringify({ error: "rate limited" }), {
            status: 429,
            headers: { "Retry-After": "0" },
          });
        }
        // Simulate transient network error on file #19 (fails twice, succeeds on 3rd attempt)
        if (body.fileName === "batch-19.pdf" && count < 2) {
          initFailures.set(body.fileName, count + 1);
          throw new TypeError("Failed to fetch");
        }
        const uploadId = `up-${body.fileName.replace(/[^a-z0-9]/gi, "_")}`;
        uploadedIds.set(uploadId, {
          fileName: body.fileName,
          sha: body.expectedSha256,
          size: body.expectedSizeBytes,
        });
        return Response.json({
          uploadId,
          status: "open",
          fileName: body.fileName,
          expectedSizeBytes: body.expectedSizeBytes,
          expectedSha256: body.expectedSha256,
          chunkSizeBytes: 8 * 1024 * 1024,
          totalChunks: 1,
          receivedChunks: [],
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        });
      }
      const chunkMatch = url.match(/\/uploads\/([^/]+)\/chunks\/0$/);
      if (chunkMatch) {
        const uploadId = decodeURIComponent(chunkMatch[1]!);
        const failCount = chunkFailures.get(uploadId) ?? 0;
        // Simulate transient 503 on file #7 chunk upload
        if (uploadId === "up-batch_07_pdf" && failCount < 1) {
          chunkFailures.set(uploadId, failCount + 1);
          return new Response("Service Unavailable", { status: 503 });
        }
        return Response.json({ ok: true });
      }
      const completeMatch = url.match(/\/uploads\/([^/]+)\/complete$/);
      if (completeMatch) {
        const uploadId = decodeURIComponent(completeMatch[1]!);
        const meta = uploadedIds.get(uploadId)!;
        completedNames.push(meta.fileName);
        return Response.json({ docId: `doc-${meta.fileName}` });
      }
      throw new Error(`Unexpected URL: ${url}`);
    } finally {
      inFlight -= 1;
    }
  });
  vi.stubGlobal("fetch", fetchMock);

  const onUploaded = vi.fn();
  const onBatchSettled = vi.fn();
  await act(async () =>
    root.render(
      <ResumableUploadBar
        label="项目微盘"
        target={{ ownerKind: "project_disk", ownerObjectId: "space-1" }}
        onUploaded={onUploaded}
        onBatchSettled={onBatchSettled}
        retryBaseMs={5}
      />,
    ),
  );

  // Build 26 valid files + 1 blocked .html file
  const files: File[] = [];
  for (let i = 1; i <= 26; i++) {
    const label = String(i).padStart(2, "0");
    files.push(makeFile(`batch-${label}.pdf`, `pdf-payload-${label}`, "application/pdf"));
  }
  const blockedHtml = makeFile("xss-payload.html", "<script>alert(1)</script>", "text/html");

  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [...files, blockedHtml] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });

  await vi.waitFor(
    () => {
      expect(onUploaded).toHaveBeenCalledTimes(26);
    },
    { timeout: 10_000 },
  );

  // Bounded concurrency: ran in parallel (> 1) but strictly <= 3
  expect(maxInFlight).toBeGreaterThan(1);
  expect(maxInFlight).toBeLessThanOrEqual(3);
  // All 26 valid files completed with zero silent drops
  expect(new Set(completedNames).size).toBe(26);
  // Blocked .html never hit fetch
  const fetchedBodies = fetchMock.mock.calls.map(([, init]) => String(init?.body ?? ""));
  expect(fetchedBodies.some((body) => body.includes("xss-payload.html"))).toBe(false);
  // Overall progress bar shows completed / total and blocked message
  expect(container.textContent).toContain("已完成 26 / 共 27 个");
  expect(container.textContent).toContain("不支持上传网页或可执行脚本文件");
  expect(onBatchSettled).toHaveBeenCalledWith({ succeeded: 26, failed: 1 });
  expect(sha256Hex("ok")).toHaveLength(64);
});

it("shows failure reason and retries failed items via the batch 重试失败项 button without retrying blocked extensions", async () => {
  let failAlways = true;
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/init")) {
      const body = JSON.parse(String(init?.body)) as {
        fileName: string;
        expectedSizeBytes: number;
        expectedSha256: string;
      };
      if (body.fileName === "flaky.pdf" && failAlways) {
        return new Response(JSON.stringify({ error: "服务繁忙" }), { status: 503 });
      }
      return Response.json({
        uploadId: `up-${body.fileName.replace(/[^a-z0-9]/gi, "_")}`,
        status: "open",
        fileName: body.fileName,
        expectedSizeBytes: body.expectedSizeBytes,
        expectedSha256: body.expectedSha256,
        chunkSizeBytes: 8 * 1024 * 1024,
        totalChunks: 1,
        receivedChunks: [],
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      });
    }
    if (url.includes("/chunks/")) return Response.json({ ok: true });
    if (url.endsWith("/complete")) return Response.json({ docId: "doc-flaky" });
    throw new Error(`Unexpected URL: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  const onUploaded = vi.fn();
  await act(async () =>
    root.render(
      <ResumableUploadBar
        label="项目微盘"
        target={{ ownerKind: "project_disk", ownerObjectId: "space-1" }}
        onUploaded={onUploaded}
        retryBaseMs={2}
      />,
    ),
  );

  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [
      makeFile("ok.pdf", "ok", "application/pdf"),
      makeFile("flaky.pdf", "flaky", "application/pdf"),
      makeFile("bad.html", "<script>1</script>", "text/html"),
    ],
  });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });

  await vi.waitFor(() => {
    expect(container.textContent).toContain("重试失败项");
    expect(container.textContent).toContain("服务繁忙");
  });
  expect(onUploaded).toHaveBeenCalledTimes(1);

  failAlways = false;
  const retryFailedBtn = [...container.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("重试失败项"),
  )!;
  await act(async () => {
    retryFailedBtn.click();
  });

  await vi.waitFor(() => {
    expect(onUploaded).toHaveBeenCalledTimes(2);
  });
  expect(container.textContent).toContain("已完成 2 / 共 3 个");
  // bad.html still never sent any request
  const fetchedBodies = fetchMock.mock.calls.map(([, init]) => String(init?.body ?? ""));
  expect(fetchedBodies.some((body) => body.includes("bad.html"))).toBe(false);
});
