import { z } from "zod";

const minute = z.int().min(0).max(1439);
const money = z.number().min(0).max(99_999_999.9999).multipleOf(0.0001);
const tokens = z.int().nonnegative();
const daily = z.int().min(0).max(10);
export const ProactiveSettingsSchema = z.strictObject({
  quietEnabled: z.boolean(),
  quietStartMin: minute,
  quietEndMin: minute,
  quietWeekends: z.boolean(),
  digestEnabled: z.boolean(),
  morningDigestMin: minute,
  eveningDigestMin: minute,
  botDailyProactiveCap: daily,
  monthlyProactiveCapCny: money.nullable(),
  monthlyProactiveTokenCap: tokens.nullable(),
  routineOfferEnabled: z.boolean(),
  vipSenderRules: z.array(z.string().trim().min(1).max(254)).max(50),
});
export const ProactiveOrgPolicySchema = z.strictObject({
  monthlyProactiveCapCny: money,
  monthlyProactiveTokenCap: tokens,
  defaultUserMonthlyCapCny: money,
  defaultUserMonthlyTokenCap: tokens,
  defaultBotDailyCap: daily,
});
export const ProactiveSettingsPatch = ProactiveSettingsSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
);
export const ProactiveOrgPolicyPatch = ProactiveOrgPolicySchema.partial().refine(
  (value) => Object.keys(value).length > 0,
);
export const RoutineOfferResponse = z.strictObject({
  botId: z.string().min(1).max(256),
  patternHash: z.string().min(16).max(128),
  status: z.enum(["accepted", "declined"]),
});
const spend = z.strictObject({
  costCny: z.number().nonnegative(),
  tokens: z.number().nonnegative(),
});
export const ProactiveUsageSchema = z.strictObject({
  month: z.string(),
  user: spend,
  org: spend.nullable(),
  limits: ProactiveSettingsSchema.pick({
    monthlyProactiveCapCny: true,
    monthlyProactiveTokenCap: true,
    botDailyProactiveCap: true,
  }),
});
