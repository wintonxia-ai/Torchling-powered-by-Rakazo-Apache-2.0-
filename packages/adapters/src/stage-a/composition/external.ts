import { createHash, randomUUID } from "node:crypto";
import type {
  ExternalClaims,
  ExternalMessage,
  StructuredDraft,
  TaskPolicy,
} from "@rakazo/contracts/external-ai-org";
import {
  allowedTarget,
  draftJsonSchemas,
  draftScopes,
  ExternalError,
  filterConfidential,
  structuredDraft,
} from "@rakazo/contracts/external-ai-org";
import { readBoundedResponseBytes } from "@rakazo/core";
import { z } from "zod";
import { externalInstructions } from "./external.prompt.js";
import { strictOutput, strictRuntime } from "./runtime.js";

export { strictOutput, strictRuntime } from "./runtime.js";

export type Completion = (
  input: unknown,
  temperature: number,
  signal: AbortSignal,
  images?: string[],
) => Promise<{ value: unknown; tokens: number }>;
export function jsonCompletion(
  endpoint: string,
  model: string,
  token: string,
  instructions = externalInstructions,
): Completion {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.username || url.password)
    throw Error("Invalid completion endpoint");
  return async (input, temperature, signal, images = []) => {
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        temperature,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: instructions },
          {
            role: "user",
            content: images.length
              ? [
                  { type: "text", text: JSON.stringify(input) },
                  ...images.map((url) => ({ type: "image_url", image_url: { url } })),
                ]
              : JSON.stringify(input),
          },
        ],
      }),
    });
    if (!response.ok) throw new ExternalError(502, "MODEL_UNAVAILABLE");
    const bytes = await readBoundedResponseBytes(response, {
      maxBytes: 524288,
      tooLargeMessage: "Model response too large",
      read: (op) => op(),
    });
    const result = z
      .object({
        choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
        usage: z.object({ total_tokens: z.int().nonnegative() }),
      })
      .parse(JSON.parse(new TextDecoder().decode(bytes)));
    const content = result.choices[0]?.message.content ?? "";
    let value: unknown;
    try {
      value = JSON.parse(content);
    } catch {
      value = null;
    }
    return { value, tokens: result.usage.total_tokens };
  };
}

function checkDraft(d: StructuredDraft, claims: ExternalClaims, msg: ExternalMessage) {
  const target = d.targetResourceId,
    project = msg.pageContext?.projectId;
  if (
    !claims.scope.includes(draftScopes[d.schemaId]) ||
    claims.role === "enterprise_readonly" ||
    (!allowedTarget(claims, target) &&
      !(
        project &&
        claims.role !== "station_ops_admin" &&
        claims.allowed_objects.projectIds?.includes(project) &&
        target.startsWith(project + ":")
      )) ||
    (d.schemaId === "nx.microgrid_control.v1" &&
      !claims.allowed_objects.stationIds?.includes(d.payload.stationId)) ||
    (msg.pageContext?.resourceVersion !== undefined &&
      msg.pageContext.resourceVersion !== d.baseVersion)
  )
    throw new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
  const digest = createHash("sha256").update(JSON.stringify(d.payload)).digest("hex");
  if (digest !== d.payloadSha256) throw new ExternalError(400, "SCHEMA_VALIDATION_FAILED");
}
function stamp(raw: unknown) {
  if (!raw || typeof raw !== "object" || !("draft" in raw)) return raw;
  const d = raw.draft;
  if (!d || typeof d !== "object" || !("payload" in d) || "payloadSha256" in d) return raw;
  const preview = structuredDraft.parse({
    draftId: randomUUID(),
    applyMode: "memory_preview_only",
    ...d,
    payloadSha256: "0".repeat(64),
  });
  return {
    ...raw,
    draft: {
      ...preview,
      payloadSha256: createHash("sha256").update(JSON.stringify(preview.payload)).digest("hex"),
    },
  };
}
export async function runStrictTurn(input: {
  claims: ExternalClaims;
  policy: TaskPolicy;
  procedures: string[];
  message: ExternalMessage;
  registered: string[];
  images?: string[];
  nextNode?: string;
  read: () => Promise<unknown>;
  complete: Completion;
  signal: AbortSignal;
}) {
  const { claims, policy, procedures, message, registered, nextNode, read, complete, signal } =
    input;
  const mode = strictRuntime(policy, registered, procedures);
  let tokens = 0;
  const reject = () => ({
    output: strictOutput(
      { text: policy.outOfScopeReply, outOfScope: true, verified: false },
      policy,
      claims.role,
    ),
    tokens,
  });
  if (!mode.enabled || (message.read && !mode.tools.includes(message.read.toolId))) return reject();
  const schemas =
    claims.role === "enterprise_readonly"
      ? {}
      : Object.fromEntries(
          Object.entries(draftScopes)
            .filter(([, scope]) => claims.scope.includes(scope))
            .map(([id]) => [id, draftJsonSchemas[id]]),
        );
  const data = {
    procedures,
    text: message.text,
    pageContext: message.pageContext,
    attachments: message.attachments?.filter((x) => x.kind === "document_chunks"),
    nextNode: claims.role === "enterprise_readonly" ? undefined : nextNode,
    schemas,
  };
  if (JSON.stringify(filterConfidential(data, claims.role)) !== JSON.stringify(data))
    return reject();
  try {
    mode.modelData(data);
  } catch {
    return reject();
  }
  const evidence = message.read ? await read() : undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    const result = await complete(
      mode.modelData({ ...data, evidence, repair: attempt === 1 }),
      mode.limits.exploration / 10,
      signal,
      input.images,
    );
    tokens += result.tokens;
    signal.throwIfAborted();
    try {
      const output = strictOutput(stamp(result.value), policy, claims.role);
      if (output.nodeId && output.nodeId !== nextNode) return reject();
      if (output.draft) checkDraft(output.draft, claims, message);
      return { output, tokens };
    } catch (error) {
      if (error instanceof ExternalError && error.status === 403) return reject();
      if (attempt === 1) throw new ExternalError(400, "SCHEMA_VALIDATION_FAILED");
    }
  }
  throw new ExternalError(400, "SCHEMA_VALIDATION_FAILED");
}
export { requestWorkDecision } from "../../runs/tools/run-tools-work-decision.js";
export * from "../external-gates/keys.js";
export * from "../external-gates/microgrid-tools.js";
export { externalReviewInstructions } from "./external.prompt.js";
export * from "./external-https.js";
export { runExternalReviews } from "./external-reviews.js";
