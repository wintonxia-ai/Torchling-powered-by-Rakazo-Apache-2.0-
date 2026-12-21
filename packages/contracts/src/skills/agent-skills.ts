import * as z from "zod";
import { SpaceAvailabilitySchema } from "../account/space-availability.js";
import { Id } from "../ids.js";

export const AgentSkillSourceSchema = z.enum(["user", "builtin", "plugin"]);
export type AgentSkillSource = z.infer<typeof AgentSkillSourceSchema>;

export const AvailabilityKindSchema = z.enum(["skill", "mcpServer", "install"]);
export type AvailabilityKind = z.infer<typeof AvailabilityKindSchema>;

/** One of the user's own items, across all their spaces, for choosing what a space can use. */
export const AccountItemSchema = z.object({
  kind: AvailabilityKindSchema,
  id: Id,
  name: z.string(),
  availability: SpaceAvailabilitySchema,
});
export type AccountItem = z.infer<typeof AccountItemSchema>;

export const AgentSkillSchema = z.object({
  id: Id,
  name: z.string(),
  description: z.string(),
  content: z.string(),
  source: AgentSkillSourceSchema,
  readOnly: z.boolean(),
  organization: z.boolean().optional(),
  installId: Id.optional(),
  /** Absent for built-in skills, which every space has. */
  availability: SpaceAvailabilitySchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgentSkill = z.infer<typeof AgentSkillSchema>;

export const AgentSkillCatalogEntrySchema = AgentSkillSchema.pick({
  id: true,
  name: true,
  description: true,
  source: true,
  readOnly: true,
  organization: true,
  installId: true,
  availability: true,
});
export type AgentSkillCatalogEntry = z.infer<typeof AgentSkillCatalogEntrySchema>;

export const CreateAgentSkillInput = z
  .object({
    content: z
      .string()
      .min(1, "请填写技能内容。")
      .max(100_000, "技能内容不能超过 100000 个字符。")
      .optional(),
    name: z.string().min(1, "请填写技能名称。").max(80, "技能名称不能超过 80 个字符。").optional(),
    description: z
      .string()
      .min(1, "请填写技能简介。")
      .max(2000, "技能简介不能超过 2000 个字符。")
      .optional(),
    body: z.string().max(100_000, "技能正文不能超过 100000 个字符。").optional(),
    organization: z.boolean().optional(),
  })
  .superRefine((input, ctx) => {
    if (input.content?.trim()) return;
    if (!input.name?.trim() || !input.description?.trim()) {
      ctx.addIssue({
        code: "custom",
        message: "请填写技能名称和简介（正文可选），或提供完整的 SKILL.md 文档。",
        path: ["content"],
      });
    }
  });

const MAX_SKILL_FILE_PATH_LENGTH = 240;
const MAX_SKILL_FILE_BYTES = 100_000;

const AgentSkillFileInput = z.strictObject({
  path: z
    .string()
    .min(1, "请填写附件路径。")
    .max(MAX_SKILL_FILE_PATH_LENGTH, { abort: true, error: "技能附件路径不能超过 240 个字符。" })
    .refine(
      (path) =>
        !/[\\:%?#\p{Cc}\p{Cs}]/u.test(path) &&
        !Object.hasOwn(Object.prototype, path) &&
        path.toLowerCase() !== "skill.md" &&
        path
          .split("/")
          .every(
            (segment) =>
              segment !== "" && segment !== "." && segment !== ".." && segment === segment.trim(),
          ),
      "请使用技能目录内的相对路径。",
    ),
  content: z
    .string()
    .max(MAX_SKILL_FILE_BYTES, { abort: true, error: "技能附件不能超过 100000 字节。" })
    .refine((content) => !/(?![\t\n\r])[\p{Cc}\p{Cs}]/u.test(content), "技能附件只能包含纯文本。")
    .refine(
      (content) => new TextEncoder().encode(content).byteLength <= MAX_SKILL_FILE_BYTES,
      `单个技能附件不能超过 ${MAX_SKILL_FILE_BYTES} 字节（UTF-8 编码）。`,
    ),
});

export const UpdateAgentSkillInput = z
  .object({
    skillId: Id,
    expectedUpdatedAt: z.iso.datetime().optional(),
    content: z
      .string()
      .min(1, "请填写技能内容。")
      .max(100_000, "技能内容不能超过 100000 个字符。")
      .optional(),
    name: z.string().min(1, "请填写技能名称。").max(80, "技能名称不能超过 80 个字符。").optional(),
    description: z
      .string()
      .min(1, "请填写技能简介。")
      .max(2000, "技能简介不能超过 2000 个字符。")
      .optional(),
    body: z.string().max(100_000, "技能正文不能超过 100000 个字符。").optional(),
    /** Add or replace one reference file. Keep document edits in a separate request. */
    file: AgentSkillFileInput.optional(),
  })
  .superRefine((input, ctx) => {
    const editsDocument =
      input.content !== undefined ||
      input.name !== undefined ||
      input.description !== undefined ||
      input.body !== undefined;
    if (input.file && editsDocument) {
      ctx.addIssue({
        code: "custom",
        message: "请将附件与技能正文分开更新。",
        path: ["file"],
      });
    }
    if (!input.file && !editsDocument) {
      ctx.addIssue({
        code: "custom",
        message: "请至少填写一项要更新的内容。",
        path: ["content"],
      });
    }
  });
export type UpdateAgentSkillInput = z.infer<typeof UpdateAgentSkillInput>;
