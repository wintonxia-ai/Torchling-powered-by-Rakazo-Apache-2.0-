import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { mountCompanyWorkspaces } from "./company-workspaces.js";
import { organizationsRoutes } from "./organizations.js";

const { list } = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@rakazo/db", () => ({ companyWorkspaceOrg: () => "org", listOrganizationMembers: list }));
vi.mock("@rakazo/auth", () => ({}));
vi.mock("../account/account-deletion.js", () => ({}));
vi.mock("../email/invitation-email.js", () => ({}));
vi.mock("../spaces/space-departure.js", () => ({}));
vi.mock("./stage-a/evolution/standard-apply.js", () => ({}));
vi.mock("./organization-vault.js", () => ({ organizationVaultRoutes: () => ({}) }));
vi.mock("./company-account-usage.js", () => ({}));
vi.mock("./company-main-bot.js", () => ({}));
vi.mock("./company-chat-model.js", () => ({}));

it.each(["member", "admin", "owner"])(
  "ADM-07 %s workspace directory and membership RPC both restrict email",
  async (role) => {
    const canManage = role !== "member";
    const email = "example@example.test";
    const person = { id: "other", name: "同事", image: null };
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT m."userId",m.role')) return { rows: [{ userId: "self", role }] };
      if (sql.includes("SELECT u.id,u.name,"))
        return { rows: [sql.includes("u.email") ? { ...person, email } : person] };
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
    expect(await res.json()).toMatchObject({
      admin: canManage,
      people: [canManage ? { ...person, email } : person],
    });
    expect(query.mock.calls.some(([sql]) => sql.includes("u.email"))).toBe(canManage);

    const authed: object = new Proxy(
      {},
      { get: (_, key): unknown => (key === "handler" ? (fn: unknown) => fn : authed) },
    );
    const routes = organizationsRoutes({ deps: { prisma: {} }, authed } as never);
    const members = routes.organizations.members.list as unknown as (
      arg: object,
    ) => Promise<unknown>;
    list.mockResolvedValue({ canManage, members: [{ email }], invitations: [] });
    const result = members({
      context: { actor: { userId: "self" }, sessionId: "s" },
      input: { organizationId: "org" },
    });
    if (canManage) await expect(result).resolves.toMatchObject({ members: [{ email }] });
    else await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
  },
);
