import type {
  VisualCreateSessionRequest,
  VisualIterateRequest,
} from "@rakazo/contracts/visual-studio";
import {
  VisualIdSchema,
  VisualIterateRequestSchema,
  VisualReferenceIdSchema,
} from "@rakazo/contracts/visual-studio";
import { z } from "zod";
import {
  assertSafeGatewayUrl,
  ComfySignedTransport,
  readBoundedBytes,
} from "../media/comfy-gateway-client.js";
import type { Download } from "./media.js";
import { tier, VisualUpstreamError } from "./media.js";

export const approvalReceipt = z.object({
  round_no: z.int32().positive(),
  final_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  recipe_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  cleanup_token: z.string().min(1).max(4096).regex(/^\S+$/),
});
export type ApprovalReceipt = z.infer<typeof approvalReceipt>;
export type PreviewKind = "preview" | "clean" | "legend" | "reference";
export type Brief = Pick<VisualCreateSessionRequest, "title" | "initialPrompt">;
export type Approval = { expected_round_no: number; defer_cleanup: true };
export interface VisualStudioUpstreamPort {
  create(brief: Brief): Promise<string>;
  references(sessionId: string, query?: string): Promise<unknown>;
  iterate(sessionId: string, request: VisualIterateRequest, key: string): Promise<unknown>;
  preview(
    sessionId: string,
    id: string,
    kind: PreviewKind,
    roundNo?: number,
  ): Promise<{ bytes: Buffer; mime: string }>;
  approve(sessionId: string, request: Approval, key: string): Promise<ApprovalReceipt>;
  download(sessionId: string, kind: "final" | "recipe"): Promise<Download>;
  commitCleanup(sessionId: string, token: string): Promise<void>;
}
const sessionPath = (sid: string) => `/api/v4/sessions/${VisualIdSchema.parse(sid)}`;
const MiB = 1024 * 1024;

const renderTimeout = 180_000;
const referenceCard = z
  .object({
    ref_id: VisualReferenceIdSchema.optional(),
    id: VisualReferenceIdSchema.optional(),
    title: z.string(),
    asset_url: z.string().optional(),
    asset_path: z.string().optional(),
    elements: z
      .array(z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), label: z.string() }))
      .max(128)
      .default([]),
  })
  .transform(({ ref_id, id, title, elements, asset_url, asset_path }) => {
    const ref = VisualReferenceIdSchema.parse(ref_id ?? id);
    const path = `/api/v4/references/assets/${ref}`;
    if (
      (id && id !== ref) ||
      [asset_url, asset_path].some((value) => value !== undefined && value !== path)
    )
      throw new VisualUpstreamError();
    return { ref_id: ref, title, elements };
  });
type ReferenceCard = z.output<typeof referenceCard>;
const referenceList = z.array(referenceCard).max(100);
const sessionReferences = z.object({
  session_id: VisualIdSchema.optional(),
  references: referenceList.optional(),
  cards: referenceList.optional(),
});
const sessionResult = z.object({ session_id: VisualIdSchema });
const draftResult = z.object({
  session_id: VisualIdSchema.optional(),
  draft_id: VisualIdSchema,
  round_no: z.int32().positive(),
  element_tags: z.array(z.string()).max(128).optional(),
  details: z
    .object({ engine_label: z.string(), privacy_label: z.string(), change_summary: z.string() })
    .optional(),
});
function unwrap(input: unknown, field: "session" | "draft", sid?: string) {
  const envelope = z
    .object({ ok: z.literal(true).optional(), session_id: VisualIdSchema.optional() })
    .parse(input);
  if (sid && envelope.session_id && sid !== envelope.session_id) throw new VisualUpstreamError();
  if (input && typeof input === "object" && field in input) {
    if (!envelope.ok) throw new VisualUpstreamError();
    return (input as Record<string, unknown>)[field];
  }
  return input;
}

const pens = [
  ["red", "红色"],
  ["green", "绿色"],
  ["blue", "蓝色"],
  ["orange", "橙色"],
  ["purple", "紫色"],
] as const;
function serializeIteration(input: VisualIterateRequest) {
  const r = VisualIterateRequestSchema.parse(input);
  const choices = (list: VisualIterateRequest["wantElements"]) =>
    list?.map(({ elementId, refId }) => ({ element_id: elementId, ref_id: refId }));
  return {
    expected_round_no: r.baseRoundNo,
    sketch_target:
      r.underlayTarget ??
      (r.sketchGroups?.length && r.baseRoundNo ? `draft:${r.baseRoundNo}` : undefined),
    reference_id: r.referenceId,
    prompt: r.prompt,
    sketch_groups: r.sketchGroups?.map(({ colorSlot, id, strokes, note }, index) => {
      const [color, color_name] = pens[colorSlot - 1]!;
      return {
        id,
        index: index + 1,
        color,
        color_name,
        label: note ?? "",
        strokes: strokes.map((stroke) => ({
          tool: "pen",
          points: stroke.map(({ x, y }) => [x, y]),
          width: 3,
        })),
      };
    }),
    want_elements: choices(r.wantElements),
    avoid_elements: choices(r.avoidElements),
    allow_merge_slots: r.allowMergeSlots,
  };
}

export class LiveVisualStudioUpstream implements VisualStudioUpstreamPort {
  private readonly client: ComfySignedTransport;
  // The gateway search is global. Keep only the last successful result per session,
  // never a caller-provided URL. Evicted sessions must search again.
  private readonly searches = new Map<string, ReferenceCard[]>();
  constructor(env: Readonly<Record<string, string | undefined>> = process.env) {
    const url = assertSafeGatewayUrl(env.TORCHLING_VISUAL_STUDIO_URL ?? "");
    if (url.pathname !== "/") throw new VisualUpstreamError("INVALID_UPSTREAM_ORIGIN");
    this.client = new ComfySignedTransport({
      baseUrl: url.origin,
      keyId: env.D6_COMFY_HMAC_KEY_ID ?? "",
      secret: env.D6_COMFY_HMAC_SECRET ?? "",
    });
  }
  private async json(
    path: string,
    body?: object,
    key?: string,
    timeoutMs = 30_000,
  ): Promise<unknown> {
    const payload = body ? JSON.stringify(body) : undefined;
    if (payload && Buffer.byteLength(payload) > 4 * MiB)
      throw new VisualUpstreamError("PAYLOAD_TOO_LARGE");
    const response = await this.client.send(
      body ? "POST" : "GET",
      path,
      payload,
      undefined,
      timeoutMs,
      "application/json",
      key,
    );
    const bytes = await readBoundedBytes(response, MiB);
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  }
  async create(brief: Brief) {
    const result = await this.json(
      "/api/v4/sessions",
      {
        title: brief.title,
        initial_prompt: brief.initialPrompt,
      },
      undefined,
      renderTimeout,
    );
    return sessionResult.parse(unwrap(result, "session")).session_id;
  }
  async references(sid: string, query?: string) {
    const path = sessionPath(sid);
    const result =
      query === undefined
        ? await this.json(path)
        : await this.json("/api/v4/references/search", { session_id: sid, query });
    const data = sessionReferences.parse(unwrap(result, "session", sid));
    if (data.session_id && data.session_id !== sid) throw new VisualUpstreamError();
    if (query === undefined) {
      // A v4.2 session response does not carry its global search hits.
      return {
        session_id: sid,
        references: this.searches.get(sid) ?? data.references ?? data.cards ?? [],
      };
    }
    const cards = data.cards ?? data.references;
    if (!cards || new Set(cards.map((c) => c.ref_id)).size !== cards.length)
      throw new VisualUpstreamError();
    if (data.cards) {
      this.searches.delete(sid);
      if (this.searches.size >= 256) this.searches.delete(this.searches.keys().next().value!);
      this.searches.set(sid, cards);
    } else this.searches.delete(sid);
    return { session_id: sid, references: cards };
  }
  async iterate(sid: string, r: VisualIterateRequest, key: string) {
    const result = await this.json(
      `${sessionPath(sid)}/iterate`,
      serializeIteration(r),
      key,
      renderTimeout,
    );
    const draft = draftResult.parse(unwrap(result, "draft", sid));
    if ((draft.session_id && draft.session_id !== sid) || draft.round_no !== r.baseRoundNo + 1)
      throw new VisualUpstreamError();
    return draft;
  }
  async preview(sid: string, id: string, kind: PreviewKind, roundNo?: number) {
    const item = (kind === "reference" ? VisualReferenceIdSchema : VisualIdSchema).parse(id);
    const session = sessionPath(sid);
    let path: string;
    if (kind === "reference") {
      path = `/api/v4/references/assets/${item}`;
    } else {
      const draft = `${session}/drafts/${z.int32().positive().parse(roundNo)}`;
      path =
        kind === "preview"
          ? `${draft}/preview`
          : `${draft}/sketch/${z.enum(["clean", "legend"]).parse(kind)}`;
    }
    const response = await this.client.send("GET", path);
    const bytes = Buffer.from(await readBoundedBytes(response, 8 * MiB));
    const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    const declaration = response.headers.get("x-torchling-asset-tier");
    if (
      (declaration !== null && declaration !== tier) ||
      /\.svgz?\b/i.test(response.headers.get("content-disposition") ?? "")
    )
      throw new VisualUpstreamError("INVALID_PREVIEW");
    return { bytes, mime };
  }
  async approve(sid: string, request: Approval, key: string) {
    return approvalReceipt.parse(
      await this.json(
        `${sessionPath(sid)}/approve`,
        { expected_round_no: request.expected_round_no, defer_cleanup: true },
        key,
        renderTimeout,
      ),
    );
  }
  async download(sid: string, kind: "final" | "recipe") {
    const path = `${sessionPath(sid)}/download/${z.enum(["final", "recipe"]).parse(kind)}`;
    const response = await this.client.send("GET", path);
    const bytes = Buffer.from(await readBoundedBytes(response, kind === "final" ? 32 * MiB : MiB));
    return { bytes, digest: response.headers.get("x-content-sha256") ?? "" };
  }
  async commitCleanup(sid: string, token: string) {
    z.object({ remaining_cache_bytes: z.literal(0) }).parse(
      await this.json(`${sessionPath(sid)}/commit-cleanup`, { cleanup_token: token }),
    );
    this.searches.delete(sid);
  }
}
