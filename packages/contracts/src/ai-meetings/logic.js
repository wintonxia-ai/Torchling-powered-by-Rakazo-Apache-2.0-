export function uniqueEvidence(list) {
  const seen = new Set();
  return list.filter((r) => {
    const key = JSON.stringify([
      r.sourceKind,
      r.sourceId,
      r.version,
      r.excerptSha256.toLowerCase(),
    ]);
    const origin = r.sourceSha256
      ? JSON.stringify([r.sourceSha256.toLowerCase(), r.sourceVersion ?? r.version])
      : key;
    const fresh = !seen.has(key) && !seen.has(origin);
    seen.add(key);
    seen.add(origin);
    return fresh;
  });
}
export function topicKey(s) {
  return s.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}
