import { randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import type { VisualIterateRequest } from "@rakazo/contracts/visual-studio";
import { sha256, VisualUpstreamError } from "./media.js";
import type {
  Approval,
  ApprovalReceipt,
  Brief,
  PreviewKind,
  VisualStudioUpstreamPort,
} from "./upstream-client.js";

function chunk(type: string, bytes: Buffer) {
  const out = Buffer.alloc(12 + bytes.length);
  out.writeUInt32BE(bytes.length);
  out.write(type, 4);
  bytes.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}
function render(seed: number, draft: boolean) {
  const width = draft ? 1280 : 1920,
    height = draft ? 720 : 1080;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 3;
  const pixels = Buffer.alloc((width + 1) * height);
  const palette = Buffer.from([
    74, 127, 173, 181, 203, 215, 248, 197, 136, 32, 68, 81, 57, 103, 112, 210, 227, 223, 255, 247,
    220,
  ]);
  for (let y = 0; y < height; y++) {
    const v = y / height,
      offset = y * (width + 1) + 1;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      let color = v < 0.36 ? 0 : 1;
      if ((u - 0.25 - (seed % 5) * 0.12) ** 2 + ((v - 0.35) * 0.5625) ** 2 < 0.004) color = 2;
      if (v > 0.28 + Math.abs(u - 0.69) * 0.83) color = 4;
      if (v > 0.43 + Math.abs(u - 0.24) * 0.9) color = 3;
      if (v > 0.76) color = (y + seed) % 16 === 0 ? 5 : 0;
      if (draft && ((x + y) % 110 < 6 || (x + y) % 110 === 10)) color = 6;
      pixels[offset + x] = color;
    }
  }
  const chunks = [chunk("IHDR", header), chunk("PLTE", palette)];
  if (draft) chunks.push(chunk("tEXt", Buffer.from("Watermark\0Torchling DRAFT 720p")));
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    ...chunks,
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
type Draft = { draft_id: string; round_no: number; element_tags: string[]; seed: number };
type Cache = {
  drafts: Map<string, Draft>;
  references: { ref_id: string; title: string; elements: { id: string; label: string }[] }[];
  approval?: {
    key: string;
    receipt: ApprovalReceipt;
    final: Buffer;
    recipe: Buffer;
    expiry: ReturnType<typeof setTimeout>;
  };
};
export class MockVisualStudioUpstream implements VisualStudioUpstreamPort {
  private readonly sessions = new Map<string, Cache>();
  private readonly cleaned = new Map<string, string>();
  constructor(
    readonly faults: {
      cleanupFailures?: number;
      downloadFailure?: "final" | "recipe";
      beforeIteration?: () => Promise<void>;
    } = {},
  ) {}
  private cache(sid: string) {
    const state = this.sessions.get(sid);
    if (!state) throw new VisualUpstreamError("CACHE_MISSING");
    return state;
  }
  async create(_brief: Brief) {
    const sid = randomUUID();
    const references = ["山景", "海报", "日落"].map((title) => ({
      ref_id: randomUUID(),
      title,
      elements: [
        { id: "sky", label: "天空" },
        { id: "light", label: "光影" },
      ],
    }));
    this.sessions.set(sid, { drafts: new Map(), references });
    return sid;
  }
  async references(sid: string, query = "") {
    return {
      session_id: sid,
      references: this.cache(sid).references.filter((r) => r.title.includes(query)),
    };
  }
  async iterate(sid: string, request: VisualIterateRequest, key: string) {
    await this.faults.beforeIteration?.();
    const state = this.cache(sid);
    const prior = state.drafts.get(key);
    if (prior) return prior;
    if (request.baseRoundNo !== state.drafts.size || state.approval)
      throw new VisualUpstreamError("VERSION_CONFLICT");
    const tags =
      request.wantElements?.flatMap(
        (c) =>
          state.references
            .find((r) => r.ref_id === c.refId)
            ?.elements.filter((e) => e.id === c.elementId)
            .map((e) => e.label) ?? [],
      ) ?? [];
    const draft = {
      draft_id: randomUUID(),
      round_no: state.drafts.size + 1,
      element_tags: tags,
      seed: Number.parseInt(sha256(key).slice(0, 6), 16),
    };
    state.drafts.set(key, draft);
    return draft;
  }
  async preview(sid: string, id: string, kind: PreviewKind) {
    const state = this.cache(sid);
    const seed =
      kind === "reference"
        ? state.references.findIndex((r) => r.ref_id === id)
        : Array.from(state.drafts.values()).find((d) => d.draft_id === id)?.seed;
    if (seed === undefined || seed < 0) throw new VisualUpstreamError("CACHE_MISSING");
    return { bytes: render(seed, true), mime: "image/png" };
  }
  async approve(sid: string, request: Approval, key: string) {
    const state = this.cache(sid);
    const draft = Array.from(state.drafts.values()).find(
      (d) => d.round_no === request.expected_round_no,
    );
    if (!draft || !request.defer_cleanup || (state.approval && state.approval.key !== key))
      throw new VisualUpstreamError();
    if (!state.approval) {
      const final = render(draft.seed, false);
      const recipe = Buffer.from(
        JSON.stringify({
          width: 1920,
          height: 1080,
          round_no: draft.round_no,
          seed: draft.seed,
          model: "local-preview",
        }),
      );
      const receipt = {
        round_no: draft.round_no,
        final_sha256: sha256(final),
        recipe_sha256: sha256(recipe),
        cleanup_token: randomUUID(),
      };
      // Delete the unacknowledged transfer files even if this instance sees no more requests.
      const expiry = setTimeout(
        () => {
          if (state.approval?.receipt === receipt) delete state.approval;
        },
        30 * 60 * 1000,
      );
      expiry.unref();
      state.approval = { key, receipt, final, recipe, expiry };
    }
    return state.approval.receipt;
  }
  async download(sid: string, kind: "final" | "recipe") {
    const approval = this.cache(sid).approval;
    if (!approval || this.faults.downloadFailure === kind) throw new VisualUpstreamError();
    const bytes = Buffer.from(approval[kind]);
    return { bytes, digest: sha256(bytes) };
  }
  async commitCleanup(sid: string, token: string) {
    if (this.cleaned.get(sid) === sha256(token)) return;
    const approval = this.cache(sid).approval;
    if (!approval || approval.receipt.cleanup_token !== token) throw new VisualUpstreamError();
    if (this.faults.cleanupFailures && this.faults.cleanupFailures > 0) {
      this.faults.cleanupFailures--;
      throw new VisualUpstreamError("UPSTREAM_503");
    }
    clearTimeout(approval.expiry);
    this.cleaned.set(sid, sha256(token));
    this.sessions.delete(sid);
  }
}
