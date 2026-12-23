import type { AdapterContext } from "./types.js";

export type MediaGenerationInput = { prompt: string };
/** Native, versioned amounts in integer millionths of a yuan. */
export interface MediaCnyReceipt {
  provider: string;
  sku: string;
  quantity: number;
  unit: "image" | "second" | "video_token";
  rate: number;
  version: string;
  source: string;
  estimated: boolean;
  microsCny: number;
  specification: string;
}

export type GeneratedMedia = {
  receipt?: MediaCnyReceipt;
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "video/mp4";
  /** What the provider reported this generation cost, in micro-dollars, when it reports one. */
  costMicros?: number;
};
export type MediaVideoJob =
  | { id: string; status: "queued" | "running"; progress?: number }
  | { id: string; status: "completed"; output: GeneratedMedia }
  | { id: string; status: "failed"; notBilled?: boolean };
export interface MediaGenerationProvider {
  readonly id: string;
  readonly capabilities: { images: boolean; video: boolean; offline: boolean };
  /**
   * The most one image and one video clip, as this provider requests them, cost in micro-dollars.
   * Checked against the organization's media balance before submitting, and charged when the
   * provider does not report the actual cost.
   */
  readonly prices: { imageMicros: number; videoMicros: number };
  /** Which of `prices` are the model's published price; the others stand in for a model it does not list. */
  readonly pricesListed?: { image: boolean; video: boolean };
  /** Prices and limits are determined by the authorized connection, never by tool arguments. */
  readonly priceCny?: Partial<Record<"image" | "video", MediaCnyReceipt>>;
  readonly premiumVideo?: boolean;
  readonly supportsFourSecond720p?: boolean;
  generateImage(input: MediaGenerationInput, context: AdapterContext): Promise<GeneratedMedia>;
  generateVideo(input: MediaGenerationInput, context: AdapterContext): Promise<MediaVideoJob>;
  pollVideo(id: string, context: AdapterContext): Promise<MediaVideoJob>;
}
export type MediaGenerationErrorCode =
  | "invalid_input"
  | "unsupported"
  | "authentication"
  | "rate_limit"
  | "provider_failure"
  | "output_limit";
export class MediaGenerationError extends Error {
  constructor(
    public readonly code: MediaGenerationErrorCode,
    public readonly notBilled = false,
  ) {
    super(`Media generation: ${code}`);
    this.name = "MediaGenerationError";
  }
}
