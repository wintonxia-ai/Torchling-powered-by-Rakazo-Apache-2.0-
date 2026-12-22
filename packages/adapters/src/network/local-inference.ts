import { cancelResponseBody } from "@rakazo/core";
import type { LocalEmbedding, LocalVoice } from "@rakazo/core/node/stage-a-boot";
import { isLocalTarget } from "@rakazo/core/node/stage-a-boot";
import { Agent } from "undici";
import { dispatcherFetch } from "./undici-fetch.js";

const direct = new Agent({ connect: { family: 4 } });
type Service = NonNullable<LocalVoice[keyof LocalVoice]> | LocalEmbedding;
type Route = "models" | "audio/transcriptions" | "audio/voices" | "audio/speech" | "embeddings";

// Construct the entire request here. No arbitrary href, method, header,
// query, proxy dispatcher or redirect target crosses this boundary.
export async function localInference(
  service: Service,
  route: Route,
  token: string | undefined,
  signal: AbortSignal,
  body?: string | FormData,
  send = dispatcherFetch,
) {
  const allowed =
    service.credential === "company-stt"
      ? ["models", "audio/transcriptions"]
      : service.credential === "company-tts"
        ? ["models", "audio/voices", "audio/speech"]
        : ["embeddings"];
  const get = route === "models" || route === "audio/voices";
  if (
    !isLocalTarget(service) ||
    !token ||
    !/^[a-f0-9]{64}$/.test(token) ||
    !allowed.includes(route) ||
    get !== (body === undefined)
  )
    throw Error("Invalid local inference request");
  const init = {
    dispatcher: direct,
    method: get ? "GET" : "POST",
    redirect: "error" as const,
    signal,
    body,
    headers: {
      authorization: `Bearer ${token}`,
      ...(typeof body === "string" && { "content-type": "application/json" }),
    },
  };
  const res = await send(`${service.origin}/v1/${route}`, init);
  if (
    (res.status >= 300 && res.status < 400) ||
    (res.ok &&
      (res.headers.get("x-local-model") !== service.model ||
        res.headers.get("x-local-version") !== service.version))
  ) {
    cancelResponseBody(res);
    throw Error("Invalid local inference response");
  }
  return res;
}
