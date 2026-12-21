import { z } from "zod";
import { DescriptionSchema, IdSchema, RefSchema, StageAVersionSchema } from "./common.js";
export const LevelSchema = z.union([
  z.literal(0),
  z.literal(25),
  z.literal(50),
  z.literal(75),
  z.literal(100),
]);
export type Level = z.infer<typeof LevelSchema>;
export const PersonalitySixDimsSchema = z
  .object({
    exploration: LevelSchema,
    focus: LevelSchema,
    action: LevelSchema,
    verification: LevelSchema,
    caution: LevelSchema,
    collaboration: LevelSchema,
  })
  .strict()
  .readonly();
export type PersonalitySixDims = z.infer<typeof PersonalitySixDimsSchema>;
export const PresetNameSchema = z.enum(["极速出稿", "日常均衡", "严谨复核", "团队协同"]);

const source = z.enum(["file", "mail", "web", "tool", "memory", "conversation", "skill"]);
export const UntrustedFragmentSchema = z
  .object({ source, trust: z.literal("untrusted"), body: DescriptionSchema })
  .strict()
  .readonly();

// HTTP callers may supply intent and untrusted data only.
export const ClientCommandSchema = z
  .object({
    v: StageAVersionSchema,
    operationId: IdSchema,
    target: RefSchema,
    input: z.array(UntrustedFragmentSchema).min(1).max(128).readonly(),
  })
  .strict()
  .readonly();
export type ClientCommand = z.infer<typeof ClientCommandSchema>;
