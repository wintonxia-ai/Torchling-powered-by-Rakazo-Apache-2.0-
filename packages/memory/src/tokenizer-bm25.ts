/** Passage frequency is measured over entries, even when they share a single Markdown file. */
export interface MemoryPassage {
  text: string;
  path: string;
}

export interface Bm25SearchOptions {
  limit?: number;
  autoRecall?: boolean;
  maxShortTermDfRatio?: number;
}

const STOP = new Set(
  "the and for with from that this are was how what can our your you is to a an of in on please 的是 我们 你们 他们 这个 那个 什么 如何 怎么 请问 一下 是否 可以 需要 进行 关于 哪些 以及 一个 已经 还是 时候".split(
    " ",
  ),
);
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD = /[\p{L}\p{N}]/u;
const K1 = 1.2;
const B = 0.75;

/** Retain offsets in the original string: normalization can change the length of a token. */
function* tokens(text: string) {
  let previous = "";
  let word = "";
  let offset = 0;
  for (const char of text) {
    const cjk = CJK.test(char);
    const latin = !cjk && WORD.test(char);
    if (word && !latin) {
      yield { term: word.normalize("NFKC").toLowerCase(), start: offset - word.length };
      word = "";
    }
    if (latin) word += char;
    if (cjk && previous) yield { term: previous + char, start: offset - previous.length };
    previous = cjk ? char : "";
    offset += char.length;
  }
  if (word) yield { term: word.normalize("NFKC").toLowerCase(), start: offset - word.length };
}

export function tokenizeMemory(text: string): string[] {
  return Array.from(tokens(text), ({ term }) => term).filter((term) => !STOP.has(term));
}

function stats(text: string, wanted: Set<string>) {
  // Only retain postings for query terms. Document length still counts all non-stop terms.
  const matches = new Map<string, { count: number; start: number }>();
  let length = 0;
  for (const { term, start } of tokens(text)) {
    if (STOP.has(term)) continue;
    length++;
    if (!wanted.has(term)) continue;
    const match = matches.get(term);
    if (match) match.count++;
    else matches.set(term, { count: 1, start });
  }
  return { matches, length };
}

export function passageSnippet(text: string, offset: number, width = 160): string {
  let start = Math.max(0, offset - Math.floor(width / 3));
  let end = Math.min(text.length, start + width);
  if (start > 0 && /[\uDC00-\uDFFF]/.test(text.charAt(start))) start--;
  if (end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}

export function rankMemoryPassages<T extends MemoryPassage>(
  passages: readonly T[],
  query: string,
  options: Bm25SearchOptions = {},
) {
  const terms = new Set(tokenizeMemory(query));
  if (!terms.size || !passages.length) return [];
  const frequencies = new Map<string, number>();
  let total = 0;
  const candidates = [];
  for (const passage of passages) {
    const { length, matches } = stats(passage.text, terms);
    total += length;
    if (!matches.size) continue;
    candidates.push({ passage, matches, length });
    for (const term of matches.keys()) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
  }
  if (!candidates.length) return [];
  const n = passages.length;
  const average = total / n;
  const ranked = [];
  for (const { passage, matches, length } of candidates) {
    const norm = K1 * (1 - B + (B * length) / average);
    let score = 0;
    let peak = 0;
    let offset = 0;
    for (const [term, { count, start }] of matches) {
      const df = frequencies.get(term)!;
      // A single discriminating bigram is sufficient, even with many absolute occurrences.
      if (
        options.autoRecall &&
        matches.size === 1 &&
        CJK.test(term) &&
        df / n > (options.maxShortTermDfRatio ?? 0.15)
      )
        continue;
      const idf = Math.log1p((n - df + 0.5) / (df + 0.5));
      const weight = (idf * count * (K1 + 1)) / (count + norm);
      score += weight;
      if (weight > peak) {
        peak = weight;
        offset = start;
      }
    }
    if (!score) continue;
    ranked.push({
      passage,
      matchedTerms: [...matches.keys()],
      queryCoverage: matches.size / terms.size,
      // Monotone saturation preserves BM25 ordering without making every top hit 1.
      score: score / (score + 1),
      snippet: passageSnippet(passage.text, offset),
    });
  }
  return ranked.sort((a, b) => b.score - a.score).slice(0, options.limit);
}
