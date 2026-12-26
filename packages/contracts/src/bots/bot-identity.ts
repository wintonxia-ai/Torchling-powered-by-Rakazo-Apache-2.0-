import { z } from "zod";

export const externalBotClass = z.enum([
  "personal_external",
  "enterprise_public",
  "project_public",
]);
export const botIdentityClass = externalBotClass.or(z.literal("private_internal"));
export type BotIdentityClass = z.infer<typeof botIdentityClass>;

const bot = z.string().trim().min(1).max(160);
export const bindExternalBot = z.strictObject({ action: z.literal("bindExternalBot"), bot });
export const unbindExternalBot = z.strictObject({ action: z.literal("unbindExternalBot"), bot });
export type PersonalExternalBotSummary = {
  id: string;
  name: string;
  identityClass: "personal_external";
};
export const PRIVATE_BOT_EXTERNAL_DISABLED = "PRIVATE_BOT_EXTERNAL_DISABLED";
export const PRIVATE_BOT_NOT_ELIGIBLE = "PRIVATE_BOT_NOT_ELIGIBLE";
