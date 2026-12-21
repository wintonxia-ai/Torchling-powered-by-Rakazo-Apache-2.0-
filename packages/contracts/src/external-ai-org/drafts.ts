import { z } from "zod";
import { digestSchema, etag, externalId } from "./protocol.js";

const item = z.strictObject({ id: externalId, type: externalId });
const point = item.extend({
  x: z.number(),
  y: z.number(),
  z: z.number().optional(),
  rotation: z.number().optional(),
});
const diagram = z.strictObject({
  nodes: z
    .array(
      item.extend({
        kv: z.number().positive().optional(),
        kw: z.number().optional(),
        label: z.string().max(120).optional(),
      }),
    )
    .min(1)
    .max(2048),
  edges: z
    .array(z.strictObject({ from: externalId, to: externalId, breaker: externalId.optional() }))
    .max(4096),
});
const layout = z.strictObject({
  objects: z.array(point).min(1).max(4096),
  unit: z.enum(["mm", "cm", "m"]).optional(),
});
const dashboard = z.strictObject({
  widgets: z
    .array(item.extend({ metric: externalId, title: z.string().max(120).optional() }))
    .min(1)
    .max(128),
});
const control = z.strictObject({
  script: z.string().min(1).max(64000),
  language: externalId.optional(),
  stationId: externalId,
});
const simulation = z.strictObject({
  steps: z.literal(35040),
  metrics: z.record(externalId, z.number()).refine((x) => Object.keys(x).length > 0),
  warnings: z.array(z.string().max(500)).max(100).optional(),
});
const draft = <I extends string, P extends z.ZodType>(id: I, payload: P) =>
  z.strictObject({
    draftId: z.uuid(),
    schemaId: z.literal(id),
    schemaVersion: z.literal("1.0.0"),
    targetResourceId: externalId,
    baseVersion: etag,
    applyMode: z.literal("memory_preview_only").optional(),
    payload,
    summary: z.string().trim().min(1).max(2000),
    payloadSha256: digestSchema,
  });
export const draftRegistry = {
  "nx.single_line_diagram.v1": draft("nx.single_line_diagram.v1", diagram),
  "nx.layout_2d3d.v1": draft("nx.layout_2d3d.v1", layout),
  "nx.dashboard.v1": draft("nx.dashboard.v1", dashboard),
  "nx.microgrid_control.v1": draft("nx.microgrid_control.v1", control),
  "nx.simulation_report.v1": draft("nx.simulation_report.v1", simulation),
};
export const structuredDraft = z.discriminatedUnion("schemaId", [
  draftRegistry["nx.single_line_diagram.v1"],
  draftRegistry["nx.layout_2d3d.v1"],
  draftRegistry["nx.dashboard.v1"],
  draftRegistry["nx.microgrid_control.v1"],
  draftRegistry["nx.simulation_report.v1"],
]);
export type StructuredDraft = z.infer<typeof structuredDraft>;
export const draftJsonSchemas = Object.fromEntries(
  Object.entries(draftRegistry).map(([id, schema]) => [id, z.toJSONSchema(schema)]),
);
export const draftScopes: Record<keyof typeof draftRegistry, string> = {
  "nx.single_line_diagram.v1": "draft:single_line",
  "nx.layout_2d3d.v1": "draft:layout_2d3d",
  "nx.dashboard.v1": "draft:dashboard",
  "nx.microgrid_control.v1": "microgrid:propose",
  "nx.simulation_report.v1": "draft:simulation_report",
};
