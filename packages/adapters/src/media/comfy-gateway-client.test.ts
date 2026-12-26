import { describe, expect, it, vi } from "vitest";
import {
  assertSafeGatewayUrl,
  ComfyGatewayClient,
  ComfyGatewayError,
  ComfySignedTransport,
  createComfyGatewayClientFromEnv,
  readComfyGatewayConfig,
  signComfyRequest,
  verifyComfySignature,
} from "./comfy-gateway-client.js";

function validPngBytes(): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
}

function validGlbBytes(): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes[0] = 0x67;
  bytes[1] = 0x6c;
  bytes[2] = 0x54;
  bytes[3] = 0x46;
  const view = new DataView(bytes.buffer);
  view.setUint32(4, 2, true);
  view.setUint32(8, 24, true);
  return bytes;
}

describe("comfy-gateway-client", () => {
  it("disables cleanly when environment variables are missing without making network requests", () => {
    const cfg = readComfyGatewayConfig({});
    expect(cfg).toEqual({ enabled: false, reason: "not_configured" });
    expect(createComfyGatewayClientFromEnv({ env: {} })).toBeNull();

    const partial = readComfyGatewayConfig({
      D6_COMFY_GATEWAY_URL: "http://100.100.10.2:8443",
      D6_COMFY_HMAC_KEY_ID: "key-1",
    });
    expect(partial.enabled).toBe(false);
  });

  it("allows Tailscale, RFC1918, and loopback URLs while blocking SSRF and metadata addresses", () => {
    const allowed = [
      "http://100.64.0.1:8080",
      "https://100.127.255.254:8443",
      "https://render-node.tail1234.ts.net:8443",
      "http://127.0.0.1:8189",
      "http://localhost:8189",
      "http://[::1]:8189",
      "http://192.168.1.50:9000",
      "http://10.10.1.5:9000",
      "http://172.16.0.10:9000",
      "http://[fd7a:115c:a1e0::1]:8443",
    ];
    for (const url of allowed) {
      expect(() => assertSafeGatewayUrl(url)).not.toThrow();
    }

    const blocked = [
      "http://169.254.169.254/latest/meta-data",
      "http://169.254.170.2/v2/credentials",
      "http://metadata.google.internal",
      "http://[fe80::1]:8080",
      "https://8.8.8.8:8443",
      "https://example.com",
      "http://0.0.0.0:8080",
      "file:///etc/passwd",
      "http://user:pass@100.64.0.1:8080",
      "http://100.64.0.1:8080/?q=1",
    ];
    for (const url of blocked) {
      expect(() => assertSafeGatewayUrl(url)).toThrow(ComfyGatewayError);
    }

    const unsafeCfg = readComfyGatewayConfig({
      D6_COMFY_GATEWAY_URL: "http://169.254.169.254",
      D6_COMFY_HMAC_KEY_ID: "k1",
      D6_COMFY_HMAC_SECRET: "s1",
    });
    expect(unsafeCfg.enabled).toBe(false);
    if (!unsafeCfg.enabled) expect(unsafeCfg.reason).toBe("unsafe_url");
  });

  it("signs requests with HMAC-SHA256 headers and verifies timing-safe signatures", async () => {
    const secret = "test-hmac-secret-value";
    const captured: { url: string; method: string; headers: Headers; body: string }[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === "string" ? init.body : "";
      captured.push({ url, method, headers, body });

      if (url.endsWith("/v1/jobs") && method === "POST") {
        return new Response(
          JSON.stringify({ jobId: "job_1001", status: "queued", queuePosition: 2 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/jobs/job_1001") && method === "GET") {
        return new Response(
          JSON.stringify({ jobId: "job_1001", status: "running", progress: 50 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/jobs/job_1001/cancel") && method === "POST") {
        return new Response(JSON.stringify({ jobId: "job_1001", status: "cancelled" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const nowMs = 1_760_000_000_000;
    const client = new ComfyGatewayClient({
      baseUrl: "https://100.88.1.10:8443",
      keyId: "key-prod-1",
      secret,
      fetch: mockFetch,
      now: () => nowMs,
      nonce: () => "11111111-2222-4333-8444-555555555555",
    });

    const submitted = await client.submitJob({
      workflowId: "z_image_turbo_v1",
      params: { prompt: "lamp", aspect_ratio: "16:9", output_format: "png" },
      clientJobId: "local_job_1",
      spaceId: "space_1",
    });
    expect(submitted).toEqual({ jobId: "job_1001", status: "queued", queuePosition: 2 });

    const polled = await client.getJob("job_1001");
    expect(polled.status).toBe("running");
    expect(polled.progress).toBe(50);

    const cancelled = await client.cancelJob("job_1001");
    expect(cancelled.status).toBe("cancelled");

    expect(captured).toHaveLength(3);
    for (const req of captured) {
      const path = new URL(req.url).pathname;
      const keyId = req.headers.get("X-TL-Key-Id");
      const timestamp = req.headers.get("X-TL-Timestamp")!;
      const nonce = req.headers.get("X-TL-Nonce")!;
      const signature = req.headers.get("X-TL-Signature")!;
      expect(keyId).toBe("key-prod-1");
      expect(timestamp).toBe(String(Math.floor(nowMs / 1000)));
      expect(nonce).toBe("11111111-2222-4333-8444-555555555555");
      expect(
        verifyComfySignature({
          method: req.method,
          path,
          timestamp,
          nonce,
          body: req.body,
          secret,
          signature,
          nowSeconds: Math.floor(nowMs / 1000),
        }),
      ).toBe(true);
      // Expired timestamp (>60s skew) must fail
      expect(
        verifyComfySignature({
          method: req.method,
          path,
          timestamp,
          nonce,
          body: req.body,
          secret,
          signature,
          nowSeconds: Math.floor(nowMs / 1000) + 61,
        }),
      ).toBe(false);
      // Tampered body must fail
      expect(
        verifyComfySignature({
          method: req.method,
          path,
          timestamp,
          nonce,
          body: `${req.body}tampered`,
          secret,
          signature,
          nowSeconds: Math.floor(nowMs / 1000),
        }),
      ).toBe(false);
    }

    // Explicit signature vector sanity check
    const expectedSig = signComfyRequest({
      method: "GET",
      path: "/v1/jobs/job_1001",
      timestamp: String(Math.floor(nowMs / 1000)),
      nonce: "11111111-2222-4333-8444-555555555555",
      body: "",
      secret,
    });
    expect(captured[1]!.headers.get("X-TL-Signature")).toBe(expectedSig);
  });

  it("validates downloaded artifact magic bytes, MIME type, and size limit", async () => {
    const png = validPngBytes();
    const glb = validGlbBytes();
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("/job_png/artifact")) {
        return new Response(new Uint8Array(png), {
          status: 200,
          headers: { "Content-Type": "image/png", "Content-Length": String(png.byteLength) },
        });
      }
      if (url.includes("/job_glb/artifact")) {
        return new Response(new Uint8Array(glb), {
          status: 200,
          headers: { "Content-Type": "model/gltf-binary" },
        });
      }
      if (url.includes("/job_bad_magic/artifact")) {
        return new Response(new TextEncoder().encode("<html>not a png</html>"), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }
      if (url.includes("/job_oversize/artifact")) {
        return new Response(new Uint8Array(256), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }
      return new Response("queue full", { status: 429 });
    });

    const client = new ComfyGatewayClient({
      baseUrl: "http://127.0.0.1:8189",
      keyId: "k1",
      secret: "s1",
      fetch: mockFetch,
      maxUploadSizeBytes: 64,
    });

    const outPng = await client.downloadArtifact("job_png", "png");
    expect(outPng.mimeType).toBe("image/png");
    expect(outPng.bytes).toEqual(png);

    const outGlb = await client.downloadArtifact("job_glb", "glb");
    expect(outGlb.mimeType).toBe("model/gltf-binary");
    expect(outGlb.bytes).toEqual(glb);

    await expect(client.downloadArtifact("job_bad_magic", "png")).rejects.toMatchObject({
      code: "invalid_artifact",
    });
    await expect(client.downloadArtifact("job_oversize", "png")).rejects.toMatchObject({
      code: "artifact_too_large",
    });
    await expect(
      client.submitJob({
        workflowId: "z_image_turbo_v1",
        params: { prompt: "x", aspect_ratio: "1:1" },
        clientJobId: "c1",
        spaceId: "s1",
      }),
    ).rejects.toMatchObject({ code: "queue_full" });
  });
});

describe("signed private transport", () => {
  const config = {
    baseUrl: "https://render.tail1234.ts.net/v4",
    keyId: "dev",
    secret: "unit-test",
  };
  it.each(["8.8.8.8", "169.254.169.254", "::ffff:169.254.169.254", "2001:db8::1"])(
    "refuses mixed DNS results including %s",
    async (address) => {
      const fetch = vi.fn<typeof globalThis.fetch>();
      const client = new ComfySignedTransport({
        ...config,
        fetch,
        lookup: async () => [
          { address: "10.0.1.1", family: 4 },
          { address, family: address.includes(":") ? 6 : 4 },
        ],
      });
      await expect(client.send("GET", "/preview")).rejects.toMatchObject({
        code: "unsafe_gateway_url",
      });
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it("pins validated DNS answers and signs exactly the bytes sent, including NUL and invalid UTF-8", async () => {
    const lookup = vi.fn(async () => [{ address: "100.64.0.2", family: 4 }]);
    const body = Uint8Array.of(0, 255, 129, 10);
    const client = new ComfySignedTransport({
      ...config,
      lookup,
      fetch: async (url, init) => {
        expect(url).toBe(`${config.baseUrl}/iterate`);
        expect(init).toMatchObject({ redirect: "error", dispatcher: expect.anything(), body });
        const h = new Headers(init?.headers);
        expect(h.get("content-type")).toBe("image/png");
        expect(h.get("Idempotency-Key")).toBe("retry");
        expect(
          verifyComfySignature({
            method: "POST",
            path: "/v4/iterate",
            timestamp: h.get("X-TL-Timestamp")!,
            nonce: h.get("X-TL-Nonce")!,
            signature: h.get("X-TL-Signature")!,
            secret: config.secret,
            body,
          }),
        ).toBe(true);
        return new Response();
      },
    });
    await client.send("POST", "/iterate", body, undefined, undefined, "image/png", "retry");
    expect(lookup).toHaveBeenCalledOnce();
  });
});
