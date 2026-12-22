import { randomUUID } from "node:crypto";
import type { Auth } from "@rakazo/auth";
import type { Db } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import type { AppEnv } from "../env.js";
import { mountCompanyInvitation } from "./company-invitation.js";

afterEach(() => vi.unstubAllEnvs());

function invitation(company = true) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", company ? "1" : "0");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "fixture");
  const origin = "https://qa.example.invalid";
  const app = new Hono();
  const email = "invited@qa.example.invalid";
  const id = randomUUID();
  const invite = {
    email,
    status: "pending",
    expiresAt: new Date(Date.now() + 60000),
    organization: { name: "合成测试公司" },
  };
  const findFirst = vi.fn(async () => invite);
  const db = { invitation: { findFirst }, $queryRaw: async () => [{ id: "shared" }] };
  const hash = vi.fn(async () => randomUUID());
  mountCompanyInvitation(
    app,
    { webOrigin: origin, signupsEnabled: "false" } as AppEnv,
    { $context: Promise.resolve({ password: { hash } }) } as unknown as Auth,
    db as unknown as Db,
  );
  const preview = () => app.request(`/api/auth/invitation/${id}`);
  const submit = (address: string) =>
    app.request("/api/auth/invitation/accept-signup", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({
        invitationId: id,
        email: address,
        name: "合成成员",
        password: randomUUID().slice(0, 13),
      }),
    });
  return { email, id, invite, findFirst, preview, submit, hash };
}

it("exposes no invitation signup route outside an enrolled company", async () => {
  const f = invitation(false);
  expect((await f.submit(f.email)).status).toBe(404);
  expect(f.findFirst).not.toHaveBeenCalled();
});

it("limits anonymous previews to a masked address and company for an ordinary member", async () => {
  const f = invitation();
  const response = await f.preview();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    valid: true,
    organizationName: "合成＊＊公司",
    maskedEmail: "i***@qa.example.invalid",
  });
  expect(f.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({ where: { id: f.id, organizationId: "fixture", role: "member" } }),
  );
});

it("requires the full address before hashing a new password", async () => {
  const f = invitation();
  const result = await f.submit("impostor@qa.example.invalid");
  expect(result.status).toBe(403);
  expect(await result.json()).toMatchObject({ code: "INVITATION_EMAIL_MISMATCH" });
  expect(f.hash).not.toHaveBeenCalled();
});

it("declines expired invitations before creating any credentials", async () => {
  const f = invitation();
  f.invite.expiresAt = new Date(0);
  const result = await f.submit(f.email);
  expect(result.status).toBe(410);
  expect(await result.json()).toMatchObject({ code: "INVITATION_EXPIRED" });
  expect(f.hash).not.toHaveBeenCalled();
});
