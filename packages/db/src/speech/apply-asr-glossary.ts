export type AsrGlossaryEntry = {
  kind: "misheard" | "pin";
  wrong_text: string;
  correct_text: string;
};

export function defaultAsrGlossary(): AsrGlossaryEntry[] {
  return [
    { kind: "misheard", wrong_text: "巨灵", correct_text: "炬灵" },
    { kind: "misheard", wrong_text: "聚灵", correct_text: "炬灵" },
    { kind: "misheard", wrong_text: "燕盛", correct_text: "焱盛" },
    { kind: "misheard", wrong_text: "岩盛", correct_text: "焱盛" },
    { kind: "misheard", wrong_text: "内克萨斯", correct_text: "NexusOne" },
    { kind: "pin", wrong_text: "NexusOne", correct_text: "NexusOne" },
  ];
}

type Node = { children: Map<string, Node>; to?: string };
const word = (c: string | undefined) => !!c && /[\p{Script=Latin}\p{N}_]/u.test(c);

/** Longest literal at each position, first entry wins ties. Pins also
 * protect the canonical spelling. Never match against generated output. */
export function applyAsrGlossary(transcript: string, entries: readonly AsrGlossaryEntry[]) {
  const root: Node = { children: new Map() };
  function insert(from: string, to: string) {
    if (!from.trim() || !to.trim()) return;
    let node = root;
    for (const c of from) {
      const key = c.toLowerCase();
      let next = node.children.get(key);
      if (!next) {
        next = { children: new Map() };
        node.children.set(key, next);
      }
      node = next;
    }
    node.to ??= to;
  }
  for (const entry of entries) {
    insert(entry.wrong_text, entry.correct_text);
    if (entry.kind === "pin") insert(entry.correct_text, entry.correct_text);
  }
  const chars = Array.from(transcript);
  const replacements: { from: string; to: string }[] = [];
  let text = "";
  for (let i = 0; i < chars.length; ) {
    let match: { end: number; to: string } | undefined;
    let node: Node | undefined = root;
    if (!word(chars[i - 1]) || !word(chars[i])) {
      for (let j = i; j < chars.length; j++) {
        node = node.children.get(chars[j]!.toLowerCase());
        if (!node) break;
        if (node.to && !(word(chars[j]) && word(chars[j + 1]))) {
          match = { end: j + 1, to: node.to };
        }
      }
    }
    if (!match) {
      text += chars[i++];
      continue;
    }
    const from = chars.slice(i, match.end).join("");
    if (from !== match.to) replacements.push({ from, to: match.to });
    text += match.to;
    i = match.end;
  }
  return { text, replacements };
}
