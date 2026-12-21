export function isPinnedEntry(line: string): boolean;
export function containsMemoryCredential(text: string): boolean;
export function partitionMemory(
  content: string,
  maxBytes: number,
): { active: string; archived: string };

export function rankMemoryPassages<T extends { text: string; path: string }>(
  passages: readonly T[],
  query: string,
  options?: { limit?: number; autoRecall?: boolean; maxShortTermDfRatio?: number },
): Array<{ passage: T; snippet: string; score: number }>;
