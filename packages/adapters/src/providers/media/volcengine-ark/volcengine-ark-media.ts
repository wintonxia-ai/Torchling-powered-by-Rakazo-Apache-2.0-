import type {
  AdapterContext,
  MediaGenerationInput,
  MediaGenerationProvider,
  MediaVideoJob,
} from "@rakazo/adapter-kit";
import { MediaGenerationError } from "@rakazo/adapter-kit";
import { z } from "zod";
import type { DomesticOptions } from "../domestic-media-catalog.js";
import { domesticModels, domesticPrice, PREMIUM_VIDEO } from "../domestic-media-catalog.js";
import { checkedPrompt, domesticApi, downloadDomestic, safeJobId } from "../domestic-media-http.js";

const tasks = "/api/v3/contents/generations/tasks";
const image = z.object({ data: z.array(z.object({ url: z.string() })).length(1) });
const job = z.object({
  id: z.string(),
  status: z.enum(["queued", "running", "succeeded", "failed", "cancelled", "expired"]).optional(),
  resolution: z.string().optional(),
  duration: z.number().optional(),
  ratio: z.string().optional(),
  framespersecond: z.number().optional(),
  content: z.object({ video_url: z.string().optional() }).nullish(),
  usage: z.object({ completion_tokens: z.number().int().nonnegative() }).nullish(),
});
export class VolcengineArkMediaProvider implements MediaGenerationProvider {
  readonly id = "volcengine-ark";
  readonly capabilities = { images: true, video: true, offline: false };
  readonly prices = { imageMicros: 0, videoMicros: 0 };
  readonly models;
  readonly priceCny;
  readonly premiumVideo;
  constructor(private readonly options: DomesticOptions) {
    this.models = domesticModels(this.id, options);
    this.priceCny = this.models.priceCny;
    this.premiumVideo = this.models.video.sku === PREMIUM_VIDEO;
  }
  async generateImage(input: MediaGenerationInput, ctx: AdapterContext) {
    const { id: model, quote } = this.models.image;
    const result = image.safeParse(
      await domesticApi(this.id, this.options.apiKey, "/api/v3/images/generations", ctx, {
        model,
        prompt: checkedPrompt(input),
        size: quote.specification,
        response_format: "url",
        watermark: true,
      }),
    );
    if (!result.success) throw new MediaGenerationError("provider_failure");
    return downloadDomestic(this.id, result.data.data[0]!.url, ctx, quote);
  }
  private authorize() {
    if (this.premiumVideo && this.options.allowPremiumVideo !== true)
      throw new MediaGenerationError("unsupported");
  }
  async generateVideo(input: MediaGenerationInput, ctx: AdapterContext): Promise<MediaVideoJob> {
    this.authorize();
    const result = job.safeParse(
      await domesticApi(this.id, this.options.apiKey, tasks, ctx, {
        model: this.models.video.id,
        content: [{ type: "text", text: checkedPrompt(input) }],
        duration: 4,
        resolution: "720p",
        ratio: "16:9",
        generate_audio: false,
      }),
    );
    if (!result.success) throw new MediaGenerationError("provider_failure");
    return { id: safeJobId(result.data.id), status: "queued" };
  }
  async pollVideo(id: string, ctx: AdapterContext): Promise<MediaVideoJob> {
    this.authorize();
    const result = job.safeParse(
      await domesticApi(this.id, this.options.apiKey, tasks + "/" + safeJobId(id), ctx),
    );
    if (!result.success || result.data.id !== id || !result.data.status)
      throw new MediaGenerationError("provider_failure");
    const { status, usage, content, duration, resolution, ratio, framespersecond } = result.data;
    if (status === "running" || status === "queued") return { id, status };
    if (status !== "succeeded")
      return { id, status: "failed", notBilled: !usage?.completion_tokens };
    if (
      !usage?.completion_tokens ||
      (duration ?? 4) !== 4 ||
      (resolution ?? "720p").toLowerCase() !== "720p" ||
      (ratio ?? "16:9") !== "16:9" ||
      (framespersecond ?? 24) !== 24
    )
      throw new MediaGenerationError("provider_failure");
    const receipt = domesticPrice(
      this.id,
      "video",
      this.models.video.sku,
      undefined,
      usage.completion_tokens,
    );
    return {
      id,
      status: "completed",
      output: await downloadDomestic(this.id, content?.video_url ?? "", ctx, receipt),
    };
  }
}
