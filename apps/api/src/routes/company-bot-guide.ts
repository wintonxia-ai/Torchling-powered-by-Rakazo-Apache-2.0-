import { z } from "zod";

export const publicBotGuideFields = z.strictObject({
  responsibilities: z.string().trim().max(3000),
  collaboration: z.string().trim().max(3000),
  example: z.string().trim().max(800),
});
