import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import { mountCompanyWorkspaces } from "./company-workspaces.js";

vi.mock("@rakazo/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@rakazo/db")>();
  return { ...actual, companyWorkspaceOrg: () => "org" };
});
vi.mock("@rakazo/auth", () => ({}));
vi.mock("../account/account-deletion.js", () => ({}));
vi.mock("../email/invitation-email.js", () => ({}));
vi.mock("../spaces/space-departure.js", () => ({}));
vi.mock("./stage-a/evolution/standard-apply.js", () => ({}));
vi.mock("./organization-vault.js", () => ({ organizationVaultRoutes: () => ({}) }));
vi.mock("./company-account-usage.js", () => ({}));
vi.mock("./company-main-bot.js", () => ({}));
vi.mock("./company-chat-model.js", () => ({}));

afterEach(() => vi.unstubAllEnvs());

async function directory(role: "member" | "admin" | "owner") {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('SELECT m."userId",m.role')) return { rows: [{ userId: "self", role }] };
    return { rows: [] };
  });
  const app = new Hono();
  mountCompanyWorkspaces(
    app,
    { connect: async () => ({ query, release: vi.fn() }) } as never,
    "https://example.test",
    {} as never,
    async () => ({
      actor: {
        userId: "self",
        spaceId: "home",
        email: "self@example.test",
        isDeploymentOwner: false,
      },
      sessionId: "s",
    }),
  );
  const res = await app.request("/api/v1/torchling/workspaces");
  expect(res.status).toBe(200);
  return (await res.json()) as { uid: string; admin: boolean; evolutionEnabled: boolean };
}

it.each(["member", "admin", "owner"] as const)(
  "returns evolutionEnabled from the enterprise flag for %s, independent of admin",
  async (role) => {
    vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "1");
    const catalog = await directory(role);
    expect(catalog).toMatchObject({
      uid: "self",
      admin: role !== "member",
      evolutionEnabled: true,
    });
  },
);

it.each(["member", "admin", "owner"] as const)(
  "keeps evolutionEnabled false for %s when the enterprise flag is off",
  async (role) => {
    vi.stubEnv("TORCHLING_AI_ORG_EVOLUTION_PROPOSALS", "0");
    const catalog = await directory(role);
    expect(catalog.admin).toBe(role !== "member");
    expect(catalog.evolutionEnabled).toBe(false);
  },
);
