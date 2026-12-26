import { z } from "zod";
import { CountSchema, DescriptionSchema } from "../stage-a/common.js";
import { LiveMeetingEligibilityReasonCodeSchema } from "./state-machine.js";

export const BotExternalIdentitySourceSchema = z.enum(["torchlink", "bot_email"]);

// The resolver chooses the authoritative source even on denial. Never substitute
// a legacy mailbox when a TorchLink binding is missing or revoked.
export const BotExternalIdentitySchema = z.discriminatedUnion("eligible", [
  z
    .object({
      eligible: z.literal(true),
      source: BotExternalIdentitySourceSchema,
      mailboxAddress: z.email(),
      fencingEpoch: CountSchema.nullable(),
      reasonCode: z.null(),
      humanReasonZh: z.null(),
    })
    .strict()
    .refine(
      ({ source, fencingEpoch }) => (source === "torchlink") === (fencingEpoch !== null),
      "Only a TorchLink binding has a fencing epoch",
    ),
  z
    .object({
      eligible: z.literal(false),
      source: BotExternalIdentitySourceSchema,
      mailboxAddress: z.null(),
      fencingEpoch: z.null(),
      reasonCode: LiveMeetingEligibilityReasonCodeSchema.extract([
        "NO_EXTERNAL_MAILBOX",
        "BOT_ARCHIVED",
        "SPACE_ACCESS_REVOKED",
      ]),
      humanReasonZh: DescriptionSchema.trim().min(1),
    })
    .strict(),
]);
export type BotExternalIdentity = z.infer<typeof BotExternalIdentitySchema>;
