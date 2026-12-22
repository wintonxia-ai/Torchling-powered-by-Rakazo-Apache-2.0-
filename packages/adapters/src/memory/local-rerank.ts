import { cancelResponseBody, deadlineSignal, truncateUtf8, withAbort } from "@rakazo/core";
import type { LocalEmbedding } from "@rakazo/core/node/stage-a-boot";
import { containsMemoryCredential, isPinnedEntry } from "../../../memory/src/entry-policy.js";
import { localInference } from "../network/local-inference.js";
import { readBodyCapped } from "../web/web-ssrf.js";

function unit(row: unknown, index: number) {
  const item = row as { index?: unknown; embedding?: unknown };
  const v = item?.embedding;
  if (item?.index !== index || !Array.isArray(v) || v.length !== 512 || !v.every(Number.isFinite))
    throw Error();
  const length = Math.hypot(...v);
  if (!length || !Number.isFinite(length)) throw Error();
  return v.map((x) => x / length);
}

// Only reorder the exact same local hits. Any incomplete batch leaves even
// tie order unchanged. The response can never supply text, ids or paths.
export async function rerankLocal<
  T extends { passage: { text: string }; snippet: string; score: number },
>(local: LocalEmbedding, query: string, hits: T[], parent: AbortSignal): Promise<T[]> {
  if (
    hits.length < 2 ||
    parent.aborted ||
    containsMemoryCredential(query) ||
    hits.some((h) => isPinnedEntry(h.passage.text) || containsMemoryCredential(h.passage.text))
  )
    return hits;
  try {
    const signal = deadlineSignal(600, parent);
    const input = [truncateUtf8(query, 512), ...hits.map((h) => truncateUtf8(h.snippet, 384))];
    const response = await withAbort(
      localInference(
        local,
        "embeddings",
        local.token,
        signal,
        JSON.stringify({ model: local.model, input }),
      ),
      signal,
    );
    if (!response.ok) {
      cancelResponseBody(response);
      return hits;
    }
    const bytes = await readBodyCapped(response, 192 * 1024, signal);
    const { model, data } = JSON.parse(new TextDecoder().decode(bytes));
    if (model !== local.model || !Array.isArray(data) || data.length !== input.length) return hits;
    const vectors = data.map(unit);
    const scores = hits.map((hit, i) => {
      const cosine = vectors[0]!.reduce((sum, x, j) => sum + x * vectors[i + 1]![j]!, 0);
      // Both components are scaled to [0,1]. Stable sort preserves ties.
      return { hit, score: hit.score * 0.5 + (1 + cosine) * 0.25 };
    });
    return signal.aborted ? hits : scores.sort((a, b) => b.score - a.score).map((s) => s.hit);
  } catch {
    // Optional inference has a hard deadline and no retry or external fallback.
    return hits;
  }
}
