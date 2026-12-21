import { describe, expect, it, vi } from "vitest";
import { engineeringCapabilities } from "./engineering/engineering-capabilities.js";

const subject = {
  organization_id: "test-org",
  platform: "rakazo",
  bot_id: "bot-a",
  mapping: "mapped",
  grants: [],
};
describe("engineering capability lookup", () => {
  it("scopes the request to the expected identity and keeps the credential server-side", async () => {
    const send = vi.fn(async () => Response.json(subject));
    await expect(
      engineeringCapabilities("test-org", "bot-a", "https://gateway.invalid", "test-only", send),
    ).resolves.toEqual(subject);
    expect(send).toHaveBeenCalledWith(
      new URL(
        "https://gateway.invalid/api/v1/bot-capabilities?organization_id=test-org&platform=rakazo&bot_id=bot-a",
      ),
      expect.objectContaining({
        redirect: "error",
        cache: "no-store",
        headers: expect.objectContaining({ authorization: "Bearer test-only" }),
      }),
    );
  });
  it.each([
    { ...subject, organization_id: "foreign" },
    { ...subject, bot_id: "other" },
    { ...subject, platform: "other" },
    { mapping: "mapped" },
  ])("rejects a mismatched or incomplete response", async (payload) => {
    await expect(
      engineeringCapabilities(
        "test-org",
        "bot-a",
        "https://gateway.invalid",
        "test-only",
        async () => Response.json(payload),
      ),
    ).rejects.toThrow();
  });
  it.each([401, 403, 503])(
    "keeps HTTP %s distinct from a successful empty list",
    async (status) => {
      await expect(
        engineeringCapabilities(
          "test-org",
          "bot-a",
          "https://gateway.invalid",
          "test-only",
          async () => new Response(null, { status }),
        ),
      ).rejects.toThrow();
    },
  );
});
