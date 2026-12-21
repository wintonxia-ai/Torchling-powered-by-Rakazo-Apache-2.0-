import { randomUUID } from "node:crypto";
import { createAuth } from "@rakazo/auth";
import type { PrismaClient } from "@rakazo/db";
import { expect } from "vitest";

// Only synthetic accounts in the embedded PG fixture. Mirror the scalar fields
// that Prisma loads during Better Auth sign-in and session renewal.
export const loginSchema = `
 ALTER TABLE public."user" ADD COLUMN "modelCreditCapMicros" bigint, ADD COLUMN "signupSurface" text,
 ADD COLUMN "signupUtmSource" text,
 ADD COLUMN "signupUtmMedium" text,
 ADD COLUMN "signupUtmCampaign" text,
 ADD COLUMN "signupUtmContent" text,
 ADD COLUMN "signupUtmTerm" text,
 ADD COLUMN "signupReferringDomain" text,
 ADD COLUMN "signupPartnerClickId" text,
 ADD COLUMN "createdAt" timestamp DEFAULT now(),
 ADD COLUMN "updatedAt" timestamp DEFAULT now(),
 ADD COLUMN "avatarStyle" text,
 ADD COLUMN "botAvatarSet" text,
 ADD COLUMN "composerModelPicker" boolean,
 ADD COLUMN "streamReplies" boolean,
 ADD COLUMN "notificationSounds" boolean,
 ADD COLUMN "timezone" text,
 ADD COLUMN "locale" text,
 ADD COLUMN "labs" text[],
 ADD COLUMN "marketingEmailOptOutAt" timestamp,
 ADD COLUMN "modelConnectStarts" int,
 ADD COLUMN "pendingCreditsConnect" int,
 ADD COLUMN "billingTrialUsedAt" timestamp,
 ADD COLUMN "byokTrialUsedAt" timestamp,
 ADD COLUMN "modelCreditGrantedAt" timestamp,
 ADD COLUMN "byokTrialCheckoutOrganizationId" text,
 ADD COLUMN "byokTrialCheckoutExpiresAt" timestamp,
 ADD COLUMN "computerSize" text,
 ADD COLUMN "botEmailDailyLimit" int,
 ADD COLUMN "botEmailRepliesEnabled" boolean,
 ADD COLUMN "botEmailAllowedRecipients" text[];
 ALTER TABLE public.organization ADD COLUMN "slug" text,
 ADD COLUMN "logo" text,
 ADD COLUMN "createdAt" timestamp DEFAULT now(),
 ADD COLUMN "metadata" text;
 ALTER TABLE public.session ADD COLUMN "token" text,
 ADD COLUMN "createdAt" timestamp DEFAULT now(),
 ADD COLUMN "updatedAt" timestamp DEFAULT now(),
 ADD COLUMN "ipAddress" text,
 ADD COLUMN "userAgent" text;
 CREATE TABLE public.account("id" text,
 "accountId" text,
 "providerId" text,
 "userId" text,
 "accessToken" text,
 "refreshToken" text,
 "idToken" text,
 "accessTokenExpiresAt" timestamp,
 "refreshTokenExpiresAt" timestamp,
 "scope" text,
 "password" text,
 "createdAt" timestamp DEFAULT now(),
 "updatedAt" timestamp DEFAULT now());
 UPDATE public.organization SET slug=id;
 UPDATE public."user" SET "emailVerified"=true,"avatarStyle"='test',"botAvatarSet"='test',"notificationSounds"=false,
 labs='{}',"modelConnectStarts"=0,"botEmailDailyLimit"=0,"botEmailRepliesEnabled"=false,"botEmailAllowedRecipients"='{}';
 GRANT SELECT,INSERT ON public.account TO rakazo_app;
 GRANT INSERT ON public.session TO rakazo_app;
 UPDATE public.space_members SET role='owner' WHERE "spaceId"='shared' AND "userId"='admin';
 INSERT INTO public.spaces(id,name,"organizationId") SELECT 'team-'||uid,'Default team',org FROM torchling_governance.personal_workspaces
   WHERE org='org' AND uid IN ('admin','lead','member');
 INSERT INTO public.space_members SELECT 'team-'||uid,uid,'owner',org FROM torchling_governance.personal_workspaces
   WHERE org='org' AND uid IN ('admin','lead','member');
 INSERT INTO public.bots(id,"spaceId","userId",name) SELECT 'leader-'||uid,'team-'||uid,uid,'Leader' FROM torchling_governance.personal_workspaces
   WHERE org='org' AND uid IN ('admin','lead','member');
 INSERT INTO torchling_governance.ai_organizations(org,owner_id,space_id,leader,kind,is_default,name,charter,request_id)
   SELECT org,uid,'team-'||uid,'leader-'||uid,'evolution',true,'Team','Study',gen_random_uuid() FROM torchling_governance.personal_workspaces
   WHERE org='org' AND uid IN ('admin','lead','member');
`;

export async function companyLogin(prisma: PrismaClient, userId: string) {
  const baseURL = "https://example.test";
  const auth = createAuth(prisma, {
    secret: randomUUID() + randomUUID(),
    baseURL,
    webOrigin: baseURL,
    signupsEnabled: undefined,
    signupAllowlist: undefined,
    extraOrigins: [],
  });
  const email = (
    await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } })
  ).email;
  const password = randomUUID();
  await prisma.account.create({
    data: {
      id: randomUUID(),
      providerId: "credential",
      userId,
      accountId: userId,
      password: await (await auth.$context).password.hash(password),
    },
  });
  const response = await auth.handler(
    new Request(baseURL + "/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseURL },
      body: JSON.stringify({ email, password }),
    }),
  );
  expect(response.status).toBe(200);
  const cookie = response.headers
    .getSetCookie()
    .map((v) => v.split(";")[0])
    .join("; ");
  const organizations = await auth.handler(
    new Request(baseURL + "/api/auth/organization/list", { headers: { cookie } }),
  );
  expect(organizations.status).toBe(200);
  expect(await organizations.json()).toMatchObject([{ id: "org", name: "Enterprise org" }]);
  return { auth, cookie };
}
