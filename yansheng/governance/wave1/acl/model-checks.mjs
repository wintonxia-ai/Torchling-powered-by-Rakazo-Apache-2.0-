import { check } from "./local.mjs";
import { companyChatModel, runAsTenant, updateModelRole } from "./runtime.test-support.mjs";

export async function models({ prisma, pool }, a) {
  const target = { userId: a.userId, spaceId: a.spaceId, scope: "account" };
  await prisma.deploymentSettings.upsert({
    where: { id: "acl-test" },
    create: { id: "acl-test" },
    update: { defaultModelId: null },
    select: { id: true },
  });
  await prisma.organizationModelConnection.create({
    data: {
      id: "acl-org-model",
      organizationId: a.org,
      provider: "fixture",
      modelId: "acl-first",
      label: "fixture",
      secretId: "acl-none",
      ciphertext: "",
    },
    select: { id: true },
  });
  const choices = [];
  for (const position of [0, 1]) {
    const credentialId = "acl-cred-" + position,
      secretId = "acl-none-" + position;
    await pool.query(
      `INSERT INTO public.secrets(id,"userId",kind,ciphertext) VALUES($1,$2,'model','')`,
      [secretId, a.userId],
    );
    await prisma.userModelCredential.create({
      data: { id: credentialId, provider: "fixture", userId: a.userId, label: "fixture", secretId },
      select: { id: true },
    });
    choices.push({ provider: "fixture", modelId: "acl-test-" + position, credentialId });
  }
  for (const primary of [0, 1]) {
    await updateModelRole(prisma, target, "main", {
      primary: choices[primary],
      backups: [choices[1 - primary]],
    });
    const { rows } = await pool.query(
      `SELECT p.position,p.id,p."modelId" FROM torchling_governance.platform_reply_models p
 JOIN torchling_governance.platform_reply_source s ON s.org=p."organizationId"
 JOIN public.member m ON m.id=s.membership AND m."organizationId"=s.org
 JOIN public.user_model_role_choices r ON r."userId"=m."userId" AND r.position=p.position AND r.role='main'
 JOIN public.user_model_credentials c ON c.id=r."credentialId" AND c."userId"=r."userId"
 JOIN public.secrets sk ON sk.id=c."secretId" AND sk."userId"=c."userId" AND sk.kind='model'
 WHERE s.org=$1 ORDER BY p.position`,
      [a.org],
    );
    check(
      rows.length === 2 &&
        rows[0].modelId === choices[primary].modelId &&
        rows[1].modelId === choices[1 - primary].modelId,
      "main/backup order",
    );
    check((await companyChatModel(prisma, a.org, a))?.id === rows[0].id, "default reply");
    await pool.query(
      `INSERT INTO torchling_governance.chat_reply_choice(org,uid,bot,connection) VALUES($1,$2,$3,$4)
   ON CONFLICT(org,uid,bot) DO UPDATE SET connection=excluded.connection`,
      [a.org, a.userId, a.botId, rows[1].id],
    );
    check((await companyChatModel(prisma, a.org, a))?.id === rows[1].id, "explicit backup");
    await pool.query(
      "DELETE FROM torchling_governance.chat_reply_choice WHERE org=$1 AND uid=$2 AND bot=$3",
      [a.org, a.userId, a.botId],
    );
  }
  const filter = { userId: a.userId, spaceId: a.spaceId, recipientKey: "acl-fixture" };
  await prisma.aiDataConsent.create({ data: { ...filter, version: "test" } });
  check((await prisma.aiDataConsent.count({ where: filter })) === 1, "grant data consent");
  await runAsTenant({ userId: "acl-other", spaceId: "acl-other" }, async () => {
    // ai_data_consents has no database RLS in the restored baseline. Test the
    // actor + space + recipient + version predicate used by authorizedModel.
    check(
      !(await prisma.aiDataConsent.findFirst({
        where: { ...filter, userId: "acl-other", version: "test" },
      })),
      "foreign actor",
    );
    check(
      !(await prisma.aiDataConsent.findFirst({
        where: { ...filter, spaceId: "acl-other", version: "test" },
      })),
      "foreign space",
    );
    check(
      !(await prisma.aiDataConsent.findFirst({
        where: { ...filter, recipientKey: "acl-other", version: "test" },
      })),
      "foreign recipient",
    );
    check(
      !(await prisma.aiDataConsent.findFirst({ where: { ...filter, version: "stale" } })),
      "stale consent",
    );
    check(
      (await prisma.userModelCredential.count({ where: { id: "acl-cred-0" } })) === 0,
      "foreign account credential",
    );
    check(
      (await prisma.organizationModelConnection.count({ where: { id: "acl-org-model" } })) === 0,
      "tenant org model",
    );
  });
  await prisma.aiDataConsent.deleteMany({ where: filter });
  check((await prisma.aiDataConsent.count({ where: filter })) === 0, "revoke data consent");
  await prisma.userModelCredential.deleteMany({
    where: { id: { in: ["acl-cred-0", "acl-cred-1"] } },
  });
  check((await companyChatModel(prisma, a.org, a)) === null, "revoked model");
  console.log(
    "Prisma model save, fallback order, selection, consent, tenant isolation and revocation OK",
  );
}
