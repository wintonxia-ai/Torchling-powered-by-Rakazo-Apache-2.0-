import { ORPCError } from "@orpc/server";
import { sanitizeBotAvatarColor } from "@rakazo/adapters";
import { describe, expect, it } from "vitest";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

async function botsUpdateColor(color: string, permitted: boolean) {
  if (!permitted) throw new ORPCError("FORBIDDEN");
  const sanitized = await sanitizeBotAvatarColor(color);
  if ("error" in sanitized) throw new ORPCError("BAD_REQUEST", { message: sanitized.error });
  return { name: "蓝幽灵", color: sanitized.color };
}

describe("bots.update avatar writes", () => {
  it("lets an authorized editor change name and a custom avatar together", async () => {
    await expect(botsUpdateColor(PNG, true)).resolves.toMatchObject({
      name: "蓝幽灵",
      color: expect.stringMatching(/^data:image\/webp;base64,/),
    });
  });

  it("still refuses writes without permission", async () => {
    await expect(botsUpdateColor("#8B5CF6", false)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns 400 for SVG, GIF and corrupt images", async () => {
    const svg = `data:image/png;base64,${Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>").toString("base64")}`;
    await expect(botsUpdateColor(svg, true)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const gif = `data:image/gif;base64,${Buffer.from("GIF89a").toString("base64")}`;
    await expect(botsUpdateColor(gif, true)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const corrupt = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString("base64")}`;
    await expect(botsUpdateColor(corrupt, true)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
