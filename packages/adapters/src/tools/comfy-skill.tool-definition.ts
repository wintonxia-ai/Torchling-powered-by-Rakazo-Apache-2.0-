import { isDeepStrictEqual } from "node:util";
import type { ConnectorTool } from "@rakazo/adapter-kit";
import {
  COMFY_2D_OUTPUT_FORMATS,
  COMFY_3D_OUTPUT_FORMATS,
  COMFY_ASPECT_RATIOS,
  COMFY_LIGHTING_OPTIONS,
  COMFY_MAX_SEED,
  COMFY_TEXTURE_RESOLUTIONS,
  COMFY_TONE_OPTIONS,
} from "../media/comfy-schemas.js";

export const COMFY_GENERATE_2D_TOOL: ConnectorTool = {
  name: "comfy_generate_2d",
  description:
    "Submit a whitelisted local HD 2D image generation job (restricted skill SK-701). Results are delivered asynchronously to the chat as an image card once finished.",
  readOnly: false,
  inputSchema: {
    type: "object",
    properties: {
      prompt: {
        type: "string",
        minLength: 1,
        maxLength: 1000,
        description: "Plain descriptive text for the image to generate.",
      },
      negative_prompt: {
        type: "string",
        maxLength: 500,
        description: "Optional elements to avoid in the generated image.",
      },
      aspect_ratio: {
        type: "string",
        enum: [...COMFY_ASPECT_RATIOS],
        description: "Target output aspect ratio.",
      },
      lighting: {
        type: "string",
        enum: [...COMFY_LIGHTING_OPTIONS],
        description: "Optional lighting preset.",
      },
      tone: {
        type: "string",
        enum: [...COMFY_TONE_OPTIONS],
        description: "Optional color tone preset.",
      },
      steps: {
        type: "integer",
        minimum: 4,
        maximum: 12,
        description: "Optional sampling step count (4..12).",
      },
      cfg: {
        type: "number",
        minimum: 1.0,
        maximum: 4.0,
        description: "Optional guidance scale (1.0..4.0).",
      },
      seed: {
        type: "integer",
        minimum: 0,
        maximum: COMFY_MAX_SEED,
        description: "Optional deterministic seed.",
      },
      output_format: {
        type: "string",
        enum: [...COMFY_2D_OUTPUT_FORMATS],
        description: "Optional image output format (png or webp).",
      },
    },
    required: ["prompt", "aspect_ratio"],
    additionalProperties: false,
  },
};

export const COMFY_IMAGE_TO_3D_TOOL: ConnectorTool = {
  name: "comfy_image_to_3d",
  description:
    "Submit an asynchronous image-to-3D model job using an authorized image artifact ID in this space (restricted skill SK-702). Delivers a 3D file card previewable in Unified3DViewer.",
  readOnly: false,
  inputSchema: {
    type: "object",
    properties: {
      source_artifact_id: {
        type: "string",
        minLength: 1,
        maxLength: 128,
        description:
          "Existing authorized image artifact ID in the current space. Never pass file paths or URLs.",
      },
      output_format: {
        type: "string",
        enum: [...COMFY_3D_OUTPUT_FORMATS],
        description: "Target 3D model output format (glb, stl, or obj).",
      },
      target_faces: {
        type: "integer",
        minimum: 10_000,
        maximum: 100_000,
        description: "Optional target mesh triangle face count (10000..100000).",
      },
      texture_resolution: {
        type: "integer",
        enum: [...COMFY_TEXTURE_RESOLUTIONS],
        description: "Optional texture map resolution (512, 1024, or 2048).",
      },
      seed: {
        type: "integer",
        minimum: 0,
        maximum: COMFY_MAX_SEED,
        description: "Optional deterministic seed.",
      },
    },
    required: ["source_artifact_id", "output_format"],
    additionalProperties: false,
  },
};

export const comfySkillTools: readonly ConnectorTool[] = [
  COMFY_GENERATE_2D_TOOL,
  COMFY_IMAGE_TO_3D_TOOL,
];

export const COMFY_SKILL_TOOL_NAMES: ReadonlySet<string> = new Set(
  comfySkillTools.map((tool) => tool.name),
);

export function isComfySkillTool(tool: {
  name: string;
  inputSchema: Record<string, unknown>;
  route?: unknown;
}): boolean {
  return (
    !tool.route &&
    comfySkillTools.some(
      (def) => def.name === tool.name && isDeepStrictEqual(tool.inputSchema, def.inputSchema),
    )
  );
}
