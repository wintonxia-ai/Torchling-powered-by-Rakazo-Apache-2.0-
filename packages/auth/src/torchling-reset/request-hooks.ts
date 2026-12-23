import {
  emailAllowed,
  isMessagingEmail,
  partnerClickFromHeaders,
  signupAttributionFromHeaders,
  signupPolicyFromEnv,
} from "@rakazo/core";
import type { PrismaClient, SecurityEventType } from "@rakazo/db";
import { recordSecurityEvent, runAsSystem } from "@rakazo/db";
import { APIError, addOAuthServerContext, createAuthMiddleware } from "better-auth/api";
import { parseSetCookieHeader } from "better-auth/cookies";
import { sessionForAuthHook } from "../account-security.js";
import { emailLocale, passwordResetEmail } from "../email.js";
import type { AuthEnv } from "../index.js";
import type { oidcDiscovery } from "../oidc.js";
import { isCurrentOidcAccount } from "../oidc.js";
import { isBuiltinAuthorizationURL, requestProviderId } from "../social.js";
import { openIdToken } from "../token-storage.js";

const SEND_SIGN_IN_CODE_PATH = "/email-otp/send-verification-otp";
const CODE_SIGN_IN_PATH = "/sign-in/email-otp";

export const CREDENTIAL_PATHS = [
  "/sign-in/email",
  "/sign-up/email",
  "/request-password-reset",
  SEND_SIGN_IN_CODE_PATH,
  CODE_SIGN_IN_PATH,
] as const;

/**
 * The email OTP plugin also exposes OTP email verification, password reset and
 * email change. Rakazo uses links for those, so only sign-in codes stay open.
 */
function isUnusedEmailCodePath(path: string, body: { type?: unknown } | undefined): boolean {
  if (path === SEND_SIGN_IN_CODE_PATH) return body?.type !== "sign-in";
  return path.startsWith("/email-otp/") || path === "/forget-password/email-otp";
}

/** Routes that end sessions other than the caller's own sign-out. Recorded per deleted session. */
export const REVOCATION_PATHS = new Set([
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
]);

/**
 * Whether a successful request ends every other sign-in, as someone does after losing a device.
 * Installed page apps hold their own tokens, so those end with it even when no session was left.
 */
function signsOutEverywhere(path: string, body: unknown): boolean {
  if (path === "/revoke-sessions" || path === "/revoke-other-sessions") return true;
  return path === "/change-password" && isRecord(body) && body.revokeOtherSessions === true;
}

export function revokePageApps(prisma: PrismaClient, userId: string) {
  return runAsSystem("revoke page apps with every sign-in", () =>
    prisma.pageApp.deleteMany({ where: { userId } }),
  );
}

/** Successful account changes worth an audit row. Sign-in, sign-up, sign-out and deletion use hooks. */
const ACCOUNT_EVENT_PATHS: Record<string, SecurityEventType> = {
  "/change-password": "auth.password.changed",
  "/set-password": "auth.password.changed",
  "/passkey/verify-registration": "auth.passkey.added",
  "/passkey/update-passkey": "auth.passkey.changed",
  "/passkey/delete-passkey": "auth.passkey.removed",
};

export function requestHooks(
  prisma: PrismaClient,
  env: AuthEnv,
  admission: (headers: Headers | undefined) => ReturnType<typeof signupPolicyFromEnv>,
  discovery: ReturnType<typeof oidcDiscovery> | undefined,
) {
  return {
    before: createAuthMiddleware(async (ctx) => {
      const providerId = requestProviderId(ctx);
      if (
        (ctx.path === "/sign-in/social" || ctx.path === "/link-social") &&
        ctx.body?.idToken &&
        (providerId === "google" || providerId === "apple")
      )
        throw new APIError("FORBIDDEN", { message: "Browser sign-in required" });

      if (ctx.path === "/sign-in/social") {
        await addOAuthServerContext({
          signupAttribution: signupAttributionFromHeaders(ctx.headers),
          partnerClickId: partnerClickFromHeaders(ctx.headers),
        });
      }
      if (
        ctx.path === "/sign-in/social" &&
        typeof providerId === "string" &&
        ctx.body?.additionalData?.reauthenticate === true
      ) {
        if (providerId !== "oidc") throw new APIError("FORBIDDEN");
        const session = await sessionForAuthHook(ctx);
        if (!session || isMessagingEmail(session.user.email)) throw new APIError("UNAUTHORIZED");
        const accounts = await ctx.context.internalAdapter.findAccounts(session.user.id);
        const current = await Promise.all(
          accounts.map((account) =>
            isCurrentOidcAccount(account, env.oidc?.issuer, ctx.context.secretConfig),
          ),
        );
        const accountIds = accounts
          .filter((_, index) => current[index])
          .map((account) => account.accountId);
        if (!accountIds.length || ctx.body.idToken) throw new APIError("FORBIDDEN");
        await addOAuthServerContext({
          reauthProviderId: providerId,
          reauthUserId: session.user.id,
          reauthSessionToken: session.session.token,
          reauthAccountIds: accountIds,
          reauthStartedAt: Math.floor(Date.now() / 1_000),
        });
      }
      if (ctx.path === "/expo-authorization-proxy") {
        const authorizationURL = String(ctx.query?.authorizationURL ?? "");
        const builtin =
          env.social?.providers.some((provider) =>
            isBuiltinAuthorizationURL(provider.id, authorizationURL),
          ) ?? false;
        if (!(builtin || (await discovery?.isAuthorizationURL(authorizationURL)))) {
          throw new APIError("BAD_REQUEST", { message: "Invalid authorizationURL" });
        }
      }
      for (const value of [ctx.body?.email, ctx.body?.newEmail]) {
        if (typeof value === "string" && isMessagingEmail(value)) {
          throw new APIError("BAD_REQUEST", { message: "Email is not available" });
        }
      }
      if (
        env.passwordAuth === false &&
        [...CREDENTIAL_PATHS, "/reset-password", "/change-password", "/set-password"].includes(
          ctx.path,
        )
      ) {
        throw new APIError("FORBIDDEN", {
          code: "PASSWORD_AUTH_DISABLED",
          message: "Password authentication is disabled",
        });
      }
      if (ctx.path === "/reset-password") {
        // A reset proves the mailbox, not the logins someone added before it. Clean up
        // first, so a failure leaves the token unused for another try.
        const token = ctx.body?.token ?? ctx.query?.token;
        const reset =
          typeof token === "string"
            ? await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`)
            : null;
        const user =
          reset && reset.expiresAt > new Date()
            ? await ctx.context.internalAdapter.findUserById(reset.value)
            : null;
        if (user && !user.emailVerified) await revokeUnprovenCredentials(prisma, user.id);
      }
      if (isUnusedEmailCodePath(ctx.path, ctx.body)) throw new APIError("NOT_FOUND");
      if (ctx.path === SEND_SIGN_IN_CODE_PATH || ctx.path === CODE_SIGN_IN_PATH) {
        // A code for an unknown address creates an account, so it passes the
        // same registration policy as password signup. A refused address is
        // answered like any other so replies do not reveal which accounts exist.
        const email = String(ctx.body?.email ?? "")
          .trim()
          .toLowerCase();
        if (!(await ctx.context.internalAdapter.findUserByEmail(email))) {
          const policy = admission(ctx.headers);
          if (!policy.enabled || !emailAllowed(email, policy.allowlist)) {
            if (ctx.path === SEND_SIGN_IN_CODE_PATH) return ctx.json({ success: true });
            throw new APIError("BAD_REQUEST", { code: "INVALID_OTP", message: "Invalid OTP" });
          }
        }
      }
      let policy =
        ctx.path === "/sign-up/email"
          ? admission(ctx.headers)
          : ctx.path === "/sign-in/email"
            ? signupPolicyFromEnv(env)
            : undefined;
      let requireEmailVerification = false;
      if (ctx.path === "/sign-up/email") {
        if (!policy?.enabled) {
          throw new APIError("BAD_REQUEST", {
            code: "REGISTRATION_CLOSED",
            message: "Registration is closed",
          });
        }
        const email = String(ctx.body?.email ?? "");
        if (!emailAllowed(email, policy.allowlist)) {
          throw new APIError("BAD_REQUEST", {
            code: "EMAIL_NOT_ALLOWED",
            message: "Email is not allowed to register",
          });
        }
        if (policy.allowlist.length > 0 && !env.email) {
          throw new APIError("BAD_REQUEST", {
            message: "Registration requires email delivery",
          });
        }
        requireEmailVerification = policy.allowlist.length > 0;
      } else if (policy) {
        requireEmailVerification = policy.allowlist.length > 0;
      }
      const { findSession, updateUser } = ctx.context.internalAdapter;
      // This branch is only available to in-process API calls. Never trust a browser header.
      const managedReset =
        ctx.path === "/request-password-reset" &&
        !ctx.request &&
        ctx.headers?.get("x-torchling-member-reset") === "1";
      if (managedReset && !env.email) throw new APIError("BAD_REQUEST");
      // An SSO sign-in may find an account the directory made; validateUserInfo decides.
      const directoryClaim = Boolean(env.directoryProvisioning) && isOidcCallback(ctx);
      // Google and Apple mark an email verified only for mailboxes they host, which proves
      // current control, so their sign-in may join a verified account with that address.
      const providerHostedClaim = isProviderHostedCallback(ctx);
      // Return a request-local override; mutating the shared auth options
      // would leak a concurrent request's policy into another signup.
      return {
        context: {
          context: {
            ...(managedReset || policy || directoryClaim || providerHostedClaim
              ? {
                  options: {
                    ...(managedReset
                      ? {
                          emailAndPassword: {
                            resetPasswordTokenExpiresIn: 900,
                            sendResetPassword: async ({
                              user,
                              url,
                            }: {
                              user: { id: string; name: string; email: string };
                              url: string;
                            }) => {
                              if (!env.email) throw new APIError("BAD_REQUEST");
                              const saved = await prisma.user.findUnique({
                                where: { id: user.id },
                                select: {
                                  locale: true,
                                  deactivatedAt: true,
                                  email: true,
                                  emailVerified: true,
                                },
                              });
                              if (
                                !saved?.emailVerified ||
                                saved.deactivatedAt ||
                                saved.email !== user.email
                              )
                                throw new APIError("FORBIDDEN");
                              try {
                                await env.email.send(
                                  await passwordResetEmail(user, url, emailLocale(saved.locale)),
                                );
                              } catch {
                                await prisma.verification.deleteMany({ where: { value: user.id } });
                                throw new APIError("BAD_GATEWAY");
                              }
                            },
                          },
                        }
                      : policy
                        ? { emailAndPassword: { requireEmailVerification } }
                        : {}),
                    ...(directoryClaim
                      ? {
                          account: {
                            accountLinking: {
                              disableImplicitLinking: false,
                              requireLocalEmailVerified: false,
                            },
                          },
                        }
                      : {}),
                    ...(providerHostedClaim
                      ? { account: { accountLinking: { disableImplicitLinking: false } } }
                      : {}),
                  },
                }
              : {}),
            internalAdapter: {
              ...ctx.context.internalAdapter,
              // Better Auth drops an unverified account's logins and sessions when a
              // code proves the mailbox; credentials Rakazo stores elsewhere go too.
              ...(ctx.path === CODE_SIGN_IN_PATH
                ? {
                    updateUser: async (...args: Parameters<typeof updateUser>) => {
                      if (args[1].emailVerified === true)
                        await revokeUnprovenCredentials(prisma, args[0]);
                      return updateUser(...args);
                    },
                  }
                : {}),
              // Authorize at lookup: bearer conversion happens after before
              // hooks, and auth mutations also read sessions through here.
              findSession: async (token: string) => {
                const session = await findSession(token);
                if (!session || isMessagingEmail(session.user.email)) return null;
                if (deactivated(session.user)) return null;
                if (session.user.emailVerified) return session;
                if (env.oidc?.allowSignupBypass) {
                  const accounts = await ctx.context.internalAdapter.findAccounts(session.user.id);
                  if (accounts.some((account) => account.providerId === "oidc")) return session;
                }
                policy ??= signupPolicyFromEnv(env);
                return policy.allowlist.length === 0 ? session : null;
              },
            },
          },
        },
      };
    }),
    after: createAuthMiddleware(async (ctx) => {
      const accountEvent = ACCOUNT_EVENT_PATHS[ctx.path];
      if (accountEvent && !(ctx.context.returned instanceof APIError)) {
        await recordSecurityEvent({
          type: accountEvent,
          userId: ctx.context.session?.user.id,
          metadata: { via: ctx.path },
        });
      }
      const signedIn = ctx.context.session?.user.id;
      if (
        signedIn &&
        signsOutEverywhere(ctx.path, ctx.body) &&
        !(ctx.context.returned instanceof APIError)
      )
        await revokePageApps(prisma, signedIn);
      const returned = ctx.context.returned;
      // These routes fall back to the stored ID token, which is sealed at rest.
      if (
        (ctx.path === "/get-access-token" || ctx.path === "/refresh-token") &&
        isRecord(returned) &&
        typeof returned.idToken === "string"
      ) {
        const idToken = await openIdToken(ctx.context.secretConfig, returned.idToken);
        return ctx.json({ ...returned, idToken: idToken ?? undefined });
      }
      const redacted = withoutSessionTokens(ctx.path, returned);
      if (redacted) return ctx.json(redacted);
      const signed = withSignedSessionToken(ctx.context, returned);
      if (signed) return ctx.json(signed);
    }),
  };
}

async function revokeUnprovenCredentials(prisma: PrismaClient, userId: string) {
  // Auth requests carry a database context, which a batch $transaction([...]) cannot.
  await prisma.$transaction(async (tx) => {
    await tx.passkey.deleteMany({ where: { userId } });
    await tx.account.deleteMany({ where: { userId, providerId: { not: "credential" } } });
    await tx.messagingIdentity.deleteMany({ where: { userId } });
    await tx.messagingLinkCode.deleteMany({ where: { userId } });
    await tx.pageApp.deleteMany({ where: { userId } });
    await tx.userDevice.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });
}

/**
 * A session token is a bearer credential. Session reads describe sessions
 * without handing any of them out; sign-in and sign-up still return the token
 * they just issued. Returns the redacted body, or undefined to keep it.
 */
function withoutSessionTokens(
  path: string,
  returned: unknown,
): Record<string, unknown> | unknown[] | undefined {
  if (path === "/list-sessions" && Array.isArray(returned)) {
    return returned.map(withoutToken);
  }
  if (
    (path === "/get-session" || path === "/update-session") &&
    isRecord(returned) &&
    isRecord(returned.session)
  ) {
    return { ...returned, session: withoutToken(returned.session) };
  }
  return undefined;
}

/**
 * A sign-in body carries the new session's raw token, which the bearer plugin
 * refuses. Swap in the signed value from the session cookie, so a native client
 * that keeps the body token stores a bearer that works.
 */
function withSignedSessionToken(
  context: {
    newSession: { session: { token: string } } | null;
    responseHeaders?: Headers;
    authCookies: { sessionToken: { name: string } };
  },
  returned: unknown,
): Record<string, unknown> | undefined {
  const token = context.newSession?.session.token;
  if (!token || !isRecord(returned)) return undefined;
  const cookie = parseSetCookieHeader(context.responseHeaders?.get("set-cookie") ?? "").get(
    context.authCookies.sessionToken.name,
  );
  if (!cookie?.value || cookie["max-age"] === 0) return undefined;
  const signed = decodeURIComponent(cookie.value);
  if (!signed.startsWith(`${token}.`)) return undefined;
  if (returned.token === token) return { ...returned, token: signed };
  if (isRecord(returned.session) && returned.session.token === token) {
    return { ...returned, session: { ...returned.session, token: signed } };
  }
  return undefined;
}

function withoutToken(session: unknown): unknown {
  if (!isRecord(session)) return session;
  const { token: _token, ...rest } = session;
  return rest;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Set while the directory has turned the account off. */
export function deactivated(user: object): boolean {
  return "deactivatedAt" in user && Boolean(user.deactivatedAt);
}

function isProviderHostedCallback(
  ctx: { path?: string; params?: Record<string, unknown> } | null | undefined,
): boolean {
  return (
    ctx?.path === "/callback/:id" && (ctx.params?.id === "google" || ctx.params?.id === "apple")
  );
}

export function isOidcCallback(
  ctx: { path?: string; params?: Record<string, unknown> } | null | undefined,
): boolean {
  return ctx?.path === "/callback/:id" && ctx.params?.id === "oidc";
}
