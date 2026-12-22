import { randomUUID } from "node:crypto";
import type { Auth } from "@rakazo/auth";
import { checkBreachedPassword } from "@rakazo/auth";
import {
  companyInvitationErrors as errors,
  isMessagingEmail,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  parseAllowlist,
  signupsOpen,
} from "@rakazo/core";
import type { Db, Prisma } from "@rakazo/db";
import {
  companyWorkspaceOrg,
  ensureCompanyHomeInTransaction,
  liveCompanySpace,
  lockOrganizationMembers,
  lockOrganizationSpaces,
  normalizeEmail,
  runAsSystem,
  withTransactionRetry,
} from "@rakazo/db";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env.js";

type Code = keyof typeof errors;
function refuse(c: Context, code: Code) {
  const [status, message] = errors[code];
  return c.json({ code, message }, status);
}
const inputSchema = z.strictObject({
  invitationId: z.uuid(),
  email: z.string().trim().max(254).pipe(z.email()).transform(normalizeEmail),
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\p{Cc}]+$/u),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
});

// Never return the stored address, inviter identity or organization id to the browser.
async function checkInvitation(db: Pick<Db, "invitation" | "$queryRaw">, org: string, id: string) {
  const invite = await db.invitation.findFirst({
    where: { id, organizationId: org, role: "member" },
    select: {
      status: true,
      expiresAt: true,
      email: true,
      organization: { select: { name: true } },
    },
  });
  if (!invite || isMessagingEmail(invite.email)) return "INVITATION_INVALID";
  if (invite.status === "accepted") return "INVITATION_USED";
  if (invite.status !== "pending") return "INVITATION_INVALID";
  if (invite.expiresAt.getTime() <= Date.now()) return "INVITATION_EXPIRED";
  if (!(await liveCompanySpace(db, org))) return "INVITATION_INVALID";
  return invite;
}

async function enroll(
  tx: Prisma.TransactionClient,
  org: string,
  input: { invitationId: string; email: string; name: string; hash: string },
): Promise<Code | null> {
  const { invitationId, email, name, hash } = input;
  await lockOrganizationMembers(tx, org);
  await lockOrganizationSpaces(tx, org);
  const invitation = await checkInvitation(tx, org, invitationId);
  if (typeof invitation === "string") return invitation;
  if (invitation.email !== email) return "INVITATION_EMAIL_MISMATCH";
  if (
    await tx.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true },
    })
  )
    return "ACCOUNT_EXISTS";
  const claimed = await tx.invitation.updateMany({
    where: {
      id: invitationId,
      organizationId: org,
      email,
      role: "member",
      status: "pending",
      expiresAt: { gt: new Date() },
    },
    data: { status: "accepted" },
  });
  if (!claimed.count) return "INVITATION_INVALID";
  const userId = randomUUID();
  // An administrator may have copied the link by hand. It does not verify a mailbox.
  await tx.user.create({
    data: {
      id: userId,
      name,
      email,
      emailVerified: false,
      accounts: {
        create: {
          id: randomUUID(),
          accountId: userId,
          providerId: "credential",
          password: hash,
        },
      },
    },
    select: { id: true },
  });
  await tx.member.create({
    data: { id: randomUUID(), organizationId: org, userId, role: "member", createdAt: new Date() },
  });
  const space = await ensureCompanyHomeInTransaction(tx, org, userId, "join");
  if (!space) throw Error("企业私人空间初始化失败");
  await tx.securityEvent.create({
    data: { type: "auth.sign_up", userId, metadata: { via: "/invitation/accept-signup" } },
  });
  await tx.auditEvent.create({
    data: {
      organizationId: org,
      actorType: "user",
      actorId: userId,
      action: "organization.member.joined",
      targetType: "invitation",
      targetId: invitationId,
      outcome: "success",
    },
  });
  return null;
}

export function mountCompanyInvitation(app: Hono, env: AppEnv, auth: Auth, prisma: Db) {
  if (signupsOpen(env.signupsEnabled) || env.passwordAuth === false) return;
  const org = companyWorkspaceOrg();
  if (!org) return;
  app.get("/api/auth/invitation/:id", async (c) => {
    c.header("Cache-Control", "no-store");
    const id = c.req.param("id");
    if (!z.uuid().safeParse(id).success) return refuse(c, "INVITATION_INVALID");
    const invite = await runAsSystem("preview a company invitation", () =>
      checkInvitation(prisma, org, id),
    );
    if (typeof invite === "string") return refuse(c, invite);
    const [local, domain] = invite.email.split("@");
    const name = Array.from(invite.organization.name);
    return c.json({
      valid: true,
      organizationName:
        name.length > 4
          ? `${name.slice(0, 2).join("")}＊＊${name.slice(-2).join("")}`
          : `${name[0]}＊＊`,
      maskedEmail: `${local?.slice(0, 1)}***@${domain}`,
    });
  });
  app.post("/api/auth/invitation/accept-signup", async (c) => {
    c.header("Cache-Control", "no-store");
    if (c.req.header("origin") !== new URL(env.webOrigin).origin) return refuse(c, "ORIGIN_DENIED");
    let body: unknown;
    try {
      body = await c.req.json();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return refuse(c, "INVALID_INPUT");
    }
    const parsed = inputSchema.safeParse(body);
    if (!parsed.success) {
      const fields = z.flattenError(parsed.error).fieldErrors;
      return refuse(
        c,
        fields.invitationId
          ? "INVITATION_INVALID"
          : fields.password
            ? "INVALID_PASSWORD"
            : "INVALID_INPUT",
      );
    }
    const { invitationId, email, name, password } = parsed.data;
    return runAsSystem("create a member from a single-use company invitation", async () => {
      const invitation = await checkInvitation(prisma, org, invitationId);
      if (typeof invitation === "string") return refuse(c, invitation);
      if (invitation.email !== email) return refuse(c, "INVITATION_EMAIL_MISMATCH");
      if (parseAllowlist(env.signupAllowlist).length)
        return refuse(c, "EMAIL_VERIFICATION_REQUIRED");
      const context = await auth.$context;
      if (env.breachedPasswordCheck && (await checkBreachedPassword(password, context.logger)))
        return refuse(c, "PASSWORD_COMPROMISED");
      const hash = await context.password.hash(password);
      const result = await withTransactionRetry(() =>
        prisma.$transaction((tx) => enroll(tx, org, { invitationId, email, name, hash }), {
          isolationLevel: "Serializable",
        }),
      );
      return result ? refuse(c, result) : c.json({ ok: true });
    });
  });
}
