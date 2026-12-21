import { z } from "zod";
import { UntrustedFragmentSchema } from "./client.js";
import { DescriptionSchema, IdSchema, TextSchema, unique } from "./common.js";
import { ConstraintsSchema } from "./intent.js";
import { PositionSixFieldsSchema } from "./position.js";

export const PromptLayerOrder = Object.freeze([
  "platform",
  "identity",
  "position",
  "task",
  "skills",
  "memory",
  "history",
  "latest",
] as const);
export type PromptLayerOrder = typeof PromptLayerOrder;

export type { ClientCommand } from "./client.js";
export { ClientCommandSchema, UntrustedFragmentSchema } from "./client.js";
export const ApprovedSkillSchema = z
  .object({
    source: z.literal("skill"),
    trust: z.literal("approvedSkill"),
    body: DescriptionSchema,
  })
  .strict()
  .readonly();
export type ApprovedSkill = z.infer<typeof ApprovedSkillSchema>;
export const DataFragmentSchema = z.union([UntrustedFragmentSchema, ApprovedSkillSchema]);
export type DataFragment = z.infer<typeof DataFragmentSchema>;
const fragments = z.array(UntrustedFragmentSchema).min(1).readonly();
export const HistoryItemSchema = z
  .discriminatedUnion("role", [
    z
      .object({ role: z.literal("user"), fragments, currentTurn: z.literal(true).optional() })
      .strict(),
    z.object({ role: z.literal("assistant"), fragments, toolCallId: IdSchema.optional() }).strict(),
    z.object({ role: z.literal("tool"), fragments, toolCallId: IdSchema }).strict(),
  ])
  .readonly();
export type HistoryItem = z.infer<typeof HistoryItemSchema>;
const task = z
  .object({
    goal: TextSchema,
    constraints: ConstraintsSchema,
    procedure: TextSchema,
    evidence: z.array(UntrustedFragmentSchema).readonly(),
  })
  .strict()
  .readonly();
export const ToolDefinitionSchema = z
  .object({
    name: IdSchema,
    description: TextSchema,
    inputSchema: z.record(z.string(), z.json()).readonly(),
  })
  .strict()
  .readonly();
export type ToolDefinition = z.infer<typeof ToolDefinitionSchema>;

// Initial turn: current input in latest. After tools: move it into history once,
// explicitly mark that user item, close every call and leave latest empty.
export const StepLayersSchema = z
  .tuple([
    DescriptionSchema,
    DescriptionSchema,
    PositionSixFieldsSchema.nullable(),
    task,
    z.array(ApprovedSkillSchema).readonly(),
    z.array(UntrustedFragmentSchema).readonly(),
    z.array(HistoryItemSchema).readonly(),
    z.array(UntrustedFragmentSchema).readonly(),
  ])
  .readonly();
export type StepLayers = z.infer<typeof StepLayersSchema>;
export const StepRequestSchema = z
  .object({ layers: StepLayersSchema, tools: z.array(ToolDefinitionSchema).readonly() })
  .strict()
  .superRefine(({ layers, tools }, ctx) => {
    const history = layers[6],
      latest = layers[7];
    const reject = (message: string) => ctx.addIssue({ code: "custom", message });
    if (!unique(tools.map((t) => t.name))) reject("Duplicate tool definition");
    const pending = new Set<string>(),
      seen = new Set<string>();
    let current = false,
      afterTool = false;
    const currentBodies = new Set<string>();
    for (const item of history) {
      if (item.role === "user") {
        if (pending.size || current) reject("User input out of order");
        if (!item.currentTurn) continue;
        current = true;
        for (const f of item.fragments) {
          if (currentBodies.has(f.body)) reject("Duplicate current user input");
          currentBodies.add(f.body);
        }
      } else if (item.role === "assistant" && item.toolCallId) {
        if (seen.has(item.toolCallId)) reject("Duplicate tool call");
        seen.add(item.toolCallId);
        pending.add(item.toolCallId);
      } else if (item.role === "tool") {
        if (!pending.delete(item.toolCallId)) reject("Unpaired tool result");
        if (current) afterTool = true;
      } else if (pending.size) reject("Missing tool result");
    }
    if (pending.size) reject("Unresolved tool call");
    if (
      current
        ? !afterTool || latest.length !== 0
        : latest.length === 0 || history.at(-1)?.role === "tool"
    )
      reject("Current input must precede tools and appear once");
    if (!unique(latest.map((f) => f.body))) reject("Repeated latest input");
  })
  .readonly();
export type StepRequest = z.infer<typeof StepRequestSchema>;

// Only the registry supplies tool definitions. Select by name and reparse a fresh DTO.
export function buildRegisteredStep(
  layers: StepLayers,
  names: readonly string[],
  registry: ReadonlyMap<string, ToolDefinition>,
): StepRequest {
  const tools = names.map((name) => {
    const entry = registry.get(name);
    if (!entry || entry.name !== name) throw new Error("Unregistered tool");
    return entry;
  });
  return StepRequestSchema.parse({ layers, tools });
}
