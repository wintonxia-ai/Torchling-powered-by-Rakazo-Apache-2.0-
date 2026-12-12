import { z } from "zod";

/** Read-only Gateway projection. Each grant keeps its own resource and tool boundaries. */
export const EngineeringCapabilitiesSchema = z.object({
  organization_id: z.string().min(1),
  platform: z.literal("rakazo"),
  bot_id: z.string().min(1),
  mapping: z.enum(["unmapped", "disabled", "mapped"]),
  grants: z.array(
    z.object({
      id: z.string().min(1),
      project: z.string().min(1),
      repository: z.string().min(1),
      branch: z.string().min(1),
      harness: z.string().min(1),
      operations: z.array(z.string()),
      tools: z.array(z.string()),
      state: z.enum(["active", "suspended", "revoked"]),
    }),
  ),
});
export type EngineeringCapabilities = z.infer<typeof EngineeringCapabilitiesSchema>;
