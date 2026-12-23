import { cancelResponseBody, deadlineSignal } from "@rakazo/core";
import type { LocalEmbedding, LocalVoice } from "@rakazo/core/node/stage-a-boot";
import { isLocalTarget } from "@rakazo/core/node/stage-a-boot";
import { Agent } from "undici";
import { readBodyCapped } from "../web/web-ssrf.js";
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

// The unauthenticated readiness request never carries a credential. A 200 alone
// cannot prove that the protected model is usable by this deployment.
export async function probeLocalService(service: Service, token?: string, send = dispatcherFetch) {
  const signal = deadlineSignal(1500);
  if (!isLocalTarget(service)) return "offline" as const;
  try {
    const init = { dispatcher: direct, method: "GET", redirect: "error" as const, signal };
    const ready = await send(`${service.origin}/readyz`, init);
    cancelResponseBody(ready);
    if (!ready.ok) return "offline" as const;
  } catch {
    return "offline" as const;
  }
  if (!token) return "reachable" as const;
  try {
    const embed = service.credential === "MODEL_LOCAL_EMBED_TOKEN";
    const res = await localInference(
      service,
      embed ? "embeddings" : "models",
      token,
      signal,
      embed ? JSON.stringify({ model: service.model, input: ["服务验证", "本机检索"] }) : undefined,
      send,
    );
    if (!res.ok) {
      cancelResponseBody(res);
      return "reachable" as const;
    }
    const body = JSON.parse(new TextDecoder().decode(await readBodyCapped(res, 65536, signal)));
    const valid = embed
      ? body.model === service.model &&
        Array.isArray(body.data) &&
        body.data.length === 2 &&
        body.data.every(
          (row: { index: number; embedding: number[] }, i: number) =>
            row.index === i &&
            Array.isArray(row.embedding) &&
            row.embedding.length === 512 &&
            row.embedding.every(Number.isFinite) &&
            Math.hypot(...row.embedding) > 0,
        )
      : body.data?.[0]?.id === service.model;
    return valid ? ("verified" as const) : ("reachable" as const);
  } catch {
    return "reachable" as const;
  }
}
