import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountPersonalPositions } from "./personal-positions.js";

const origin = "http://localhost";
const home = "home";
const org = "org-avatar";
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

afterEach(() => {
  vi.unstubAllEnvs();
});

function appWith(query: ReturnType<typeof vi.fn>) {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
  const app = new Hono();
  const client = {
    query,
    release() {},
  };
  mountPersonalPositions(
    app,
    {
      connect: async () => client,
      query,
    } as never,
    origin,
    async () => ({ actor: { userId: "admin", spaceId: home }, sessionId: "sid" }) as never,
  );
  return app;
}

async function post(app: Hono, body: object) {
  return app.request("/api/v1/torchling/positions/enterprise", {
    method: "POST",
    headers: {
      cookie: "local",
      origin,
      "x-rakazo-space-id": home,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

describe("enterprise profile avatar writes", () => {
  it("re-encodes a PNG and returns the latest avatar fields", async () => {
    const query = vi.fn().mockImplementation(async (_sql: string, values: unknown[]) => {
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(String(_sql))) return { rows: [] };
      const payload = JSON.parse(String(values[2] ?? "{}")) as { color?: string; name?: string };
      expect(payload.name).toBe("蓝幽灵");
      expect(payload.color).toMatch(/^data:image\/webp;base64,/);
      return {
        rows: [
          {
            value: {
              ok: true,
              color: payload.color,
              avatarSet: "rakazo",
              avatarSetPinned: true,
            },
          },
        ],
      };
    });
    const response = await post(appWith(query), {
      botId: "helper",
      baseline: "t1",
      action: "card",
      name: "蓝幽灵",
      description: "咨询",
      color: PNG,
      avatarSet: "rakazo",
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      avatarSet: "rakazo",
      avatarSetPinned: true,
    });
  });

  it("keeps unauthorized profile writes at 403", async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      return { rows: [{ value: null }] };
    });
    const response = await post(appWith(query), {
      botId: "helper",
      baseline: "t1",
      action: "card",
      name: "蓝幽灵",
      description: "",
      color: "#8B5CF6",
    });
    expect(response.status).toBe(403);
  });

  it("rejects illegal avatars with 400 and never writes", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const gif = `data:image/gif;base64,${Buffer.from("GIF89a-not-an-image").toString("base64")}`;
    const response = await post(appWith(query), {
      botId: "helper",
      baseline: "t1",
      action: "card",
      name: "蓝幽灵",
      description: "",
      color: gif,
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: expect.stringMatching(/GIF|仅支持|图片/),
    });
    expect(
      query.mock.calls.some((call) => String(call[0]).includes("enterprise_bot_profile")),
    ).toBe(false);
  });

  it("passes valid voiceId and null clear through action=card", async () => {
    const seenVoices: Array<string | null | undefined> = [];
    const query = vi.fn().mockImplementation(async (sql: string, values: unknown[]) => {
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(String(sql))) return { rows: [] };
      const payload = JSON.parse(String(values[2] ?? "{}")) as { voiceId?: string | null };
      seenVoices.push(payload.voiceId);
      return { rows: [{ value: { ok: true, voiceId: payload.voiceId ?? null } }] };
    });
    const app = appWith(query);
    const setRes = await post(app, {
      botId: "helper",
      baseline: "t1",
      action: "card",
      name: "蓝幽灵",
      description: "咨询",
      voiceId: "zh-CN-XiaoxiaoNeural",
    });
    expect(setRes.status).toBe(200);
    await expect(setRes.json()).resolves.toMatchObject({
      ok: true,
      voiceId: "zh-CN-XiaoxiaoNeural",
    });

    const clearRes = await post(app, {
      botId: "helper",
      baseline: "t1",
      action: "card",
      name: "蓝幽灵",
      description: "咨询",
      voiceId: null,
    });
    expect(clearRes.status).toBe(200);
    await expect(clearRes.json()).resolves.toMatchObject({ ok: true, voiceId: null });
    expect(seenVoices).toEqual(["zh-CN-XiaoxiaoNeural", null]);
  });

  it("rejects illegal or oversized voiceId with 400 and never writes", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const app = appWith(query);
    for (const bad of ["../escape", "bad\nid", "v".repeat(121), "<script>", "   "]) {
      const res = await post(app, {
        botId: "helper",
        baseline: "t1",
        action: "card",
        name: "蓝幽灵",
        description: "",
        voiceId: bad,
      });
      expect(res.status).toBe(400);
    }
    expect(
      query.mock.calls.some((call) => String(call[0]).includes("enterprise_bot_profile")),
    ).toBe(false);
  });
});
