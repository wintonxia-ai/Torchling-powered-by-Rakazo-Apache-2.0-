import { z } from "zod";

export const MATURITY_LEVELS = ["mat_l1", "mat_l2", "mat_l3"] as const;
export type MaturityLevel = (typeof MATURITY_LEVELS)[number];

export const MATURITY_LABELS_ZH = {
  mat_l1: "概念估算件",
  mat_l2: "选型定尺件",
  mat_l3: "制造接线件",
} as const;

export const DOC_LEVELS = ["doc_draft", "doc_checked", "doc_issued"] as const;
export type DocLevel = (typeof DOC_LEVELS)[number];

export const DOC_LEVEL_LABELS_ZH = {
  doc_draft: "参考草稿",
  doc_checked: "校核定稿",
  doc_issued: "正式签发版",
} as const;

export const GATE_KINDS = ["gate_model", "gate_rules", "gate_human"] as const;
export type GateKind = (typeof GATE_KINDS)[number];

export const GATE_LABELS_ZH = {
  gate_model: "图模完整",
  gate_rules: "规则校核",
  gate_human: "人工复核",
} as const;

export const ASSET_LICENSE_WHITELIST = [
  "NEXUSONE_OWNED",
  "OEM_FACT_ONLY_NO_REDIST",
  "MIT",
  "CC0",
] as const;
export type AssetLicense = (typeof ASSET_LICENSE_WHITELIST)[number];

export const OPEN_SOURCE_COMPLIANCE_BLOCK_RE =
  /(^|[^a-z])(a?gpl|sspl|lgpl)([v0-9.\-]|$|\b)|cc[\s_-]*by[\s_-]*sa|polyform|non[\s_-]*commercial|wikimedia|esphome|kincony|shelly/i;

export const FILE_REF_KINDS = ["image_ref", "xlsx_ref", "pdf_ref"] as const;
export type FileRefKind = (typeof FILE_REF_KINDS)[number];

export const FILE_POINTER_BYTE_LIMITS: Record<FileRefKind, number> = {
  image_ref: 10 * 1024 * 1024,
  xlsx_ref: 20 * 1024 * 1024,
  pdf_ref: 50 * 1024 * 1024,
};

export const FILE_POINTER_MAX_TTL_MS = 15 * 60 * 1000;
export const SELECTION_ANCHOR_MAX_BYTES = 8192;
export const DIRECTION_B_AUD = "nexusone:dual-mode-mcp:v1";
export const DIRECTION_A_AUD = "torchling:external-ai-org:v1";

export const DUAL_MODE_ERROR_CODES = [
  "VERSION_ADVANCED",
  "ACL_REVOKED",
  "SCOPE_DENIED",
  "SERVICE_OFFLINE",
  "PRECHECKED_DISCLAIMER_FORBIDDEN",
  "LICENSE_FORBIDDEN",
  "POISON_PILL_BLOCKED",
] as const;
export type DualModeErrorCode = (typeof DUAL_MODE_ERROR_CODES)[number];

export const POISON_PILL_CODES = [
  "POISON_MATURITY_CONCEPT_ESTIMATE",
  "POISON_UNVERIFIED_TERMINALS",
  "POISON_UPSTREAM_DIRTY_OR_STALE_CACHE",
  "POISON_PRECHECKED_CONFIRMATION",
] as const;

export const SWITCHGEAR_TYPES = [
  "GGD",
  "GCK",
  "GCS",
  "MNS",
  "KYN28A-12",
  "RMU",
  "BOX_SUBSTATION",
  "CONTROL_CABINET",
  "WALL_BOX",
  "OUTDOOR_BOX",
] as const;

export const DIAGRAM_SETS = [
  "electrical_primary",
  "electrical_secondary",
  "electrical_grounding",
  "hvac_flow",
  "hvac_water",
  "hvac_control",
  "comm_topology",
] as const;

export const M1_EQUIPMENT_BASELINE = {
  publicEquipmentCount: 3487,
  subcategoryCount: 54,
  sanitizedGlbCount: 375,
} as const;

export const SLD_SYMBOL_BASELINE = {
  builtinPrimitiveCount: 58,
  standardSymbolCount: 34,
} as const;

export const CABINET_3D_BASELINE = {
  reusableSanitizedVariantCount: 76,
  r3MinimumVariantCount: 22,
} as const;

export type DualModeMcpToolName =
  | "nx_catalog_search"
  | "nx_engineering_check_and_bom"
  | "nx_job_status"
  | "nx_upload_ticket_create"
  | "nx_device_ingest_draft"
  | "nx_device_commit"
  | "nx_device_contribute_public"
  | "nx_public_review_action"
  | "nx_engineering_propose"
  | "nx_open_canvas_session"
  | "nx_cad_export_package";

export type DualModeMcpToolSpec = {
  name: DualModeMcpToolName;
  readOnlyHint: boolean;
  audience: "both" | "user" | "admin";
};

export const DUAL_MODE_MCP_TOOL_REGISTRY: Record<DualModeMcpToolName, DualModeMcpToolSpec> = {
  nx_catalog_search: { name: "nx_catalog_search", readOnlyHint: true, audience: "both" },
  nx_engineering_check_and_bom: {
    name: "nx_engineering_check_and_bom",
    readOnlyHint: true,
    audience: "both",
  },
  nx_job_status: { name: "nx_job_status", readOnlyHint: true, audience: "both" },
  nx_upload_ticket_create: {
    name: "nx_upload_ticket_create",
    readOnlyHint: false,
    audience: "both",
  },
  nx_device_ingest_draft: { name: "nx_device_ingest_draft", readOnlyHint: false, audience: "both" },
  nx_device_commit: { name: "nx_device_commit", readOnlyHint: false, audience: "both" },
  nx_device_contribute_public: {
    name: "nx_device_contribute_public",
    readOnlyHint: false,
    audience: "user",
  },
  nx_public_review_action: {
    name: "nx_public_review_action",
    readOnlyHint: false,
    audience: "admin",
  },
  nx_engineering_propose: { name: "nx_engineering_propose", readOnlyHint: false, audience: "both" },
  nx_open_canvas_session: {
    name: "nx_open_canvas_session",
    readOnlyHint: false,
    audience: "both",
  },
  nx_cad_export_package: { name: "nx_cad_export_package", readOnlyHint: false, audience: "both" },
};

export type ContractOk<T> = { ok: true; value: T };
export type ContractErr = { ok: false; code: string; issues: string[] };
export type ContractResult<T> = ContractOk<T> | ContractErr;

const UUID_V4_RE =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const PRECHECKED_KEY_RE =
  /(^|[_-])(pre[_-]?check(ed)?|auto[_-]?agree|disclaimer[_-]?(accepted|agreed|checked|pre[_-]?checked|confirmed)|accepted[_-]?disclaimer|terms[_-]?accepted|skip[_-]?disclaimer)|disclaimer(accepted|agreed|checked|prechecked|confirmed)|precheckeddisclaimer|accepteddisclaimer|termsaccepted|skipdisclaimer|autoagree/i;
const FORBIDDEN_EVENT_KEY_RE = /^(threadid|spaceid|thread_id|space_id)$/i;

function normalizeContractKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/-/g, "_")
    .toLowerCase();
}

function isAllowedDisclaimerAssertKey(key: string): boolean {
  return (
    key === "noPrecheckedDisclaimer" || normalizeContractKey(key) === "no_prechecked_disclaimer"
  );
}

function isForbiddenPrecheckedKey(key: string): boolean {
  if (isAllowedDisclaimerAssertKey(key)) return false;
  const normalized = normalizeContractKey(key);
  if (PRECHECKED_KEY_RE.test(key) || PRECHECKED_KEY_RE.test(normalized)) return true;
  if (
    normalized.includes("disclaimer") &&
    /(accept|agree|check|confirm|precheck|skip)/.test(normalized)
  ) {
    return true;
  }
  return (
    normalized === "pre_checked" ||
    normalized === "prechecked" ||
    normalized === "auto_agree" ||
    normalized === "terms_accepted" ||
    normalized === "skip_disclaimer"
  );
}

export function isStrictHttpsUrl(value: string): boolean {
  if (typeof value !== "string" || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.length > 0;
  } catch {
    return false;
  }
}

export function isSafeThumbnailUrl(value: string): boolean {
  if (!isStrictHttpsUrl(value)) return false;
  const lower = value.toLowerCase();
  if (lower.startsWith("data:") || lower.startsWith("javascript:")) return false;
  try {
    const url = new URL(value);
    return !url.pathname.toLowerCase().endsWith(".svg");
  } catch {
    return false;
  }
}

const UuidV4Schema = z.string().regex(UUID_V4_RE);
const IdentityIdSchema = z.string().min(1).max(128);
const Sha256Schema = z.string().regex(SHA256_RE);
const HttpsUrlSchema = z
  .string()
  .refine(isStrictHttpsUrl, "must be https URL with a non-empty hostname");
const ThumbnailUrlSchema = z
  .string()
  .refine(isSafeThumbnailUrl, "thumbnailUrl must be https bitmap without svg/script protocols");
const MaturityLevelSchema = z.enum(MATURITY_LEVELS);
const DisplayMaturityLabelSchema = z.enum(["概念估算件", "选型定尺件", "制造接线件"]);
const DocLevelSchema = z.enum(DOC_LEVELS);
const DisplayDocLabelSchema = z.enum(["参考草稿", "校核定稿", "正式签发版"]);
const AssetLicenseSchema = z.enum(ASSET_LICENSE_WHITELIST);
const FileRefKindSchema = z.enum(FILE_REF_KINDS);

function fail(code: string, issues: string[]): ContractErr {
  return { ok: false, code, issues };
}

function fromZod<T>(parsed: z.ZodSafeParseResult<T>, code = "SCHEMA_INVALID"): ContractResult<T> {
  if (parsed.success) return { ok: true, value: parsed.data };
  return fail(
    code,
    parsed.error.issues.map(
      (issue) => `${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`,
    ),
  );
}

const textEncoder = new TextEncoder();

function utf8Bytes(value: unknown): number {
  return textEncoder.encode(typeof value === "string" ? value : JSON.stringify(value ?? null))
    .byteLength;
}

function walk(value: unknown, visit: (key: string, child: unknown) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit);
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      visit(key, child);
      walk(child, visit);
    }
  }
}

export function scanNaturalChineseDictionaries(): ContractResult<true> {
  const blobs = [
    ...Object.values(MATURITY_LABELS_ZH),
    ...Object.values(DOC_LEVEL_LABELS_ZH),
    ...Object.values(GATE_LABELS_ZH),
  ];
  const bannedLegacyName = ["Living", "Nexus"].join(" ");
  const leaked = blobs.filter((text) => /\bL[123]\b/.test(text) || text.includes(bannedLegacyName));
  if (leaked.length > 0) return fail("DISPLAY_CODE_LEAK", leaked);
  return { ok: true, value: true };
}

export function validateAssetLicense(value: unknown): ContractResult<AssetLicense> {
  if (typeof value !== "string" || value.trim() === "") {
    return fail("LICENSE_FORBIDDEN", ["asset_license missing"]);
  }
  if (OPEN_SOURCE_COMPLIANCE_BLOCK_RE.test(value)) {
    return fail("LICENSE_FORBIDDEN", [`blocked license token in ${value}`]);
  }
  const parsed = AssetLicenseSchema.safeParse(value);
  if (!parsed.success) {
    return fail("LICENSE_FORBIDDEN", [`asset_license not in whitelist: ${value}`]);
  }
  return { ok: true, value: parsed.data };
}

export const FilePointerSchema = z
  .object({
    download_url: HttpsUrlSchema,
    sha256: Sha256Schema,
    mime: z.string().min(3).max(128),
    bytes: z.number().int().positive(),
    expires_at: z.string().min(1),
    issued_at: z.string().min(1),
    allow_redirects: z.literal(false),
    ref_kind: FileRefKindSchema,
  })
  .strict();

export type FilePointer = z.infer<typeof FilePointerSchema>;

export function validateFilePointer(
  input: unknown,
  nowMs = Date.now(),
): ContractResult<FilePointer> {
  const parsed = fromZod(FilePointerSchema.safeParse(input), "FILE_POINTER_INVALID");
  if (!parsed.ok) return parsed;
  const pointer = parsed.value;
  if (!isStrictHttpsUrl(pointer.download_url)) {
    return fail("FILE_POINTER_INVALID", ["download_url must be https with a non-empty hostname"]);
  }
  const issued = Date.parse(pointer.issued_at);
  const expires = Date.parse(pointer.expires_at);
  if (!Number.isFinite(issued) || !Number.isFinite(expires)) {
    return fail("FILE_POINTER_INVALID", ["issued_at/expires_at must be date-time"]);
  }
  const ttl = expires - issued;
  if (ttl <= 0 || ttl > FILE_POINTER_MAX_TTL_MS) {
    return fail("FILE_POINTER_INVALID", ["expires_at must be within 15 minutes of issuance"]);
  }
  if (expires <= nowMs) {
    return fail("FILE_POINTER_INVALID", ["file_pointer already expired"]);
  }
  const limit = FILE_POINTER_BYTE_LIMITS[pointer.ref_kind];
  if (pointer.bytes > limit) {
    return fail("FILE_POINTER_INVALID", [`bytes exceed ${pointer.ref_kind} limit`]);
  }
  if (pointer.allow_redirects !== false) {
    return fail("FILE_POINTER_INVALID", ["allow_redirects must be false"]);
  }
  return parsed;
}

export function validateNoPrecheckedDisclaimer(input: unknown): ContractResult<true> {
  const issues: string[] = [];
  walk(input, (key, child) => {
    if (isAllowedDisclaimerAssertKey(key)) {
      if (child !== true) issues.push("noPrecheckedDisclaimer must be true");
      return;
    }
    if (isForbiddenPrecheckedKey(key)) {
      issues.push(`prechecked disclaimer field forbidden: ${key}`);
    }
  });
  if (input && typeof input === "object" && "noPrecheckedDisclaimer" in (input as object)) {
    const flag = (input as { noPrecheckedDisclaimer?: unknown }).noPrecheckedDisclaimer;
    if (flag !== true) issues.push("noPrecheckedDisclaimer must be true");
  }
  if (issues.length > 0) return fail("PRECHECKED_DISCLAIMER_FORBIDDEN", issues);
  return { ok: true, value: true };
}

export function validateSelectionAnchorBytes(anchor: unknown): ContractResult<true> {
  const bytes = utf8Bytes(anchor);
  if (bytes > SELECTION_ANCHOR_MAX_BYTES) {
    return fail("SELECTION_ANCHOR_TOO_LARGE", [
      `selection_anchor is ${bytes} bytes, max ${SELECTION_ANCHOR_MAX_BYTES}`,
    ]);
  }
  return { ok: true, value: true };
}

export const DirectionBHeaderSchema = z
  .object({
    alg: z.literal("EdDSA"),
    typ: z.literal("JWT"),
    kid: z.string().min(1),
  })
  .strict();

export type DirectionBJwtHeader = z.infer<typeof DirectionBHeaderSchema>;

export const DirectionBClaimsSchema = z
  .object({
    iat: z.number().int().positive(),
    exp: z.number().int().positive(),
    iss: z.string().min(1),
    sub: z.string().min(1),
    aud: z.string().min(1),
    bot_id: z.string().min(1),
    org_id: z.string().min(1),
    space_id: z.string().min(1),
    scope: z.string().min(1),
    acl_epoch: z.number().int().positive(),
    jti: UuidV4Schema,
  })
  .strict();

export type DirectionBJwtClaims = z.infer<typeof DirectionBClaimsSchema>;

export function validateDirectionBJwtClaims(input: unknown): ContractResult<DirectionBJwtClaims> {
  if (!input || typeof input !== "object") {
    return fail("JWT_INVALID", ["JWT payload must be an object"]);
  }
  const raw = input as Record<string, unknown>;
  const header = raw.header ?? { alg: raw.alg, typ: raw.typ, kid: raw.kid };
  const claimsSource =
    raw.claims && typeof raw.claims === "object" && !Array.isArray(raw.claims)
      ? raw.claims
      : Object.fromEntries(
          Object.entries(raw).filter(
            ([key]) =>
              key !== "header" &&
              key !== "alg" &&
              key !== "typ" &&
              key !== "kid" &&
              key !== "claims",
          ),
        );
  const headerParsed = DirectionBHeaderSchema.safeParse(header);
  if (!headerParsed.success) {
    return fail(
      "JWT_INVALID",
      headerParsed.error.issues.map(
        (issue) => `header.${issue.path.map(String).join(".")}: ${issue.message}`,
      ),
    );
  }
  const claimsParsed = DirectionBClaimsSchema.safeParse(claimsSource);
  if (!claimsParsed.success) {
    return fail(
      "JWT_INVALID",
      claimsParsed.error.issues.map(
        (issue) => `claims.${issue.path.map(String).join(".")}: ${issue.message}`,
      ),
    );
  }
  if (claimsParsed.data.aud !== DIRECTION_B_AUD) {
    return fail("JWT_INVALID", [`aud must be ${DIRECTION_B_AUD}`]);
  }
  const delta = claimsParsed.data.exp - claimsParsed.data.iat;
  if (!(delta > 0 && delta <= 60)) {
    return fail("JWT_INVALID", ["0 < exp - iat <= 60 is required"]);
  }
  return { ok: true, value: claimsParsed.data };
}

const IdentityAnchorsSchema = z.object({
  product_id: IdentityIdSchema,
  object_id: IdentityIdSchema,
  position_id: IdentityIdSchema,
  asset_id: IdentityIdSchema,
  mapping_id: IdentityIdSchema,
  engineering_element_id: IdentityIdSchema,
});

const CropBBoxSchema = z
  .object({
    x: z.number().min(0),
    y: z.number().min(0),
    w: z.number().positive(),
    h: z.number().positive(),
  })
  .strict();

export const EquipmentIntakeSchema = IdentityAnchorsSchema.extend({
  maturity_level: MaturityLevelSchema,
  display_maturity_label: DisplayMaturityLabelSchema,
  brand: z.string().optional(),
  model_code: z.string().optional(),
  category_code: z.string().optional(),
  variants: z.array(
    z
      .object({
        variant_id: z.string().min(1),
        maturity_level: MaturityLevelSchema,
        display_maturity_label: DisplayMaturityLabelSchema,
        requiresLength: z.boolean().optional(),
        asset_license: AssetLicenseSchema,
        use_flag: z.enum(["reference_only", "engineering_preview"]).optional(),
        manufacturingApproved: z.boolean().optional(),
      })
      .strict(),
  ),
  param_layers: z
    .object({
      oem_nominal: z
        .object({
          values: z.record(z.string(), z.unknown()),
          page_no: z.number().int().min(1),
          crop_bbox: CropBBoxSchema,
          evidence_file_id: z.string().min(1),
        })
        .strict(),
      engineering_adopted: z
        .object({
          values: z.record(z.string(), z.unknown()),
          notes: z.string().optional(),
        })
        .strict(),
      measured_ops: z
        .object({
          values: z.record(z.string(), z.unknown()),
          notes: z.string().optional(),
        })
        .strict(),
    })
    .strict(),
  geometry_mm: z
    .object({
      width_mm: z.number().positive(),
      height_mm: z.number().positive(),
      depth_mm: z.number().positive(),
      length_mm: z.number().positive().optional(),
      requiresLength: z.boolean(),
      use_flag: z.literal("reference_only"),
      manufacturingApproved: z.literal(false),
    })
    .strict(),
  pins: z.array(
    z
      .object({
        pin_id: z.string().min(1),
        label: z.string().optional(),
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        verified: z.boolean(),
      })
      .strict(),
  ),
  protocol_points: z.array(
    z
      .object({
        point_id: z.string().min(1),
        name: z.string().min(1),
        unit: z.string().optional(),
        access: z.enum(["read", "write", "read_write"]),
        address: z.string().optional(),
      })
      .strict(),
  ),
  asset_license: AssetLicenseSchema,
  sensitive_fields_stripped: z.array(z.string().min(1)),
}).strict();

export type EquipmentIntake = z.infer<typeof EquipmentIntakeSchema>;

const GateItemSchema = z
  .object({
    gate_kind: z.enum(GATE_KINDS),
    display_gate_label: z.enum(["图模完整", "规则校核", "人工复核"]),
    passed: z.boolean(),
    display_status_zh: z.string().min(1),
  })
  .strict();

const GateStatusSchema = z
  .object({
    gate_model: GateItemSchema,
    gate_rules: GateItemSchema,
    gate_human: GateItemSchema,
  })
  .strict();

const DirtyFromUpstreamSchema = z
  .object({
    dirty: z.boolean(),
    reason_zh: z.string(),
    snapshot_version: z.string().min(1),
    upstream_ref: z.string().optional(),
  })
  .strict();

export const SiteCadLayoutSchema = IdentityAnchorsSchema.extend({
  task_id: z.string().min(1),
  revision: z.number().int().min(1),
  version_etag: z.string().min(1),
  doc_level: DocLevelSchema,
  display_doc_label: DisplayDocLabelSchema,
  coord_calibration: z
    .object({
      origin_x_mm: z.number(),
      origin_y_mm: z.number(),
      scale_mm_per_px: z.number().positive(),
      crs: z.string().min(1),
      calibrated: z.boolean(),
      north_deg: z.number().optional(),
    })
    .strict(),
  layout_layers: z
    .object({
      rule_generated_layer: z.array(
        z
          .object({
            object_id: IdentityIdSchema,
            engineering_element_id: IdentityIdSchema.optional(),
            x_mm: z.number(),
            y_mm: z.number(),
            rotation_deg: z.number().optional(),
            locked: z.boolean().optional(),
          })
          .strict(),
      ),
      manual_override_layer: z.array(
        z
          .object({
            object_id: IdentityIdSchema,
            engineering_element_id: IdentityIdSchema.optional(),
            x_mm: z.number(),
            y_mm: z.number(),
            rotation_deg: z.number().optional(),
            locked: z.boolean().optional(),
          })
          .strict(),
      ),
      locked_ids: z.array(IdentityIdSchema),
    })
    .strict(),
  local_3d_zones: z.array(
    z
      .object({
        zone_id: z.string().min(1),
        plane_complete: z.boolean(),
        enabled_3d: z.boolean(),
        display_gate_zh: z.string().min(1).optional(),
      })
      .strict(),
  ),
  single_source_checks: z
    .object({
      setback_ok: z.boolean(),
      collision_ok: z.boolean(),
      capacity_ok: z.boolean(),
      issues: z.array(
        z
          .object({
            code: z.string().min(1),
            display_reason_zh: z.string().min(1),
            object_id: IdentityIdSchema.optional(),
          })
          .strict(),
      ),
    })
    .strict(),
  upstream_refs: z.array(
    z
      .object({
        resource_type: z.string().min(1),
        resource_id: z.string().min(1),
        revision: z.number().int().min(1),
        version_etag: z.string().optional(),
      })
      .strict(),
  ),
  gate_status: GateStatusSchema,
}).strict();

export type SiteCadLayout = z.infer<typeof SiteCadLayoutSchema>;

export const SldTopologySchema = IdentityAnchorsSchema.extend({
  diagram_set: z.enum(DIAGRAM_SETS),
  buses: z.array(
    z
      .object({
        bus_id: IdentityIdSchema,
        name: z.string().optional(),
        voltage_kv: z.number().positive(),
      })
      .strict(),
  ),
  feeders: z.array(
    z
      .object({
        feeder_id: IdentityIdSchema,
        from_node_id: IdentityIdSchema,
        to_node_id: IdentityIdSchema,
        rated_a: z.number().positive().optional(),
      })
      .strict(),
  ),
  nodes: z.array(
    z
      .object({
        node_id: IdentityIdSchema,
        product_id: IdentityIdSchema,
        engineering_element_id: IdentityIdSchema,
        builtin_primitive_index: z.number().int().min(1).max(58),
        standard_symbol_index: z.number().int().min(1).max(34),
        x: z.number().optional(),
        y: z.number().optional(),
      })
      .strict(),
  ),
  ct_metering_links: z.array(
    z
      .object({
        link_id: IdentityIdSchema,
        ct_node_id: IdentityIdSchema,
        meter_node_id: IdentityIdSchema,
        ratio: z.string().optional(),
      })
      .strict(),
  ),
  drc_issues: z.array(
    z
      .object({
        code: z.string().min(1),
        severity: z.enum(["info", "warning", "error"]),
        display_reason_zh: z.string().min(1),
        node_id: IdentityIdSchema.optional(),
      })
      .strict(),
  ),
  dirty_from_upstream: DirtyFromUpstreamSchema,
}).strict();

export type SldTopology = z.infer<typeof SldTopologySchema>;

export const CabinetDesignSchema = IdentityAnchorsSchema.extend({
  source_sld_ref: z.string().min(1),
  switchgear_type: z.enum(SWITCHGEAR_TYPES),
  cabinets: z
    .array(
      z
        .object({
          cabinet_id: IdentityIdSchema,
          front_door_node: z
            .object({
              node_id: IdentityIdSchema,
              transparent_capable: z.literal(true),
              door_depth_mm: z.number().positive(),
            })
            .strict(),
          mounting_plate_zones: z
            .array(
              z
                .object({
                  zone_id: z.string().min(1),
                  width_mm: z.number().positive(),
                  height_mm: z.number().positive(),
                })
                .strict(),
            )
            .min(1),
          door_depth_ruler_mm: z.number().positive(),
          width_mm: z.number().positive(),
          height_mm: z.number().positive(),
          depth_mm: z.number().positive(),
        })
        .strict(),
    )
    .min(1),
  devices: z.array(
    z
      .object({
        device_id: IdentityIdSchema,
        product_id: IdentityIdSchema.optional(),
        variant_id: z.string().min(1),
        maturity_level: MaturityLevelSchema,
        display_maturity_label: DisplayMaturityLabelSchema.optional(),
        locked: z.boolean(),
        requiresLength: z.boolean(),
        length_mm: z.number().positive().optional(),
        asset_license: AssetLicenseSchema,
        use_flag: z.literal("reference_only"),
        manufacturingApproved: z.literal(false),
      })
      .strict(),
  ),
  wires: z.array(
    z
      .object({
        wire_net_id: IdentityIdSchema,
        from_pin: z.string().min(1),
        to_pin: z.string().min(1),
        cross_section_mm2: z.number().positive(),
        color: z.string().min(1),
        length_mm: z.number().positive(),
      })
      .strict(),
  ),
  physical_checks: z
    .object({
      collision_2d_ok: z.boolean(),
      collision_3d_ok: z.boolean(),
      arc_flash_clearance_ok: z.boolean(),
      busbar_electrical_clearance_ok: z.boolean(),
      duct_fill_ratio: z.number().min(0).max(1),
      duct_fill_alarm_threshold: z.literal(0.7),
      duct_fill_alarm: z.boolean(),
      door_depth_interference_ok: z.boolean(),
      busbar_ampacity_ok: z.boolean(),
      thermal_loss_w: z.number().min(0),
    })
    .strict(),
  bom_and_procurement: z
    .object({
      primary_devices: z.array(
        z
          .object({
            sku: z.string().min(1),
            name_zh: z.string().optional(),
            qty: z.number().min(0),
            unit: z.string().min(1),
          })
          .strict(),
      ),
      auxiliary_materials: z.array(
        z
          .object({
            sku: z.string().min(1),
            name_zh: z.string().optional(),
            qty: z.number().min(0),
            unit: z.string().min(1),
          })
          .strict(),
      ),
      rail_and_duct_cut_nesting: z
        .object({
          stock_length_mm: z.literal(2000),
          kerf_mm: z.literal(3),
          pieces: z.array(
            z
              .object({
                sku: z.string().min(1),
                cut_length_mm: z.number().positive(),
              })
              .strict(),
          ),
        })
        .strict(),
      inventory_offset_gap: z.array(
        z
          .object({
            sku: z.string().min(1),
            required_qty: z.number().min(0),
            on_hand_qty: z.number().min(0),
            gap_qty: z.number(),
          })
          .strict(),
      ),
    })
    .strict(),
  dirty_from_upstream: DirtyFromUpstreamSchema,
}).strict();

export type CabinetDesign = z.infer<typeof CabinetDesignSchema>;

function assertDisplayMaturity(level: MaturityLevel, label: string): string | null {
  return MATURITY_LABELS_ZH[level] === label
    ? null
    : `display_maturity_label must be ${MATURITY_LABELS_ZH[level]}`;
}

function assertDisplayDoc(level: DocLevel, label: string): string | null {
  return DOC_LEVEL_LABELS_ZH[level] === label
    ? null
    : `display_doc_label must be ${DOC_LEVEL_LABELS_ZH[level]}`;
}

export function validateEquipmentIntake(input: unknown): ContractResult<EquipmentIntake> {
  const license =
    input && typeof input === "object"
      ? (input as { asset_license?: unknown }).asset_license
      : undefined;
  const licenseCheck = validateAssetLicense(license);
  if (!licenseCheck.ok) return licenseCheck;
  const parsed = fromZod(EquipmentIntakeSchema.safeParse(input));
  if (!parsed.ok) return parsed;
  const issues: string[] = [];
  const labelIssue = assertDisplayMaturity(
    parsed.value.maturity_level,
    parsed.value.display_maturity_label,
  );
  if (labelIssue) issues.push(labelIssue);
  if (parsed.value.geometry_mm.requiresLength && parsed.value.geometry_mm.length_mm == null) {
    issues.push("geometry_mm.length_mm required when requiresLength is true");
  }
  for (const variant of parsed.value.variants) {
    const variantLicense = validateAssetLicense(variant.asset_license);
    if (!variantLicense.ok) return variantLicense;
    const variantLabel = assertDisplayMaturity(
      variant.maturity_level,
      variant.display_maturity_label,
    );
    if (variantLabel) issues.push(variantLabel);
  }
  if (issues.length > 0) return fail("SCHEMA_INVALID", issues);
  return parsed;
}

export function validateSiteCadLayout(input: unknown): ContractResult<SiteCadLayout> {
  const parsed = fromZod(SiteCadLayoutSchema.safeParse(input));
  if (!parsed.ok) return parsed;
  const issues: string[] = [];
  const labelIssue = assertDisplayDoc(parsed.value.doc_level, parsed.value.display_doc_label);
  if (labelIssue) issues.push(labelIssue);
  for (const zone of parsed.value.local_3d_zones) {
    if (zone.enabled_3d && !zone.plane_complete) {
      issues.push(`local_3d_zones.${zone.zone_id}: 3D requires plane_complete`);
    }
  }
  const expected = {
    gate_model: GATE_LABELS_ZH.gate_model,
    gate_rules: GATE_LABELS_ZH.gate_rules,
    gate_human: GATE_LABELS_ZH.gate_human,
  } as const;
  if (parsed.value.gate_status.gate_model.display_gate_label !== expected.gate_model) {
    issues.push("gate_model display label mismatch");
  }
  if (parsed.value.gate_status.gate_rules.display_gate_label !== expected.gate_rules) {
    issues.push("gate_rules display label mismatch");
  }
  if (parsed.value.gate_status.gate_human.display_gate_label !== expected.gate_human) {
    issues.push("gate_human display label mismatch");
  }
  if (parsed.value.gate_status.gate_model.gate_kind !== "gate_model") {
    issues.push("gate_status.gate_model.gate_kind must equal gate_model");
  }
  if (parsed.value.gate_status.gate_rules.gate_kind !== "gate_rules") {
    issues.push("gate_status.gate_rules.gate_kind must equal gate_rules");
  }
  if (parsed.value.gate_status.gate_human.gate_kind !== "gate_human") {
    issues.push("gate_status.gate_human.gate_kind must equal gate_human");
  }
  if (issues.length > 0) return fail("SCHEMA_INVALID", issues);
  return parsed;
}

export function validateSldTopology(input: unknown): ContractResult<SldTopology> {
  return fromZod(SldTopologySchema.safeParse(input));
}

export function validateCabinetDesign(input: unknown): ContractResult<CabinetDesign> {
  if (
    input &&
    typeof input === "object" &&
    Array.isArray((input as { devices?: unknown }).devices)
  ) {
    for (const device of (input as { devices: Array<{ asset_license?: unknown }> }).devices) {
      const licenseCheck = validateAssetLicense(device.asset_license);
      if (!licenseCheck.ok) return licenseCheck;
    }
  }
  const parsed = fromZod(CabinetDesignSchema.safeParse(input));
  if (!parsed.ok) return parsed;
  const expectedAlarm = parsed.value.physical_checks.duct_fill_ratio > 0.7;
  if (parsed.value.physical_checks.duct_fill_alarm !== expectedAlarm) {
    return fail("SCHEMA_INVALID", ["duct_fill_alarm must follow > 0.70 red threshold"]);
  }
  for (const device of parsed.value.devices) {
    if (device.requiresLength && device.length_mm == null) {
      return fail("SCHEMA_INVALID", [
        `devices.${device.device_id}.length_mm required when requiresLength is true`,
      ]);
    }
  }
  return parsed;
}

const CatalogSearchInputSchema = z
  .object({
    keyword: z.string().optional(),
    category_code: z.string().optional(),
    scope: z.enum(["public", "enterprise", "all"]).optional(),
    page: z.number().int().min(1).optional(),
    page_size: z.number().int().min(1).max(100).optional(),
  })
  .strict();

const EngineeringCheckInputSchema = z
  .object({
    document_kind: z.enum([
      "equipment_intake",
      "site_cad_layout",
      "sld_topology",
      "cabinet_design",
    ]),
    resource_id: z.string().min(1),
    expected_version: z.string().optional(),
  })
  .strict();

const JobStatusInputSchema = z.object({ job_id: z.string().min(1) }).strict();

const UploadTicketInputSchema = z
  .object({
    idempotency_key: UuidV4Schema,
    mime: z.string().min(3),
    bytes: z.number().int().positive(),
    ref_kind: FileRefKindSchema,
    sha256: Sha256Schema.optional(),
  })
  .strict();

const DeviceIngestDraftInputSchema = z
  .object({
    idempotency_key: UuidV4Schema,
    file_id: z.string().min(1).optional(),
    file_pointer: FilePointerSchema.optional(),
  })
  .strict();

const DeviceCommitInputSchema = z
  .object({
    idempotency_key: UuidV4Schema,
    expected_version: z.string().min(1),
    draft_id: z.string().min(1),
    noPrecheckedDisclaimer: z.literal(true),
  })
  .strict();

const DeviceContributePublicInputSchema = z
  .object({
    idempotency_key: UuidV4Schema,
    device_id: z.string().min(1),
    noPrecheckedDisclaimer: z.literal(true),
  })
  .strict();

const PublicReviewActionInputSchema = z
  .object({
    idempotency_key: UuidV4Schema,
    rev: z.number().int().min(1),
    review_id: z.string().min(1),
    action: z.enum(["approve", "return", "reject"]),
    noPrecheckedDisclaimer: z.literal(true),
    return_reason: z.string().min(1).optional(),
    item_verifications: z
      .array(
        z
          .object({
            item_id: z.string().min(1),
            verified: z.boolean(),
          })
          .strict(),
      )
      .min(1),
    skip_item_by_item_verification: z.literal(false),
  })
  .strict();

const EngineeringProposeInputSchema = z
  .object({
    idempotency_key: UuidV4Schema,
    expected_version: z.string().min(1),
    selection_anchor: z.record(z.string(), z.unknown()),
    resource_id: z.string().min(1),
    prompt: z.string().optional(),
  })
  .strict();

const OpenCanvasSessionInputSchema = z
  .object({
    idempotency_key: UuidV4Schema,
    binding_id: UuidV4Schema,
    target_origin: HttpsUrlSchema,
    resource_id: z.string().min(1),
    mode: z.literal("scoped-window").optional(),
  })
  .strict();

const CadExportPackageInputSchema = z
  .object({
    idempotency_key: UuidV4Schema,
    resource_id: z.string().min(1),
    expected_version: z.string().min(1),
    formats: z.array(z.enum(["dxf", "step", "glb", "pdf", "xlsx"])).optional(),
  })
  .strict();

export function validateMcpToolInput(toolName: string, input: unknown): ContractResult<unknown> {
  if (!(toolName in DUAL_MODE_MCP_TOOL_REGISTRY)) {
    return fail("UNKNOWN_TOOL", [`unknown tool ${toolName}`]);
  }
  const spec = DUAL_MODE_MCP_TOOL_REGISTRY[toolName as DualModeMcpToolName];
  if (!input || typeof input !== "object") {
    return fail("SCHEMA_INVALID", ["tool input must be an object"]);
  }
  const body = input as Record<string, unknown>;
  if (!spec.readOnlyHint) {
    if (typeof body.idempotency_key !== "string" || !UUID_V4_RE.test(body.idempotency_key)) {
      return fail("IDEMPOTENCY_KEY_REQUIRED", [
        "non-read-only tools require top-level idempotency_key UUIDv4",
      ]);
    }
  }
  const disclaimer = validateNoPrecheckedDisclaimer(body);
  if (
    !disclaimer.ok &&
    (toolName === "nx_device_commit" ||
      toolName === "nx_public_review_action" ||
      toolName === "nx_device_contribute_public")
  ) {
    return disclaimer;
  }
  if (toolName === "nx_device_ingest_draft" && body.file_pointer != null) {
    const pointer = validateFilePointer(body.file_pointer);
    if (!pointer.ok) return pointer;
  }
  if (toolName === "nx_engineering_propose") {
    const anchor = validateSelectionAnchorBytes(body.selection_anchor ?? {});
    if (!anchor.ok) return anchor;
  }
  switch (toolName) {
    case "nx_catalog_search":
      return fromZod(CatalogSearchInputSchema.safeParse(body));
    case "nx_engineering_check_and_bom":
      return fromZod(EngineeringCheckInputSchema.safeParse(body));
    case "nx_job_status":
      return fromZod(JobStatusInputSchema.safeParse(body));
    case "nx_upload_ticket_create": {
      const parsed = fromZod(UploadTicketInputSchema.safeParse(body));
      if (!parsed.ok) return parsed;
      const limit = FILE_POINTER_BYTE_LIMITS[parsed.value.ref_kind];
      if (parsed.value.bytes > limit) {
        return fail("FILE_POINTER_INVALID", [`bytes exceed ${parsed.value.ref_kind} limit`]);
      }
      return parsed;
    }
    case "nx_device_ingest_draft": {
      const parsed = fromZod(DeviceIngestDraftInputSchema.safeParse(body));
      if (!parsed.ok) return parsed;
      if (!parsed.value.file_id && !parsed.value.file_pointer) {
        return fail("SCHEMA_INVALID", ["file_id or file_pointer is required"]);
      }
      return parsed;
    }
    case "nx_device_commit": {
      if (body.noPrecheckedDisclaimer !== true) {
        return fail("PRECHECKED_DISCLAIMER_FORBIDDEN", [
          "nx_device_commit requires noPrecheckedDisclaimer=true",
        ]);
      }
      return fromZod(DeviceCommitInputSchema.safeParse(body));
    }
    case "nx_device_contribute_public": {
      if (body.noPrecheckedDisclaimer !== true) {
        return fail("PRECHECKED_DISCLAIMER_FORBIDDEN", [
          "nx_device_contribute_public requires noPrecheckedDisclaimer=true",
        ]);
      }
      return fromZod(DeviceContributePublicInputSchema.safeParse(body));
    }
    case "nx_public_review_action": {
      if (body.noPrecheckedDisclaimer !== true) {
        return fail("PRECHECKED_DISCLAIMER_FORBIDDEN", [
          "nx_public_review_action requires noPrecheckedDisclaimer=true",
        ]);
      }
      const parsed = fromZod(PublicReviewActionInputSchema.safeParse(body));
      if (!parsed.ok) return parsed;
      if (parsed.value.action === "return" && !parsed.value.return_reason) {
        return fail("SCHEMA_INVALID", ["return requires return_reason"]);
      }
      if (
        parsed.value.action === "approve" &&
        parsed.value.item_verifications.some((item) => item.verified !== true)
      ) {
        return fail("SCHEMA_INVALID", ["approve cannot skip item-by-item verification"]);
      }
      return parsed;
    }
    case "nx_engineering_propose":
      return fromZod(EngineeringProposeInputSchema.safeParse(body));
    case "nx_open_canvas_session":
      return fromZod(OpenCanvasSessionInputSchema.safeParse(body));
    case "nx_cad_export_package":
      return fromZod(CadExportPackageInputSchema.safeParse(body));
    default:
      return fail("UNKNOWN_TOOL", [`unknown tool ${toolName}`]);
  }
}

export const CanvasHandoffSchema = z
  .object({
    resourceId: z.string().min(1),
    resourceType: z.string().min(1),
    title: z.string().min(1),
    summary: z.string().min(1),
    rev: z.number().int().min(1),
    anchorLabel: z.string().min(1),
    thumbnailUrl: ThumbnailUrlSchema,
    statusBadge: z.string().min(1),
    actionLabel: z.string().min(1),
  })
  .strict();

export type CanvasHandoff = z.infer<typeof CanvasHandoffSchema>;

export function validateCanvasHandoff(input: unknown): ContractResult<CanvasHandoff> {
  return fromZod(CanvasHandoffSchema.safeParse(input));
}

const CanvasSavedPayloadSchema = z
  .object({
    binding_id: UuidV4Schema,
    resource_id: z.string().min(1),
    base_version: z.string().min(1),
    new_version: z.string().min(1),
    rev: z.number().int().min(1),
    human_patch_summary: z.string().min(1),
    gate_status: GateStatusSchema,
    thumbnail_ref: z.string().min(1),
  })
  .strict();

const JobProgressPayloadSchema = z
  .object({
    binding_id: UuidV4Schema,
    job_id: z.string().min(1),
    progress_pct: z.number().min(0).max(100),
    status: z.literal("running"),
  })
  .strict();

const JobCompletedPayloadSchema = z
  .object({
    binding_id: UuidV4Schema,
    job_id: z.string().min(1),
    result_ref: z.string().min(1),
  })
  .strict();

const JobFailedPayloadSchema = z
  .object({
    binding_id: UuidV4Schema,
    job_id: z.string().min(1),
    error: z.record(z.string(), z.unknown()),
  })
  .strict();

export const InboundEventSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("canvas.saved"), payload: CanvasSavedPayloadSchema }).strict(),
  z.object({ event: z.literal("job.progress"), payload: JobProgressPayloadSchema }).strict(),
  z.object({ event: z.literal("job.completed"), payload: JobCompletedPayloadSchema }).strict(),
  z.object({ event: z.literal("job.failed"), payload: JobFailedPayloadSchema }).strict(),
]);

export type InboundEvent = z.infer<typeof InboundEventSchema>;

export function validateInboundEvent(input: unknown): ContractResult<InboundEvent> {
  if (!input || typeof input !== "object") {
    return fail("SCHEMA_INVALID", ["event must be an object"]);
  }
  const leaked: string[] = [];
  walk(input, (key) => {
    if (FORBIDDEN_EVENT_KEY_RE.test(key)) leaked.push(key);
  });
  if (leaked.length > 0) {
    return fail(
      "SCHEMA_INVALID",
      leaked.map((key) => `event must not carry bare session key ${key}`),
    );
  }
  return fromZod(InboundEventSchema.safeParse(input));
}

export const VersionAdvancedErrorSchema = z
  .object({
    code: z.literal("VERSION_ADVANCED"),
    http_status: z.literal(412),
    latest_version: z.string().min(1),
    human_patch_summary: z.string().min(1),
    markdown_summary: z.string().min(1).optional(),
  })
  .strict();

export type VersionAdvancedError = z.infer<typeof VersionAdvancedErrorSchema>;
