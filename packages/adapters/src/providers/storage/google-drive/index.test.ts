import { afterEach, expect, it, vi } from "vitest";
import { externalStorage } from "./index.js";

const config = {
  NODE_ENV: "test",
  DRIVE_TEST_ORIGIN: "http://127.0.0.1:39831",
  GOOGLE_DRIVE_CLIENT_ID: "example-client",
  GOOGLE_DRIVE_CLIENT_SECRET: "synthetic-secret",
  GOOGLE_DRIVE_REDIRECT_URI: "http://localhost:39832/api/v1/torchling/storage/oauth/callback",
};
afterEach(() => vi.unstubAllGlobals());
it("constructs an offline authorization URL with S256 and keeps the secret server-side", () => {
  const service = externalStorage(config);
  const url = new URL(service.authorization("challenge-state", "challenge-hash"));
  expect(url.searchParams.get("state")).toBe("challenge-state");
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url.searchParams.get("code_challenge")).toBe("challenge-hash");
  expect(url.searchParams.get("access_type")).toBe("offline");
  expect(url.searchParams.get("redirect_uri")).toBe(config.GOOGLE_DRIVE_REDIRECT_URI);
  expect(url.href).not.toContain(config.GOOGLE_DRIVE_CLIENT_SECRET);
  expect(externalStorage({ ...config, GOOGLE_DRIVE_CLIENT_ID: "" }).configured).toBe(false);
  expect(
    externalStorage({ ...config, NODE_ENV: "production" }).authorization("x", "y"),
  ).not.toContain("39831");
});
const folder = "application/vnd.google-apps.folder";
function fixture() {
  const request = vi.fn(async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname;
    if (path === "/token") return Response.json({ access_token: "synthetic" });
    if (path === "/v1/userinfo") return Response.json({ sub: "u" });
    if (options.method !== "GET") throw Error("unexpected mutation");
    const id = path.split("/").pop();
    if (id === "files") return Response.json({ files: [] });
    return Response.json({
      id,
      name: "folder",
      mimeType: id === "shortcut" ? "application/vnd.google-apps.shortcut" : folder,
      parents: id === "loop" ? ["loop"] : id === "outside" ? [] : ["home"],
    });
  });
  vi.stubGlobal("fetch", request);
  return request;
}
it.each(["outside", "loop", "shortcut", "home"])(
  "refuses an invalid mutation of %s before sending it",
  async (id) => {
    const req = fixture();
    await expect(
      externalStorage(config).perform(
        { subject: "u", refresh: "fake" },
        "trash",
        { id },
        async () => {},
        "home",
      ),
    ).rejects.toThrow();
    expect(req.mock.calls.some(([, v]) => v.method === "PATCH" || v.method === "DELETE")).toBe(
      false,
    );
  },
);
it("denies roots outside the delegation even when the source is inside", async () => {
  const req = fixture();
  await expect(
    externalStorage(config).perform(
      { subject: "u", refresh: "fake" },
      "move",
      { id: "inside", parent: "outside" },
      async () => {},
      "home",
    ),
  ).rejects.toThrow();
  expect(req.mock.calls.some(([, v]) => v.method === "PATCH")).toBe(false);
});
it("stops before metadata reads on a subject change", async () => {
  const req = fixture();
  await expect(
    externalStorage(config).perform(
      { subject: "different", refresh: "fake" },
      "read",
      { id: "inside" },
      async () => {},
      "home",
    ),
  ).rejects.toThrow("Binding changed");
  expect(req).toHaveBeenCalledTimes(2);
});
it("does not use the credential after revocation", async () => {
  const req = fixture();
  await expect(
    externalStorage(config).perform(
      { subject: "u", refresh: "fake" },
      "list",
      {},
      async () => {
        throw Error("revoked");
      },
      "home",
    ),
  ).rejects.toThrow("revoked");
  expect(req).not.toHaveBeenCalled();
});
