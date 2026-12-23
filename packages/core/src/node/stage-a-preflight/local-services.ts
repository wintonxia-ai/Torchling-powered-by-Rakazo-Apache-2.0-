// Shared by the release CLI and actual service entry points. Never parse a
// request-supplied URL or accept secret material inside the descriptor.
const catalog = {
  stt: {
    origin: "http://127.0.0.1:18181",
    model: "sensevoice-small-int8",
    version: "1",
    credential: "company-stt",
  },
  tts: {
    origin: "http://127.0.0.1:18183",
    model: "kokoro-zh",
    version: "1",
    credential: "company-tts",
  },
  embed: {
    origin: "http://127.0.0.1:18182",
    model: "bge-small-zh-v1.5",
    version: "1",
    credential: "MODEL_LOCAL_EMBED_TOKEN",
  },
} as const;

export type LocalVoice = Pick<typeof catalog, "stt"> & Partial<Pick<typeof catalog, "tts">>;
export type LocalEmbedding = typeof catalog.embed & { readonly token: string };

function sameService(value: unknown, expected: object) {
  return (
    !!value &&
    typeof value === "object" &&
    Object.keys(value).length === Object.keys(expected).length &&
    Object.entries(expected).every(
      ([k, v]) => Object.hasOwn(value, k) && Reflect.get(value, k) === v,
    )
  );
}

// Repeat the pin at dispatch, even if a caller bypassed TypeScript's literal types.
export function isLocalTarget(
  target: LocalVoice["stt"] | NonNullable<LocalVoice["tts"]> | LocalEmbedding,
) {
  return Object.values(catalog).some(
    ({ origin, model, version, credential }) =>
      target.origin === origin &&
      target.model === model &&
      target.version === version &&
      target.credential === credential,
  );
}

export function checkLocalServices(
  service: "api" | "worker",
  env: NodeJS.ProcessEnv,
  resources: Record<string, string>,
): { voice?: LocalVoice; sttToken?: string; embedding?: LocalEmbedding } {
  if (
    Object.keys(env).some(
      (k) =>
        /^MODEL_LOCAL_/i.test(k) &&
        k !== "MODEL_LOCAL_SERVICES" &&
        k !== "MODEL_LOCAL_EMBED_TOKEN" &&
        k !== "MODEL_LOCAL_STT_TOKEN",
    )
  )
    throw Error();
  const sttToken = env.MODEL_LOCAL_STT_TOKEN;
  if (
    sttToken !== undefined &&
    (service !== "api" ||
      !Object.hasOwn(resources, "MODEL_LOCAL_STT_TOKEN") ||
      !/^[a-f0-9]{64}$/.test(sttToken))
  )
    throw Error();
  const raw = env.MODEL_LOCAL_SERVICES;
  const token = env.MODEL_LOCAL_EMBED_TOKEN;
  if (raw === undefined && token === undefined && sttToken === undefined) return {};
  if (
    !raw ||
    raw.length > 1024 ||
    !Object.hasOwn(resources, "MODEL_LOCAL_SERVICES") ||
    env.NODE_ENV !== "production" ||
    env.TORCHLING_PRODUCTION_GOVERNANCE !== "1" ||
    !env.TORCHLING_COMPANY_WORKSPACE_ORG?.trim() ||
    !env.STAGE_A_PLAN_SIGNATURE ||
    !env.STAGE_A_PLAN_PUBLIC_KEY ||
    env.RAKAZO_LOOPBACK_HOST ||
    env.RAKAZO_PROXY_CONNECT_BY_HOSTNAME_HOSTS ||
    env.NODE_OPTIONS?.includes("--use-env-proxy") ||
    env.DEPLOYMENT_VOICE ||
    Object.keys(env).some((k) => /^(?:(?:https?|all)_proxy|node_use_env_proxy)$/i.test(k) && env[k])
  )
    throw Error();
  for (const k of [
    "MCP_ALLOW_PRIVATE_ENDPOINT",
    "RAKAZO_OPENAI_COMPAT_ALLOW_PUBLIC",
    "RAKAZO_OPENAI_COMPAT_PRIVATE_HOSTS",
  ]) {
    if (env[k] !== undefined && !Object.hasOwn(resources, k)) throw Error();
  }
  if (
    env.MCP_ALLOW_PRIVATE_ENDPOINT !== undefined &&
    !["false", "0"].includes(env.MCP_ALLOW_PRIVATE_ENDPOINT)
  )
    throw Error();
  const input = JSON.parse(raw);
  // These fixed descriptors have no whitespace inside keys or values. Also
  // reject duplicate keys and escapes rather than signing an ambiguous map.
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    JSON.stringify(input) !== raw.replace(/\s/g, "")
  )
    throw Error();
  const keys = Object.keys(input);
  if (
    service === "api" &&
    token === undefined &&
    keys.every((k) => k === "stt" || k === "tts") &&
    sameService(input.stt, catalog.stt) &&
    (!Object.hasOwn(input, "tts") || sameService(input.tts, catalog.tts))
  ) {
    return {
      ...(sttToken && { sttToken }),
      voice: { stt: catalog.stt, ...(input.tts && { tts: catalog.tts }) },
    };
  }
  if (
    service === "worker" &&
    keys.length === 1 &&
    sameService(input.embed, catalog.embed) &&
    Object.hasOwn(resources, "MODEL_LOCAL_EMBED_TOKEN") &&
    token &&
    /^[a-f0-9]{64}$/.test(token)
  ) {
    return { embedding: { ...catalog.embed, token } };
  }
  throw Error();
}
