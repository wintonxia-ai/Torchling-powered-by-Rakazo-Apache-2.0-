import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ASSET_LICENSE_WHITELIST,
  CABINET_3D_BASELINE,
  DIAGRAM_SETS,
  DIRECTION_A_AUD,
  DIRECTION_B_AUD,
  DUAL_MODE_ERROR_CODES,
  DUAL_MODE_MCP_TOOL_REGISTRY,
  FILE_POINTER_BYTE_LIMITS,
  FILE_POINTER_MAX_TTL_MS,
  isSafeThumbnailUrl,
  isStrictHttpsUrl,
  M1_EQUIPMENT_BASELINE,
  POISON_PILL_CODES,
  SELECTION_ANCHOR_MAX_BYTES,
  SLD_SYMBOL_BASELINE,
  SWITCHGEAR_TYPES,
  scanNaturalChineseDictionaries,
  VersionAdvancedErrorSchema,
  validateAssetLicense,
  validateCabinetDesign,
  validateCanvasHandoff,
  validateDirectionBJwtClaims,
  validateEquipmentIntake,
  validateFilePointer,
  validateInboundEvent,
  validateMcpToolInput,
  validateNoPrecheckedDisclaimer,
  validateSelectionAnchorBytes,
  validateSiteCadLayout,
  validateSldTopology,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_DIR = path.resolve(__dirname, "../../schemas/dual-mode");

const FROZEN_SCHEMA_SHA256: Record<string, string> = {
  "cabinet-design.schema.json": "70c713ec1f79242c0d2d407ef34e54981e2aeaa61cc00ffaaaeef1e1ba01738c",
  "common.schema.json": "af58787cb0ee65582c0eff637d1994990776f14549ab95174843963db7ffb302",
  "equipment-intake.schema.json":
    "30bf17bd2c3933383c517238003540b5e56a473967dfda14b45086ab8375939e",
  "mcp-events-and-handoff-v1.schema.json":
    "2fda7ec472b38e91066e856d79e6fc130fdb43b37972cbb0c795bd9c5d05cd21",
  "mcp-tools-v1.schema.json": "9d8692022828dc22ac9035c7de552f89603498fe492db8b8337b2f97425abf42",
  "site-cad-layout.schema.json": "51f10faf02fe1e33dcec62e1e38406ab1fd0ebba7959146bd5c3e0857c58fe60",
  "sld-topology.schema.json": "7c4208019ad489bcc2515f39c932027b811011db98d4296267df3f0c94e70d0b",
};

interface JsonSchemaObject {
  $schema?: string;
  $id?: string;
  $defs?: Record<string, JsonSchemaObject>;
  $ref?: string;
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, JsonSchemaObject>;
  additionalProperties?: boolean | JsonSchemaObject;
  propertyNames?: JsonSchemaObject;
  items?: JsonSchemaObject;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: string;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  allOf?: JsonSchemaObject[];
  anyOf?: JsonSchemaObject[];
  oneOf?: JsonSchemaObject[];
  not?: JsonSchemaObject;
  if?: JsonSchemaObject;
  then?: JsonSchemaObject;
}

const LOADED_SCHEMAS: Record<string, JsonSchemaObject> = Object.fromEntries(
  Object.keys(FROZEN_SCHEMA_SHA256).map((fileName) => {
    const raw = readFileSync(path.join(SCHEMA_DIR, fileName), "utf8");
    return [fileName, JSON.parse(raw) as JsonSchemaObject];
  }),
);

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, idx) => deepEqual(v, b[idx]));
  }
  if (typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    const aRec = a as Record<string, unknown>;
    const bRec = b as Record<string, unknown>;
    const aKeys = Object.keys(aRec);
    const bKeys = Object.keys(bRec);
    return (
      aKeys.length === bKeys.length &&
      aKeys.every((k) => Object.hasOwn(bRec, k) && deepEqual(aRec[k], bRec[k]))
    );
  }
  return false;
}

function resolvePointer(root: JsonSchemaObject, pointer: string): JsonSchemaObject {
  if (!pointer || pointer === "#") return root;
  const trimmed = pointer.startsWith("#/") ? pointer.slice(2) : pointer.replace(/^#/, "");
  const parts = trimmed.split("/").map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = root;
  for (const part of parts) {
    if (!current || typeof current !== "object" || !(part in current)) {
      throw new Error(`Unresolvable JSON pointer ${pointer}`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current as JsonSchemaObject;
}

function resolveRef(currentFile: string, ref: string): { file: string; schema: JsonSchemaObject } {
  const [filePart, fragment = ""] = ref.split("#");
  const targetFile = filePart && filePart.length > 0 ? filePart : currentFile;
  const root = LOADED_SCHEMAS[targetFile];
  if (!root) throw new Error(`Unknown schema ref file: ${targetFile}`);
  return { file: targetFile, schema: resolvePointer(root, `#${fragment}`) };
}

function matchesJsonType(value: unknown, typeName: string): boolean {
  switch (typeName) {
    case "null":
      return value === null;
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "array":
      return Array.isArray(value);
    case "object":
      return value !== null && typeof value === "object" && !Array.isArray(value);
    default:
      return false;
  }
}

const ISO_DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Dependency-free Draft 2020-12 JSON Schema evaluator covering every keyword used by the
 * 7 frozen Dual-Mode contract schemas (no ajv package required in @rakazo/contracts).
 */
function evaluateJsonSchema(
  schema: JsonSchemaObject,
  value: unknown,
  currentFile: string,
): boolean {
  if (schema.$ref) {
    const resolved = resolveRef(currentFile, schema.$ref);
    if (!evaluateJsonSchema(resolved.schema, value, resolved.file)) return false;
  }
  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesJsonType(value, t))) return false;
  }
  if (schema.const !== undefined && !deepEqual(value, schema.const)) {
    return false;
  }
  if (schema.enum !== undefined && !schema.enum.some((item) => deepEqual(value, item))) {
    return false;
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) return false;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return false;
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) return false;
    if (schema.format === "date-time") {
      if (!ISO_DATE_TIME_RE.test(value) || !Number.isFinite(Date.parse(value))) return false;
    }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return false;
    if (schema.maximum !== undefined && value > schema.maximum) return false;
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) return false;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return false;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return false;
    if (schema.uniqueItems) {
      for (let i = 0; i < value.length; i += 1) {
        for (let j = i + 1; j < value.length; j += 1) {
          if (deepEqual(value[i], value[j])) return false;
        }
      }
    }
    if (schema.items) {
      for (const item of value) {
        if (!evaluateJsonSchema(schema.items, item, currentFile)) return false;
      }
    }
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (schema.required) {
      for (const reqKey of schema.required) {
        if (!Object.hasOwn(record, reqKey)) return false;
      }
    }
    if (schema.propertyNames) {
      for (const key of Object.keys(record)) {
        if (!evaluateJsonSchema(schema.propertyNames, key, currentFile)) return false;
      }
    }
    const knownProps = schema.properties ?? {};
    for (const [key, propSchema] of Object.entries(knownProps)) {
      if (Object.hasOwn(record, key)) {
        if (!evaluateJsonSchema(propSchema, record[key], currentFile)) return false;
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!Object.hasOwn(knownProps, key)) return false;
      }
    } else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
      for (const key of Object.keys(record)) {
        if (!Object.hasOwn(knownProps, key)) {
          if (!evaluateJsonSchema(schema.additionalProperties, record[key], currentFile)) {
            return false;
          }
        }
      }
    }
  }
  if (schema.allOf) {
    for (const sub of schema.allOf) {
      if (!evaluateJsonSchema(sub, value, currentFile)) return false;
    }
  }
  if (schema.anyOf) {
    if (!schema.anyOf.some((sub) => evaluateJsonSchema(sub, value, currentFile))) return false;
  }
  if (schema.oneOf) {
    let matches = 0;
    for (const sub of schema.oneOf) {
      if (evaluateJsonSchema(sub, value, currentFile)) matches += 1;
    }
    if (matches !== 1) return false;
  }
  if (schema.not) {
    if (evaluateJsonSchema(schema.not, value, currentFile)) return false;
  }
  if (schema.if && schema.then) {
    if (evaluateJsonSchema(schema.if, value, currentFile)) {
      if (!evaluateJsonSchema(schema.then, value, currentFile)) return false;
    }
  }
  return true;
}

function validateAgainstSchemaFile(fileName: string, value: unknown, defName?: string): boolean {
  const root = LOADED_SCHEMAS[fileName];
  if (!root) throw new Error(`Missing schema ${fileName}`);
  const target = defName ? resolvePointer(root, `#/$defs/${defName}`) : root;
  return evaluateJsonSchema(target, value, fileName);
}

function collectRefs(node: unknown, out: string[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, out);
    return;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === "$ref" && typeof v === "string") out.push(v);
      else collectRefs(v, out);
    }
  }
}

const VALID_UUID_V4 = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
const VALID_UUID_V4_2 = "bbbbbbbb-bbbb-4bbb-9bbb-000000000002";
const VALID_SHA256 = "a".repeat(64);
const BASE_NOW_MS = Date.parse("2026-12-26T00:05:00.000Z");

function makeValidFilePointer(overrides: Record<string, unknown> = {}) {
  return {
    download_url: "https://files.nexusone.com.cn/dl/doc-1.pdf",
    sha256: VALID_SHA256,
    mime: "application/pdf",
    bytes: 1024,
    issued_at: "2026-12-26T00:00:00.000Z",
    expires_at: "2026-12-26T00:15:00.000Z",
    allow_redirects: false,
    ref_kind: "pdf_ref",
    ...overrides,
  };
}

function makeValidDirectionBJwt(
  headerOverrides: Record<string, unknown> = {},
  claimsOverrides: Record<string, unknown> = {},
) {
  return {
    header: {
      alg: "EdDSA",
      typ: "JWT",
      kid: "ring-2026-k1",
      ...headerOverrides,
    },
    claims: {
      iat: 1_766_707_200,
      exp: 1_766_707_260,
      iss: "torchling-org-control-plane",
      sub: "user_001",
      aud: DIRECTION_B_AUD,
      bot_id: "bot_nx_01",
      org_id: "org_001",
      space_id: "space_001",
      scope: "dual-mode:read dual-mode:write",
      acl_epoch: 1,
      jti: VALID_UUID_V4,
      ...claimsOverrides,
    },
  };
}

function makeValidGateStatus() {
  return {
    gate_model: {
      gate_kind: "gate_model" as const,
      display_gate_label: "图模完整" as const,
      passed: true,
      display_status_zh: "模型完整",
    },
    gate_rules: {
      gate_kind: "gate_rules" as const,
      display_gate_label: "规则校核" as const,
      passed: true,
      display_status_zh: "规则已通过",
    },
    gate_human: {
      gate_kind: "gate_human" as const,
      display_gate_label: "人工复核" as const,
      passed: false,
      display_status_zh: "待人工复核",
    },
  };
}

function makeValidIdentityAnchors() {
  return {
    product_id: "prod-001",
    object_id: "obj-001",
    position_id: "pos-001",
    asset_id: "asset-001",
    mapping_id: "map-001",
    engineering_element_id: "elem-001",
  };
}

function makeValidEquipmentIntake(overrides: Record<string, unknown> = {}) {
  return {
    ...makeValidIdentityAnchors(),
    maturity_level: "mat_l2",
    display_maturity_label: "选型定尺件",
    brand: "Schneider",
    model_code: "NSX100F",
    category_code: "mccb",
    variants: [
      {
        variant_id: "var-1",
        maturity_level: "mat_l2",
        display_maturity_label: "选型定尺件",
        requiresLength: false,
        asset_license: "NEXUSONE_OWNED",
        use_flag: "reference_only",
        manufacturingApproved: false,
      },
    ],
    param_layers: {
      oem_nominal: {
        values: { rated_current_a: 100, poles: 3 },
        page_no: 4,
        crop_bbox: { x: 10, y: 20, w: 300, h: 120 },
        evidence_file_id: "file-oem-1",
      },
      engineering_adopted: {
        values: { rated_current_a: 100 },
        notes: "采用原厂额定值",
      },
      measured_ops: {
        values: { temp_c: 34.5 },
      },
    },
    geometry_mm: {
      width_mm: 105,
      height_mm: 161,
      depth_mm: 86,
      requiresLength: false,
      use_flag: "reference_only",
      manufacturingApproved: false,
    },
    pins: [{ pin_id: "L1", label: "进线A", x: 0.25, y: 0.1, verified: true }],
    protocol_points: [{ point_id: "pt-1", name: "合闸状态", access: "read", address: "40001" }],
    asset_license: "OEM_FACT_ONLY_NO_REDIST",
    sensitive_fields_stripped: ["unit_price_cny"],
    ...overrides,
  };
}

function makeValidSiteCadLayout(overrides: Record<string, unknown> = {}) {
  return {
    ...makeValidIdentityAnchors(),
    task_id: "task-site-1",
    revision: 1,
    version_etag: "etag-v1",
    doc_level: "doc_checked",
    display_doc_label: "校核定稿",
    coord_calibration: {
      origin_x_mm: 0,
      origin_y_mm: 0,
      scale_mm_per_px: 12.5,
      crs: "LOCAL_MM",
      calibrated: true,
      north_deg: 0,
    },
    layout_layers: {
      rule_generated_layer: [{ object_id: "obj-1", x_mm: 1000, y_mm: 2000 }],
      manual_override_layer: [{ object_id: "obj-2", x_mm: 1500, y_mm: 2200, locked: true }],
      locked_ids: ["obj-2"],
    },
    local_3d_zones: [
      {
        zone_id: "z-1",
        plane_complete: true,
        enabled_3d: true,
        display_gate_zh: "平面已闭合",
      },
    ],
    single_source_checks: {
      setback_ok: true,
      collision_ok: true,
      capacity_ok: true,
      issues: [],
    },
    upstream_refs: [{ resource_type: "equipment", resource_id: "eq-1", revision: 1 }],
    gate_status: makeValidGateStatus(),
    ...overrides,
  };
}

function makeValidSldTopology(overrides: Record<string, unknown> = {}) {
  return {
    ...makeValidIdentityAnchors(),
    diagram_set: "electrical_primary",
    buses: [{ bus_id: "bus-1", name: "400V母线", voltage_kv: 0.4 }],
    feeders: [{ feeder_id: "f-1", from_node_id: "n-1", to_node_id: "n-2", rated_a: 250 }],
    nodes: [
      {
        node_id: "n-1",
        product_id: "prod-001",
        engineering_element_id: "elem-001",
        builtin_primitive_index: 58,
        standard_symbol_index: 34,
        x: 100,
        y: 200,
      },
    ],
    ct_metering_links: [
      { link_id: "ct-1", ct_node_id: "n-1", meter_node_id: "n-2", ratio: "200/5" },
    ],
    drc_issues: [{ code: "DRC-01", severity: "info", display_reason_zh: "拓扑连通正常" }],
    dirty_from_upstream: {
      dirty: false,
      reason_zh: "",
      snapshot_version: "snap-1",
    },
    ...overrides,
  };
}

function makeValidCabinetDesign(overrides: Record<string, unknown> = {}) {
  return {
    ...makeValidIdentityAnchors(),
    source_sld_ref: "sld-001@v1",
    switchgear_type: "GGD",
    cabinets: [
      {
        cabinet_id: "cab-1",
        front_door_node: {
          node_id: "door-1",
          transparent_capable: true,
          door_depth_mm: 35,
        },
        mounting_plate_zones: [{ zone_id: "plate-a", width_mm: 700, height_mm: 1800 }],
        door_depth_ruler_mm: 120,
        width_mm: 800,
        height_mm: 2200,
        depth_mm: 600,
      },
    ],
    devices: [
      {
        device_id: "dev-1",
        product_id: "prod-001",
        variant_id: "ts35-din-rail",
        maturity_level: "mat_l2",
        display_maturity_label: "选型定尺件",
        locked: false,
        requiresLength: true,
        length_mm: 650,
        asset_license: "MIT",
        use_flag: "reference_only",
        manufacturingApproved: false,
      },
    ],
    wires: [
      {
        wire_net_id: "net-1",
        from_pin: "QF1:2",
        to_pin: "KM1:1",
        cross_section_mm2: 6,
        color: "yellow",
        length_mm: 420,
      },
    ],
    physical_checks: {
      collision_2d_ok: true,
      collision_3d_ok: true,
      arc_flash_clearance_ok: true,
      busbar_electrical_clearance_ok: true,
      duct_fill_ratio: 0.7,
      duct_fill_alarm_threshold: 0.7,
      duct_fill_alarm: false,
      door_depth_interference_ok: true,
      busbar_ampacity_ok: true,
      thermal_loss_w: 145.2,
    },
    bom_and_procurement: {
      primary_devices: [{ sku: "NSX100F", name_zh: "塑壳断路器", qty: 2, unit: "台" }],
      auxiliary_materials: [{ sku: "TS35-2M", name_zh: "导轨", qty: 1, unit: "根" }],
      rail_and_duct_cut_nesting: {
        stock_length_mm: 2000,
        kerf_mm: 3,
        pieces: [{ sku: "TS35-2M", cut_length_mm: 650 }],
      },
      inventory_offset_gap: [{ sku: "NSX100F", required_qty: 2, on_hand_qty: 1, gap_qty: 1 }],
    },
    dirty_from_upstream: {
      dirty: false,
      reason_zh: "",
      snapshot_version: "snap-cab-1",
    },
    ...overrides,
  };
}

function makeValidCanvasHandoff(overrides: Record<string, unknown> = {}) {
  return {
    resourceId: "res-001",
    resourceType: "equipment_intake",
    title: "NSX100F 选型草稿",
    summary: "已识别 18 项原厂参数，待人工核验端子",
    rev: 1,
    anchorLabel: "第 4 页参数表",
    thumbnailUrl: "https://cdn.nexusone.com.cn/thumbs/res-001.png",
    statusBadge: "参考草稿",
    actionLabel: "打开画布",
    ...overrides,
  };
}

describe("Dual-Mode frozen JSON Schema mirror integrity & Draft 2020-12 structure", () => {
  it("preserves exact byte-for-byte SHA-256 digests for all 7 frozen Draft 2020-12 schemas", () => {
    const expectedFiles = Object.keys(FROZEN_SCHEMA_SHA256);
    expect(expectedFiles).toHaveLength(7);

    for (const [fileName, expectedHash] of Object.entries(FROZEN_SCHEMA_SHA256)) {
      const bytes = readFileSync(path.join(SCHEMA_DIR, fileName));
      const actualHash = createHash("sha256").update(bytes).digest("hex");
      expect(actualHash, `SHA-256 mismatch for ${fileName}`).toBe(expectedHash);

      const parsed = LOADED_SCHEMAS[fileName];
      expect(parsed?.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
      expect(parsed?.$id).toBe(`https://www.nexusone.com.cn/contracts/dual-mode/${fileName}`);

      const refs: string[] = [];
      collectRefs(parsed, refs);
      for (const ref of refs) {
        expect(
          () => resolveRef(fileName, ref),
          `Unresolvable $ref ${ref} in ${fileName}`,
        ).not.toThrow();
      }
    }
  });

  it("matches frozen baselines, dictionaries, and 11-tool registry truth table", () => {
    expect(scanNaturalChineseDictionaries()).toEqual({ ok: true, value: true });
    expect(M1_EQUIPMENT_BASELINE).toEqual({
      publicEquipmentCount: 3487,
      subcategoryCount: 54,
      sanitizedGlbCount: 375,
    });
    expect(SLD_SYMBOL_BASELINE).toEqual({
      builtinPrimitiveCount: 58,
      standardSymbolCount: 34,
    });
    expect(CABINET_3D_BASELINE).toEqual({
      reusableSanitizedVariantCount: 76,
      r3MinimumVariantCount: 22,
    });
    expect(DUAL_MODE_ERROR_CODES).toHaveLength(7);
    expect(POISON_PILL_CODES).toHaveLength(4);
    expect(SWITCHGEAR_TYPES).toHaveLength(10);
    expect(DIAGRAM_SETS).toHaveLength(7);
    expect(ASSET_LICENSE_WHITELIST).toEqual([
      "NEXUSONE_OWNED",
      "OEM_FACT_ONLY_NO_REDIST",
      "MIT",
      "CC0",
    ]);

    const tools = Object.values(DUAL_MODE_MCP_TOOL_REGISTRY);
    expect(tools).toHaveLength(11);
    expect(
      tools
        .filter((t) => t.readOnlyHint)
        .map((t) => t.name)
        .sort(),
    ).toEqual(["nx_catalog_search", "nx_engineering_check_and_bom", "nx_job_status"]);
    expect(tools.filter((t) => !t.readOnlyHint)).toHaveLength(8);

    const mcpToolsSchema = LOADED_SCHEMAS["mcp-tools-v1.schema.json"];
    expect(mcpToolsSchema?.required).toHaveLength(11);
    for (const tool of tools) {
      expect(mcpToolsSchema?.required).toContain(tool.name);
      const def = mcpToolsSchema?.$defs?.[`tool_${tool.name}`];
      expect(def?.properties?.readOnlyHint?.const).toBe(tool.readOnlyHint);
    }
  });
});

describe("Direction B Ed25519 JWT assertion contract (dual-layer)", () => {
  it("accepts valid 11-claim Direction B JWT in nested and flat forms and matches JSON Schema", () => {
    const valid = makeValidDirectionBJwt();
    expect(
      validateAgainstSchemaFile("mcp-events-and-handoff-v1.schema.json", valid, "direction_b_jwt"),
    ).toBe(true);
    const zodRes = validateDirectionBJwtClaims(valid);
    expect(zodRes.ok).toBe(true);

    const flat = { ...valid.header, ...valid.claims };
    expect(validateDirectionBJwtClaims(flat).ok).toBe(true);

    const minTtl = makeValidDirectionBJwt({}, { iat: 1000, exp: 1001 });
    expect(validateDirectionBJwtClaims(minTtl).ok).toBe(true);
    expect(
      validateAgainstSchemaFile("mcp-events-and-handoff-v1.schema.json", minTtl, "direction_b_jwt"),
    ).toBe(true);
  });

  it("rejects Direction A aud, wrong callback aud, bad header, missing/extra claims, non-UUIDv4 jti", () => {
    const badAudCases = [
      makeValidDirectionBJwt({}, { aud: DIRECTION_A_AUD }),
      makeValidDirectionBJwt({}, { aud: "nexusone:tools" }),
      makeValidDirectionBJwt({ alg: "RS256" }),
      makeValidDirectionBJwt({ typ: "at+jwt" }),
      makeValidDirectionBJwt({ kid: "" }),
      makeValidDirectionBJwt({}, { jti: "not-a-uuid-v4" }),
      makeValidDirectionBJwt({}, { jti: "aaaaaaaa-aaaa-1aaa-8aaa-000000000001" }),
      makeValidDirectionBJwt({}, { extra_claim: "forbidden" }),
    ];

    for (const bad of badAudCases) {
      expect(
        validateAgainstSchemaFile("mcp-events-and-handoff-v1.schema.json", bad, "direction_b_jwt"),
      ).toBe(false);
      const res = validateDirectionBJwtClaims(bad);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("JWT_INVALID");
    }

    // Missing each of the 11 required claims must fail in both layers
    const claimKeys = [
      "iat",
      "exp",
      "iss",
      "sub",
      "aud",
      "bot_id",
      "org_id",
      "space_id",
      "scope",
      "acl_epoch",
      "jti",
    ] as const;
    for (const key of claimKeys) {
      const sample = makeValidDirectionBJwt();
      const claims = { ...sample.claims } as Record<string, unknown>;
      delete claims[key];
      const mutated = { header: sample.header, claims };
      expect(
        validateAgainstSchemaFile(
          "mcp-events-and-handoff-v1.schema.json",
          mutated,
          "direction_b_jwt",
        ),
      ).toBe(false);
      const res = validateDirectionBJwtClaims(mutated);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("JWT_INVALID");
    }
  });

  it("enforces strict 0 < exp - iat <= 60 lifetime boundary (0, -1, 60, 61)", () => {
    expect(
      validateDirectionBJwtClaims(makeValidDirectionBJwt({}, { iat: 2000, exp: 2060 })).ok,
    ).toBe(true);
    for (const badDelta of [-1, 0, 61, 120]) {
      const res = validateDirectionBJwtClaims(
        makeValidDirectionBJwt({}, { iat: 2000, exp: 2000 + badDelta }),
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("JWT_INVALID");
    }
  });
});

describe("file_pointer 8-field contract, size caps, TTL & HTTPS enforcement (dual-layer)", () => {
  it("accepts exact upper size limits (10MB / 20MB / 50MB) and exact 15min TTL in both layers", () => {
    const cases = [
      makeValidFilePointer({
        ref_kind: "image_ref",
        mime: "image/png",
        bytes: FILE_POINTER_BYTE_LIMITS.image_ref,
      }),
      makeValidFilePointer({
        ref_kind: "xlsx_ref",
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        bytes: FILE_POINTER_BYTE_LIMITS.xlsx_ref,
      }),
      makeValidFilePointer({
        ref_kind: "pdf_ref",
        mime: "application/pdf",
        bytes: FILE_POINTER_BYTE_LIMITS.pdf_ref,
      }),
    ];

    for (const pointer of cases) {
      expect(validateAgainstSchemaFile("common.schema.json", pointer, "file_pointer")).toBe(true);
      expect(validateFilePointer(pointer, BASE_NOW_MS).ok).toBe(true);
    }
  });

  it("rejects +1B overflow for image_ref/xlsx_ref/pdf_ref, http://, allow_redirects=true, bad sha256, extra keys in both layers", () => {
    const dualLayerRejects = [
      makeValidFilePointer({
        ref_kind: "image_ref",
        bytes: FILE_POINTER_BYTE_LIMITS.image_ref + 1,
      }),
      makeValidFilePointer({ ref_kind: "xlsx_ref", bytes: FILE_POINTER_BYTE_LIMITS.xlsx_ref + 1 }),
      makeValidFilePointer({ ref_kind: "pdf_ref", bytes: FILE_POINTER_BYTE_LIMITS.pdf_ref + 1 }),
      makeValidFilePointer({ download_url: "http://files.nexusone.com.cn/dl/doc-1.pdf" }),
      makeValidFilePointer({ download_url: "file:///etc/passwd" }),
      makeValidFilePointer({ download_url: "javascript:alert(1)" }),
      makeValidFilePointer({ download_url: "https://files.nexusone.com.cn/with space.pdf" }),
      makeValidFilePointer({ allow_redirects: true }),
      makeValidFilePointer({ sha256: "A".repeat(64) }),
      makeValidFilePointer({ sha256: "a".repeat(63) }),
      makeValidFilePointer({ bytes: 0 }),
      makeValidFilePointer({ extra_field: 1 }),
    ];

    for (const bad of dualLayerRejects) {
      expect(validateAgainstSchemaFile("common.schema.json", bad, "file_pointer")).toBe(false);
      const res = validateFilePointer(bad, BASE_NOW_MS);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("FILE_POINTER_INVALID");
    }
  });

  it("rejects 15min+1s TTL, zero/negative TTL, and already-expired file_pointer", () => {
    expect(FILE_POINTER_MAX_TTL_MS).toBe(900_000);
    const ttlCases = [
      makeValidFilePointer({
        issued_at: "2026-12-26T00:00:00.000Z",
        expires_at: "2026-12-26T00:15:01.000Z",
      }),
      makeValidFilePointer({
        issued_at: "2026-12-26T00:00:00.000Z",
        expires_at: "2026-12-26T00:00:00.000Z",
      }),
      makeValidFilePointer({
        issued_at: "2026-12-26T00:05:00.000Z",
        expires_at: "2026-12-26T00:04:59.000Z",
      }),
    ];
    for (const bad of ttlCases) {
      const res = validateFilePointer(bad, BASE_NOW_MS);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("FILE_POINTER_INVALID");
    }

    const expiredAtNow = makeValidFilePointer({
      issued_at: "2026-12-26T00:00:00.000Z",
      expires_at: "2026-12-26T00:05:00.000Z",
    });
    const expiredRes = validateFilePointer(expiredAtNow, BASE_NOW_MS);
    expect(expiredRes.ok).toBe(false);
    if (!expiredRes.ok) expect(expiredRes.code).toBe("FILE_POINTER_INVALID");
  });

  it("validates strict HTTPS helper edge cases", () => {
    expect(isStrictHttpsUrl("https://nexusone.com.cn/a")).toBe(true);
    expect(isStrictHttpsUrl("http://nexusone.com.cn/a")).toBe(false);
    expect(isStrictHttpsUrl("https://")).toBe(false);
    expect(isStrictHttpsUrl("https://nexusone.com.cn/a b")).toBe(false);
  });
});

describe("Inbound events (4 dotted events, 12 mismatches, recursive bare session ID ban)", () => {
  const validPayloads = {
    "canvas.saved": {
      binding_id: VALID_UUID_V4,
      resource_id: "res-001",
      base_version: "v1",
      new_version: "v2",
      rev: 2,
      human_patch_summary: "人工校准 2 处端子坐标",
      gate_status: makeValidGateStatus(),
      thumbnail_ref: "thumb://res-001/v2.png",
    },
    "job.progress": {
      binding_id: VALID_UUID_V4,
      job_id: "job-001",
      progress_pct: 45,
      status: "running" as const,
    },
    "job.completed": {
      binding_id: VALID_UUID_V4,
      job_id: "job-001",
      result_ref: "result://job-001",
    },
    "job.failed": {
      binding_id: VALID_UUID_V4,
      job_id: "job-001",
      error: {
        code: "PARSE_FAILED",
        detail: { stage: "ocr", retries: [1, 2] },
      },
    },
  };

  it("accepts all 4 valid dotted inbound events in both JSON Schema and Zod", () => {
    for (const [eventName, payload] of Object.entries(validPayloads)) {
      const eventObj = { event: eventName, payload };
      expect(
        validateAgainstSchemaFile(
          "mcp-events-and-handoff-v1.schema.json",
          eventObj,
          "inbound_event",
        ),
        `JSON Schema should accept ${eventName}`,
      ).toBe(true);
      expect(validateInboundEvent(eventObj).ok, `Zod should accept ${eventName}`).toBe(true);
    }
  });

  it("rejects all 12 event-name vs payload mismatch combinations in both layers", () => {
    const names = Object.keys(validPayloads) as Array<keyof typeof validPayloads>;
    let mismatchCount = 0;
    for (const eventName of names) {
      for (const payloadOwner of names) {
        if (eventName === payloadOwner) continue;
        mismatchCount += 1;
        const mismatched = { event: eventName, payload: validPayloads[payloadOwner] };
        expect(
          validateAgainstSchemaFile(
            "mcp-events-and-handoff-v1.schema.json",
            mismatched,
            "inbound_event",
          ),
          `JSON Schema must reject ${eventName} with ${payloadOwner} payload`,
        ).toBe(false);
        const res = validateInboundEvent(mismatched);
        expect(res.ok, `Zod must reject ${eventName} with ${payloadOwner} payload`).toBe(false);
        if (!res.ok) expect(res.code).toBe("SCHEMA_INVALID");
      }
    }
    expect(mismatchCount).toBe(12);
  });

  it("recursively rejects bare threadId/spaceId keys (top-level, payload, deep nested arrays, case variants)", () => {
    const forbiddenKeys = [
      "threadId",
      "spaceId",
      "thread_id",
      "space_id",
      "ThreadId",
      "SPACE_ID",
      "Thread_Id",
      "SpaceId",
    ];

    for (const key of forbiddenKeys) {
      const topLevelLeak = {
        event: "job.completed",
        [key]: "leak-1",
        payload: validPayloads["job.completed"],
      };
      expect(
        validateAgainstSchemaFile(
          "mcp-events-and-handoff-v1.schema.json",
          topLevelLeak,
          "inbound_event",
        ),
      ).toBe(false);
      expect(validateInboundEvent(topLevelLeak).ok).toBe(false);

      const payloadLeak = {
        event: "job.progress",
        payload: {
          ...validPayloads["job.progress"],
          [key]: "leak-2",
        },
      };
      expect(
        validateAgainstSchemaFile(
          "mcp-events-and-handoff-v1.schema.json",
          payloadLeak,
          "inbound_event",
        ),
      ).toBe(false);
      expect(validateInboundEvent(payloadLeak).ok).toBe(false);

      const deepArrayLeak = {
        event: "job.failed",
        payload: {
          binding_id: VALID_UUID_V4,
          job_id: "job-001",
          error: {
            code: "ERR",
            stack: [{ frame: 0, meta: [{ [key]: "leak-3" }] }],
          },
        },
      };
      expect(
        validateAgainstSchemaFile(
          "mcp-events-and-handoff-v1.schema.json",
          deepArrayLeak,
          "inbound_event",
        ),
        `JSON Schema session_safe_object must block deep array key ${key}`,
      ).toBe(false);
      const res = validateInboundEvent(deepArrayLeak);
      expect(res.ok, `Zod must block deep array key ${key}`).toBe(false);
      if (!res.ok) expect(res.code).toBe("SCHEMA_INVALID");
    }
  });
});

describe("B-01 prechecked disclaimer guard (10 forbidden key classes) & MCP tools v1", () => {
  const tenForbiddenDisclaimerKeys = [
    "disclaimerAccepted",
    "disclaimer_accepted",
    "disclaimerPrechecked",
    "disclaimer_prechecked",
    "prechecked",
    "pre_checked",
    "autoAgree",
    "termsAccepted",
    "skipDisclaimer",
    "acceptedDisclaimer",
    "disclaimerConfirmed",
    "disclaimer-agreed",
  ];

  it("blocks all 10+ forbidden prechecked disclaimer keys with PRECHECKED_DISCLAIMER_FORBIDDEN across top-level, nested, array, and varied values", () => {
    const sampleValues: unknown[] = [true, false, 1, "true"];
    for (const key of tenForbiddenDisclaimerKeys) {
      for (const val of sampleValues) {
        const direct = validateNoPrecheckedDisclaimer({
          noPrecheckedDisclaimer: true,
          [key]: val,
        });
        expect(direct.ok, `Expected rejection for ${key}=${String(val)}`).toBe(false);
        if (!direct.ok) expect(direct.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");

        const nested = validateNoPrecheckedDisclaimer({
          noPrecheckedDisclaimer: true,
          meta: { items: [{ [key]: val }] },
        });
        expect(nested.ok, `Expected nested rejection for ${key}=${String(val)}`).toBe(false);
        if (!nested.ok) expect(nested.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
      }
    }

    expect(validateNoPrecheckedDisclaimer({ noPrecheckedDisclaimer: true }).ok).toBe(true);
    const falseFlag = validateNoPrecheckedDisclaimer({ noPrecheckedDisclaimer: false });
    expect(falseFlag.ok).toBe(false);
    if (!falseFlag.ok) expect(falseFlag.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
  });

  it("validates first-wave 3 tools (nx_device_ingest_draft / nx_device_commit / nx_public_review_action) in dual layers", () => {
    const ingestByFileId = {
      idempotency_key: VALID_UUID_V4,
      file_id: "file-oem-1",
    };
    expect(
      validateAgainstSchemaFile(
        "mcp-tools-v1.schema.json",
        ingestByFileId,
        "nx_device_ingest_draft_input",
      ),
    ).toBe(true);
    expect(validateMcpToolInput("nx_device_ingest_draft", ingestByFileId).ok).toBe(true);

    const freshPointer = makeValidFilePointer({
      issued_at: new Date(Date.now() - 60_000).toISOString(),
      expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    });
    const ingestByPointer = {
      idempotency_key: VALID_UUID_V4,
      file_pointer: freshPointer,
    };
    expect(
      validateAgainstSchemaFile(
        "mcp-tools-v1.schema.json",
        ingestByPointer,
        "nx_device_ingest_draft_input",
      ),
    ).toBe(true);
    expect(validateMcpToolInput("nx_device_ingest_draft", ingestByPointer).ok).toBe(true);

    const ingestMissingBoth = { idempotency_key: VALID_UUID_V4 };
    expect(
      validateAgainstSchemaFile(
        "mcp-tools-v1.schema.json",
        ingestMissingBoth,
        "nx_device_ingest_draft_input",
      ),
    ).toBe(false);
    expect(validateMcpToolInput("nx_device_ingest_draft", ingestMissingBoth).ok).toBe(false);

    const ingestMissingKey = { file_id: "file-oem-1" };
    const missingKeyRes = validateMcpToolInput("nx_device_ingest_draft", ingestMissingKey);
    expect(missingKeyRes.ok).toBe(false);
    if (!missingKeyRes.ok) expect(missingKeyRes.code).toBe("IDEMPOTENCY_KEY_REQUIRED");

    const commitValid = {
      idempotency_key: VALID_UUID_V4,
      expected_version: "v1",
      draft_id: "draft-1",
      noPrecheckedDisclaimer: true,
    };
    expect(
      validateAgainstSchemaFile("mcp-tools-v1.schema.json", commitValid, "nx_device_commit_input"),
    ).toBe(true);
    expect(validateMcpToolInput("nx_device_commit", commitValid).ok).toBe(true);

    for (const badKey of tenForbiddenDisclaimerKeys) {
      const injected = { ...commitValid, [badKey]: true };
      expect(
        validateAgainstSchemaFile("mcp-tools-v1.schema.json", injected, "nx_device_commit_input"),
      ).toBe(false);
      const res = validateMcpToolInput("nx_device_commit", injected);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
    }

    const commitMissingDisclaimer = {
      idempotency_key: VALID_UUID_V4,
      expected_version: "v1",
      draft_id: "draft-1",
    };
    expect(
      validateAgainstSchemaFile(
        "mcp-tools-v1.schema.json",
        commitMissingDisclaimer,
        "nx_device_commit_input",
      ),
    ).toBe(false);
    const missingDiscRes = validateMcpToolInput("nx_device_commit", commitMissingDisclaimer);
    expect(missingDiscRes.ok).toBe(false);
    if (!missingDiscRes.ok) expect(missingDiscRes.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");

    const reviewReturnValid = {
      idempotency_key: VALID_UUID_V4,
      rev: 2,
      review_id: "revw-1",
      action: "return",
      return_reason: "原厂页码证据不足",
      noPrecheckedDisclaimer: true,
      item_verifications: [{ item_id: "i1", verified: true }],
      skip_item_by_item_verification: false,
    };
    expect(
      validateAgainstSchemaFile(
        "mcp-tools-v1.schema.json",
        reviewReturnValid,
        "nx_public_review_action_input",
      ),
    ).toBe(true);
    expect(validateMcpToolInput("nx_public_review_action", reviewReturnValid).ok).toBe(true);

    const reviewApproveValid = {
      idempotency_key: VALID_UUID_V4,
      rev: 3,
      review_id: "revw-1",
      action: "approve",
      noPrecheckedDisclaimer: true,
      item_verifications: [
        { item_id: "i1", verified: true },
        { item_id: "i2", verified: true },
      ],
      skip_item_by_item_verification: false,
    };
    expect(
      validateAgainstSchemaFile(
        "mcp-tools-v1.schema.json",
        reviewApproveValid,
        "nx_public_review_action_input",
      ),
    ).toBe(true);
    expect(validateMcpToolInput("nx_public_review_action", reviewApproveValid).ok).toBe(true);

    const reviewReturnNoReason = {
      ...reviewReturnValid,
      return_reason: undefined,
    };
    delete reviewReturnNoReason.return_reason;
    expect(
      validateAgainstSchemaFile(
        "mcp-tools-v1.schema.json",
        reviewReturnNoReason,
        "nx_public_review_action_input",
      ),
    ).toBe(false);
    expect(validateMcpToolInput("nx_public_review_action", reviewReturnNoReason).ok).toBe(false);

    const reviewApproveUnverified = {
      ...reviewApproveValid,
      item_verifications: [
        { item_id: "i1", verified: true },
        { item_id: "i2", verified: false },
      ],
    };
    expect(
      validateAgainstSchemaFile(
        "mcp-tools-v1.schema.json",
        reviewApproveUnverified,
        "nx_public_review_action_input",
      ),
    ).toBe(false);
    expect(validateMcpToolInput("nx_public_review_action", reviewApproveUnverified).ok).toBe(false);

    const reviewSkipTrue = {
      ...reviewApproveValid,
      skip_item_by_item_verification: true,
    };
    expect(
      validateAgainstSchemaFile(
        "mcp-tools-v1.schema.json",
        reviewSkipTrue,
        "nx_public_review_action_input",
      ),
    ).toBe(false);
    expect(validateMcpToolInput("nx_public_review_action", reviewSkipTrue).ok).toBe(false);

    const reviewPrecheckedInject = {
      ...reviewApproveValid,
      disclaimer_prechecked: true,
    };
    expect(
      validateAgainstSchemaFile(
        "mcp-tools-v1.schema.json",
        reviewPrecheckedInject,
        "nx_public_review_action_input",
      ),
    ).toBe(false);
    const revInjRes = validateMcpToolInput("nx_public_review_action", reviewPrecheckedInject);
    expect(revInjRes.ok).toBe(false);
    if (!revInjRes.ok) expect(revInjRes.code).toBe("PRECHECKED_DISCLAIMER_FORBIDDEN");
  });

  it("enforces HTTP 412 VERSION_ADVANCED and rejects 409 conflict mapping in both layers", () => {
    const valid412 = {
      code: "VERSION_ADVANCED",
      http_status: 412,
      latest_version: "v9",
      human_patch_summary: "人工已将额定电流从 32A 调整为 40A，并锁定 1 个端子坐标。",
      markdown_summary: "版本已前进，请按最新版本重新提交。",
    };
    expect(
      validateAgainstSchemaFile("common.schema.json", valid412, "version_advanced_error"),
    ).toBe(true);
    expect(VersionAdvancedErrorSchema.safeParse(valid412).success).toBe(true);

    const wrong409 = { ...valid412, http_status: 409 };
    expect(
      validateAgainstSchemaFile("common.schema.json", wrong409, "version_advanced_error"),
    ).toBe(false);
    expect(VersionAdvancedErrorSchema.safeParse(wrong409).success).toBe(false);
  });

  it("validates remaining 8 MCP tools and selection_anchor 8KB cap", () => {
    expect(
      validateMcpToolInput("nx_catalog_search", { keyword: "断路器", scope: "public" }).ok,
    ).toBe(true);
    expect(
      validateMcpToolInput("nx_engineering_check_and_bom", {
        document_kind: "cabinet_design",
        resource_id: "cab-1",
      }).ok,
    ).toBe(true);
    expect(validateMcpToolInput("nx_job_status", { job_id: "job-1" }).ok).toBe(true);

    expect(
      validateMcpToolInput("nx_upload_ticket_create", {
        idempotency_key: VALID_UUID_V4,
        mime: "image/png",
        bytes: FILE_POINTER_BYTE_LIMITS.image_ref,
        ref_kind: "image_ref",
      }).ok,
    ).toBe(true);
    expect(
      validateMcpToolInput("nx_upload_ticket_create", {
        idempotency_key: VALID_UUID_V4,
        mime: "image/png",
        bytes: FILE_POINTER_BYTE_LIMITS.image_ref + 1,
        ref_kind: "image_ref",
      }).ok,
    ).toBe(false);

    expect(
      validateMcpToolInput("nx_device_contribute_public", {
        idempotency_key: VALID_UUID_V4,
        device_id: "dev-1",
        noPrecheckedDisclaimer: true,
      }).ok,
    ).toBe(true);

    expect(
      validateMcpToolInput("nx_open_canvas_session", {
        idempotency_key: VALID_UUID_V4,
        binding_id: VALID_UUID_V4_2,
        target_origin: "https://www.nexusone.com.cn",
        resource_id: "res-1",
        mode: "scoped-window",
      }).ok,
    ).toBe(true);

    expect(
      validateMcpToolInput("nx_cad_export_package", {
        idempotency_key: VALID_UUID_V4,
        resource_id: "res-1",
        expected_version: "v2",
        formats: ["dxf", "pdf"],
      }).ok,
    ).toBe(true);

    expect(
      validateMcpToolInput("nx_engineering_propose", {
        idempotency_key: VALID_UUID_V4,
        expected_version: "v2",
        selection_anchor: { node_ids: ["n-1"] },
        resource_id: "sld-1",
      }).ok,
    ).toBe(true);

    const hugeAnchor = { data: "x".repeat(SELECTION_ANCHOR_MAX_BYTES) };
    const anchorCheck = validateSelectionAnchorBytes(hugeAnchor);
    expect(anchorCheck.ok).toBe(false);
    if (!anchorCheck.ok) expect(anchorCheck.code).toBe("SELECTION_ANCHOR_TOO_LARGE");

    const proposeTooBig = validateMcpToolInput("nx_engineering_propose", {
      idempotency_key: VALID_UUID_V4,
      expected_version: "v2",
      selection_anchor: hugeAnchor,
      resource_id: "sld-1",
    });
    expect(proposeTooBig.ok).toBe(false);
    if (!proposeTooBig.ok) expect(proposeTooBig.code).toBe("SELECTION_ANCHOR_TOO_LARGE");

    const unknownTool = validateMcpToolInput("nx_unknown_tool", {});
    expect(unknownTool.ok).toBe(false);
    if (!unknownTool.ok) expect(unknownTool.code).toBe("UNKNOWN_TOOL");
  });
});

describe("canvas_handoff domain-agnostic 9 fields & SVG/script thumbnail ban (dual-layer)", () => {
  it("accepts valid 9-field canvas_handoff in both JSON Schema and Zod", () => {
    const valid = makeValidCanvasHandoff();
    expect(
      validateAgainstSchemaFile("mcp-events-and-handoff-v1.schema.json", valid, "canvas_handoff"),
    ).toBe(true);
    expect(validateCanvasHandoff(valid).ok).toBe(true);
  });

  it("rejects .svg, .svg?v=1, data:, javascript:, http:// in both layers, and additionally rejects .SVG and .svg#hash in Zod", () => {
    const dualLayerBadUrls = [
      "https://cdn.nexusone.com.cn/thumbs/a.svg",
      "https://cdn.nexusone.com.cn/thumbs/a.svg?v=1",
      "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      "javascript:alert(1)",
      "http://cdn.nexusone.com.cn/thumbs/a.png",
    ];
    for (const url of dualLayerBadUrls) {
      const bad = makeValidCanvasHandoff({ thumbnailUrl: url });
      expect(
        validateAgainstSchemaFile("mcp-events-and-handoff-v1.schema.json", bad, "canvas_handoff"),
        `JSON Schema must reject thumbnailUrl=${url}`,
      ).toBe(false);
      expect(validateCanvasHandoff(bad).ok, `Zod must reject thumbnailUrl=${url}`).toBe(false);
      expect(isSafeThumbnailUrl(url)).toBe(false);
    }

    const zodDefenseInDepthUrls = [
      "https://cdn.nexusone.com.cn/thumbs/a.SVG",
      "https://cdn.nexusone.com.cn/thumbs/a.svg#x",
      "https://cdn.nexusone.com.cn/thumbs/a.SVG?v=2#frag",
    ];
    for (const url of zodDefenseInDepthUrls) {
      expect(validateCanvasHandoff(makeValidCanvasHandoff({ thumbnailUrl: url })).ok).toBe(false);
      expect(isSafeThumbnailUrl(url)).toBe(false);
    }

    const extraField = makeValidCanvasHandoff({ energyType: "pv" });
    expect(
      validateAgainstSchemaFile(
        "mcp-events-and-handoff-v1.schema.json",
        extraField,
        "canvas_handoff",
      ),
    ).toBe(false);
    expect(validateCanvasHandoff(extraField).ok).toBe(false);
  });
});

describe("4 engineering domain schemas (equipment-intake / site-cad-layout / sld-topology / cabinet-design)", () => {
  it("validates equipment-intake.schema.json and license whitelist / GPL block in dual layers", () => {
    const valid = makeValidEquipmentIntake();
    expect(validateAgainstSchemaFile("equipment-intake.schema.json", valid)).toBe(true);
    expect(validateEquipmentIntake(valid).ok).toBe(true);

    const mismatchedLabel = makeValidEquipmentIntake({
      maturity_level: "mat_l1",
      display_maturity_label: "制造接线件",
    });
    expect(validateAgainstSchemaFile("equipment-intake.schema.json", mismatchedLabel)).toBe(false);
    expect(validateEquipmentIntake(mismatchedLabel).ok).toBe(false);

    const missingLength = makeValidEquipmentIntake({
      geometry_mm: {
        width_mm: 35,
        height_mm: 7.5,
        depth_mm: 1,
        requiresLength: true,
        use_flag: "reference_only",
        manufacturingApproved: false,
      },
    });
    expect(validateAgainstSchemaFile("equipment-intake.schema.json", missingLength)).toBe(false);
    expect(validateEquipmentIntake(missingLength).ok).toBe(false);

    for (const blocked of [
      "GPL-3.0",
      "AGPL-3.0",
      "CC BY-SA 4.0",
      "PolyForm-Noncommercial-1.0.0",
      "esphome-community",
      "shelly-unofficial",
      "wikimedia-commons",
    ]) {
      const lic = validateAssetLicense(blocked);
      expect(lic.ok).toBe(false);
      if (!lic.ok) expect(lic.code).toBe("LICENSE_FORBIDDEN");
      const badDoc = makeValidEquipmentIntake({ asset_license: blocked });
      expect(validateAgainstSchemaFile("equipment-intake.schema.json", badDoc)).toBe(false);
      const docRes = validateEquipmentIntake(badDoc);
      expect(docRes.ok).toBe(false);
      if (!docRes.ok) expect(docRes.code).toBe("LICENSE_FORBIDDEN");
    }
  });

  it("validates site-cad-layout.schema.json (doc_level pairing, 3D plane_complete, gate labels) in dual layers", () => {
    const valid = makeValidSiteCadLayout();
    expect(validateAgainstSchemaFile("site-cad-layout.schema.json", valid)).toBe(true);
    expect(validateSiteCadLayout(valid).ok).toBe(true);

    const badDocLabel = makeValidSiteCadLayout({
      doc_level: "doc_issued",
      display_doc_label: "参考草稿",
    });
    expect(validateAgainstSchemaFile("site-cad-layout.schema.json", badDocLabel)).toBe(false);
    expect(validateSiteCadLayout(badDocLabel).ok).toBe(false);

    const bad3d = makeValidSiteCadLayout({
      local_3d_zones: [{ zone_id: "z-2", plane_complete: false, enabled_3d: true }],
    });
    expect(validateAgainstSchemaFile("site-cad-layout.schema.json", bad3d)).toBe(false);
    expect(validateSiteCadLayout(bad3d).ok).toBe(false);

    const badGateLabel = makeValidSiteCadLayout({
      gate_status: {
        ...makeValidGateStatus(),
        gate_model: {
          gate_kind: "gate_model",
          display_gate_label: "人工复核",
          passed: true,
          display_status_zh: "错配",
        },
      },
    });
    expect(validateSiteCadLayout(badGateLabel).ok).toBe(false);
  });

  it("validates sld-topology.schema.json (58 primitives / 34 symbols / 7 diagram sets) in dual layers", () => {
    const valid = makeValidSldTopology();
    expect(validateAgainstSchemaFile("sld-topology.schema.json", valid)).toBe(true);
    expect(validateSldTopology(valid).ok).toBe(true);

    const badPrimitive = makeValidSldTopology({
      nodes: [
        {
          node_id: "n-1",
          product_id: "prod-001",
          engineering_element_id: "elem-001",
          builtin_primitive_index: 59,
          standard_symbol_index: 34,
        },
      ],
    });
    expect(validateAgainstSchemaFile("sld-topology.schema.json", badPrimitive)).toBe(false);
    expect(validateSldTopology(badPrimitive).ok).toBe(false);

    const badSymbol = makeValidSldTopology({
      nodes: [
        {
          node_id: "n-1",
          product_id: "prod-001",
          engineering_element_id: "elem-001",
          builtin_primitive_index: 1,
          standard_symbol_index: 35,
        },
      ],
    });
    expect(validateAgainstSchemaFile("sld-topology.schema.json", badSymbol)).toBe(false);
    expect(validateSldTopology(badSymbol).ok).toBe(false);
  });

  it("validates cabinet-design.schema.json (duct fill >0.70 alarm, 2000mm/3mm nesting, requiresLength, GPL block) in dual layers", () => {
    const valid = makeValidCabinetDesign();
    expect(validateAgainstSchemaFile("cabinet-design.schema.json", valid)).toBe(true);
    expect(validateCabinetDesign(valid).ok).toBe(true);

    const badAlarm = makeValidCabinetDesign({
      physical_checks: {
        ...makeValidCabinetDesign().physical_checks,
        duct_fill_ratio: 0.71,
        duct_fill_alarm: false,
      },
    });
    expect(validateCabinetDesign(badAlarm).ok).toBe(false);

    const goodAlarm = makeValidCabinetDesign({
      physical_checks: {
        ...makeValidCabinetDesign().physical_checks,
        duct_fill_ratio: 0.71,
        duct_fill_alarm: true,
      },
    });
    expect(validateAgainstSchemaFile("cabinet-design.schema.json", goodAlarm)).toBe(true);
    expect(validateCabinetDesign(goodAlarm).ok).toBe(true);

    const badKerf = makeValidCabinetDesign({
      bom_and_procurement: {
        ...makeValidCabinetDesign().bom_and_procurement,
        rail_and_duct_cut_nesting: {
          stock_length_mm: 2000,
          kerf_mm: 2,
          pieces: [],
        },
      },
    });
    expect(validateAgainstSchemaFile("cabinet-design.schema.json", badKerf)).toBe(false);
    expect(validateCabinetDesign(badKerf).ok).toBe(false);

    const missingDeviceLength = makeValidCabinetDesign({
      devices: [
        {
          device_id: "dev-2",
          variant_id: "ts35-din-rail",
          maturity_level: "mat_l2",
          locked: false,
          requiresLength: true,
          asset_license: "MIT",
          use_flag: "reference_only",
          manufacturingApproved: false,
        },
      ],
    });
    expect(validateAgainstSchemaFile("cabinet-design.schema.json", missingDeviceLength)).toBe(
      false,
    );
    expect(validateCabinetDesign(missingDeviceLength).ok).toBe(false);

    const gplDevice = makeValidCabinetDesign({
      devices: [
        {
          device_id: "dev-3",
          variant_id: "bad-glb",
          maturity_level: "mat_l1",
          locked: false,
          requiresLength: false,
          asset_license: "GPL-3.0",
          use_flag: "reference_only",
          manufacturingApproved: false,
        },
      ],
    });
    expect(validateAgainstSchemaFile("cabinet-design.schema.json", gplDevice)).toBe(false);
    const gplRes = validateCabinetDesign(gplDevice);
    expect(gplRes.ok).toBe(false);
    if (!gplRes.ok) expect(gplRes.code).toBe("LICENSE_FORBIDDEN");
  });
});
