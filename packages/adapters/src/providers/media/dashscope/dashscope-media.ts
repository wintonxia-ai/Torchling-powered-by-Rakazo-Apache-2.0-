import { setTimeout as wait } from "node:timers/promises";
import type {
  AdapterContext,
  MediaGenerationInput,
  MediaGenerationProvider,
  MediaVideoJob,
} from "@rakazo/adapter-kit";
import { MediaGenerationError } from "@rakazo/adapter-kit";
import { z } from "zod";
import type { DomesticOptions } from "../domestic-media-catalog.js";
import { domesticModels, domesticPrice } from "../domestic-media-catalog.js";
import { checkedPrompt, domesticApi, downloadDomestic, safeJobId } from "../domestic-media-http.js";

const task = z.object({
  output: z.object({
    task_id: z.string(),
    task_status: z.enum(["PENDING", "RUNNING", "SUCCEEDED", "FAILED", "CANCELED", "CANCELLED"]),
    video_url: z.string().optional(),
    served_model: z.string().optional(),
    results: z
      .array(z.object({ url: z.string().optional() }))
      .max(1)
      .optional(),
  }),
  usage: z
    .object({
      duration: z.number().optional(),
      video_duration: z.number().optional(),
      resolution: z.string().optional(),
      served_model: z.string().optional(),
    })
    .optional(),
});
function parseTask(value: unknown, id?: string) {
  const result = task.safeParse(value);
  if (
    !result.success ||
    safeJobId(result.data.output.task_id) !== (id ?? result.data.output.task_id)
  )
    throw new MediaGenerationError("provider_failure");
  return result.data;
}
function status(state: string) {
  if (state === "PENDING") return "queued";
  if (state === "RUNNING") return "running";
  if (state === "SUCCEEDED") return "completed";
  return "failed";
}
const syncImage = z.object({
  output: z.object({
    choices: z
      .array(
        z.object({
          message: z.object({ content: z.array(z.object({ image: z.string() })).length(1) }),
        }),
      )
      .length(1),
  }),
});
const compatible = z.object({ data: z.array(z.object({ url: z.string() })).length(1) });

export class DashScopeMediaProvider implements MediaGenerationProvider {
  readonly id = "dashscope";
  readonly capabilities = { images: true, video: true, offline: false };
  readonly prices = { imageMicros: 0, videoMicros: 0 };
  readonly models;
  readonly priceCny;
  constructor(private readonly options: DomesticOptions) {
    this.models = domesticModels(this.id, options);
    this.priceCny = this.models.priceCny;
  }
  private api(path: string, ctx: AdapterContext, body?: unknown, asyncJob = false) {
    return domesticApi(this.id, this.options.apiKey, path, ctx, body, asyncJob);
  }
  private async poll(id: string, ctx: AdapterContext) {
    return parseTask(await this.api("/api/v1/tasks/" + safeJobId(id), ctx), id);
  }
  async generateImage(input: MediaGenerationInput, ctx: AdapterContext) {
    const prompt = checkedPrompt(input);
    const { id: model, sku, quote } = this.models.image;
    const size = quote.specification;
    ctx = { ...ctx, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(180000)]) };
    let url: string | undefined;
    if (sku === "qwen-image-3.0-pro") {
      const result = compatible.safeParse(
        await this.api("/compatible-mode/v1/images/generations", ctx, {
          model,
          prompt,
          n: 1,
          size,
          response_format: "url",
        }),
      );
      if (result.success) url = result.data.data[0]?.url;
    } else if (sku === "wan2.6-t2i") {
      const result = syncImage.safeParse(
        await this.api("/api/v1/services/aigc/multimodal-generation/generation", ctx, {
          model,
          input: { messages: [{ role: "user", content: [{ text: prompt }] }] },
          parameters: { n: 1, size: size.replace("x", "*"), prompt_extend: false },
        }),
      );
      if (result.success) url = result.data.output.choices[0]?.message.content[0]?.image;
    } else {
      let result = parseTask(
        await this.api(
          "/api/v1/services/aigc/text2image/image-synthesis",
          ctx,
          {
            model,
            input: { prompt },
            parameters: { size: size.replace("x", "*"), n: 1, prompt_extend: false },
          },
          true,
        ),
      );
      for (let attempt = 0; attempt < 90; attempt++) {
        const state = status(result.output.task_status);
        if (state === "failed") throw new MediaGenerationError("provider_failure");
        if (state === "completed") {
          url = result.output.results?.[0]?.url;
          break;
        }
        if (attempt > 0) await wait(2000, undefined, { signal: ctx.signal });
        result = await this.poll(result.output.task_id, ctx);
      }
    }
    if (!url) throw new MediaGenerationError("provider_failure");
    return downloadDomestic(this.id, url, ctx, quote);
  }
  async generateVideo(input: MediaGenerationInput, ctx: AdapterContext): Promise<MediaVideoJob> {
    const result = parseTask(
      await this.api(
        "/api/v1/services/aigc/video-generation/video-synthesis",
        ctx,
        {
          model: this.models.video.id,
          input: { prompt: checkedPrompt(input) },
          parameters: {
            resolution: "720P",
            duration: 4,
            ratio: "16:9",
            audio: false,
            prompt_extend: false,
          },
        },
        true,
      ),
    );
    return this.videoResult(result, ctx);
  }
  async pollVideo(id: string, ctx: AdapterContext) {
    return this.videoResult(await this.poll(id, ctx), ctx);
  }
  private async videoResult(
    { output, usage }: z.infer<typeof task>,
    ctx: AdapterContext,
  ): Promise<MediaVideoJob> {
    const id = output.task_id;
    const state = status(output.task_status);
    if (state !== "completed") return { id, status: state };
    const served = output.served_model ?? usage?.served_model ?? this.models.video.sku;
    const receipt = domesticPrice(this.id, "video", served);
    if (
      [usage?.duration, usage?.video_duration].some((n) => n !== undefined && n !== 4) ||
      (usage?.resolution ?? "720P").toUpperCase() !== "720P" ||
      receipt.microsCny > this.priceCny.video.microsCny
    )
      throw new MediaGenerationError("provider_failure");
    return {
      id,
      status: state,
      output: await downloadDomestic(this.id, output.video_url ?? "", ctx, receipt),
    };
  }
}
