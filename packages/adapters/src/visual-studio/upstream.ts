import { MockVisualStudioUpstream } from "./mock-upstream.js";
import { LiveVisualStudioUpstream } from "./upstream-client.js";

export function visualStudioConfig(source: Readonly<Record<string, string | undefined>>) {
  const mode = source.TORCHLING_VISUAL_STUDIO_MODE?.trim() || "off";
  if (!["off", "mock", "hybrid", "live"].includes(mode))
    throw new Error("Invalid TORCHLING_VISUAL_STUDIO_MODE");
  return {
    TORCHLING_VISUAL_STUDIO_MODE: mode,
    ...(mode === "live" || mode === "hybrid"
      ? {
          TORCHLING_VISUAL_STUDIO_URL: source.TORCHLING_VISUAL_STUDIO_URL,
          D6_COMFY_HMAC_KEY_ID:
            source.TORCHLING_VISUAL_STUDIO_HMAC_KEY_ID ?? source.D6_COMFY_HMAC_KEY_ID,
          D6_COMFY_HMAC_SECRET:
            source.TORCHLING_VISUAL_STUDIO_HMAC_SECRET ?? source.D6_COMFY_HMAC_SECRET,
        }
      : {}),
  };
}

export function createVisualStudioUpstream(env: Readonly<Record<string, string | undefined>> = {}) {
  switch (env.TORCHLING_VISUAL_STUDIO_MODE) {
    case "mock":
      return new MockVisualStudioUpstream();
    case "hybrid":
    case "live":
      if (
        !env.TORCHLING_VISUAL_STUDIO_URL?.trim() ||
        !env.D6_COMFY_HMAC_KEY_ID?.trim() ||
        !env.D6_COMFY_HMAC_SECRET?.trim()
      )
        return null;
      return new LiveVisualStudioUpstream(env);
    default:
      return null;
  }
}
