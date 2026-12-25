import { HTTPException } from "hono/http-exception";
import { describe, expect, it, vi } from "vitest";
import { profileInput, updateSupervisedProfile } from "./workbench-profile.js";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

describe("workbench profile input", () => {
  it("accepts name and avatar in the same submission", () => {
    expect(
      profileInput.safeParse({
        botId: "bot",
        spaceId: "space",
        name: "蓝幽灵",
        color: "#8B5CF6::shape_2",
        avatarSet: "rakazo",
      }).success,
    ).toBe(true);
  });
});

function prismaWith(grant: boolean) {
  const updateMany = vi.fn().mockResolvedValue({ count: grant ? 1 : 0 });
  return {
    updateMany,
    prisma: {
      $transaction: async (fn: (tx: unknown) => unknown) =>
        fn({
          $queryRaw: vi
            .fn()
            .mockResolvedValueOnce(grant ? [{ bot: "bot", space: "space" }] : [])
            .mockResolvedValue([]),
          bot: { updateMany },
        }),
    },
  };
}

describe("supervised profile writes", () => {
  it("lets an authorized editor change name and avatar together", async () => {
    const { prisma, updateMany } = prismaWith(true);
    await expect(
      updateSupervisedProfile(
        prisma as never,
        "org",
        { userId: "admin", spaceId: "home" },
        "sid",
        "asg",
        {
          botId: "bot",
          spaceId: "space",
          name: "蓝幽灵",
          color: PNG,
          avatarSet: "rakazo",
        },
      ),
    ).resolves.toBe(true);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: "蓝幽灵",
          avatarSet: "rakazo",
          avatarSetPinned: true,
          color: expect.stringMatching(/^data:image\/webp;base64,/),
        }),
      }),
    );
  });

  it("still refuses writes when the supervision grant is missing", async () => {
    const { prisma, updateMany } = prismaWith(false);
    await expect(
      updateSupervisedProfile(
        prisma as never,
        "org",
        { userId: "member", spaceId: "home" },
        "sid",
        "asg",
        { botId: "bot", spaceId: "space", name: "x", color: "#8B5CF6" },
      ),
    ).resolves.toBe(false);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("returns 400 for an illegal avatar before writing", async () => {
    const { prisma, updateMany } = prismaWith(true);
    const gif = `data:image/gif;base64,${Buffer.from("GIF89a").toString("base64")}`;
    await expect(
      updateSupervisedProfile(
        prisma as never,
        "org",
        { userId: "admin", spaceId: "home" },
        "sid",
        "asg",
        { botId: "bot", spaceId: "space", color: gif },
      ),
    ).rejects.toBeInstanceOf(HTTPException);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
