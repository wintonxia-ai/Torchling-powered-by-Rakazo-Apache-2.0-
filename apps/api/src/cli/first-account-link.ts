import { contentKeyProviderFromEnv, unwrapEnvFromKeyManager } from "@rakazo/adapters";
import { checkSnapshot } from "@rakazo/core/node/stage-a-boot";
import { createDb } from "@rakazo/db";
import { issueFirstAccountLink } from "../auth/first-account-link.js";
import { loadEnv } from "../env.js";

await unwrapEnvFromKeyManager();
const company =
  process.env.NODE_ENV === "production" && process.env.TORCHLING_PRODUCTION_GOVERNANCE === "1";
const source = company ? checkSnapshot()?.env : process.env;
if (!source) throw new Error("Unverified company setup");
const env = loadEnv(source);
if (!env.firstAccountSetup) {
  throw new Error("Configure first-account setup before generating a link");
}
const { prisma, pool } = createDb(env.databaseUrl, { keyProvider: contentKeyProviderFromEnv() });
try {
  const link = await issueFirstAccountLink(prisma, new URL(env.webOrigin).origin);
  if (link) {
    process.stdout.write(`${link.href}\n`);
  } else {
    process.stderr.write("First-account setup is closed for this deployment.\n");
    process.exitCode = 1;
  }
} finally {
  await prisma.$disconnect();
  await pool.end();
}
