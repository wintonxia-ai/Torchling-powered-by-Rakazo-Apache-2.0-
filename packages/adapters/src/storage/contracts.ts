import { z } from "zod";

export const storageInput = z.strictObject({
  id: z
    .string()
    .regex(/^[\w-]{1,200}$/)
    .optional(),
  parent: z
    .string()
    .regex(/^[\w-]{1,200}$/)
    .nullable()
    .optional(),
  name: z.string().trim().min(1).max(200).optional(),
  media: z
    .string()
    .regex(/^[\w.+-]+\/[\w.+-]+$/)
    .optional(),
  content: z.string().max(22500000).optional(),
  q: z.string().max(200).optional(),
  view: z.enum(["trash", "recent", "normal"]).optional(),
});
