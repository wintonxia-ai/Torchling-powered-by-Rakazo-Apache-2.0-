import { createHash } from "node:crypto";
import type { AdapterContext, MemorySnapshot, MemoryStore } from "@rakazo/adapter-kit";
import { MEMORY_ARCHIVE_PATH, MEMORY_INDEX_PATH } from "@rakazo/contracts";
import { byteLength, escapePromptData, truncateUtf8 } from "@rakazo/core";
import type { LocalEmbedding } from "@rakazo/core/node/stage-a-boot";
import { bestEffort } from "@rakazo/logging";
import { isPinnedEntry, rankMemoryPassages } from "../../../memory/src/entry-policy.js";
import { rerankLocal } from "./local-rerank.js";
import type { MemoryPromptDocument } from "./memory-context.prompt.js";
import {
  buildAgentMemoryPrompt,
  CLOSING,
  PREAMBLE,
  SCOPE_LABELS,
} from "./memory-context.prompt.js";
import { splitEndedEntries } from "./memory-expiry.js";
import { appendMemoryFact } from "./memory-tools.js";

/**
 * Renders the bot's and the Space's memory for a run, first moving entries whose end date has
 * passed to each one's archive.
 */
export async function loadAgentMemoryContext(
  memory: MemoryStore,
  botId: string,
  context: AdapterContext,
  options: MemoryContextOptions = {},
): Promise<string | undefined> {
  return (await loadLayeredAgentMemoryContext(memory, botId, context, options)).text;
}

type MemoryContextOptions = {
  today?: string;
  localEmbedding?: LocalEmbedding;
  maxBytes?: number;
  query?: string;
  maxShortTermDfRatio?: number;
  /** Pass the preceding turn's fingerprints for an exact delta, scoped to this conversation. */
  previousEntryHashes?: ReadonlySet<string>;
};

export interface LayeredMemoryPrompt {
  frozenHeadBlock: string;
  frozenRevisionHash: string;
  tailDeltaBlock?: string;
  recalledTopicBlock?: string;
  entryHashes: ReadonlySet<string>;
  text?: string;
}

export async function loadLayeredAgentMemoryContext(
  memory: MemoryStore & {
    memoryQuery?: (botId: string, context: AdapterContext) => Promise<string | undefined>;
  },
  botId: string,
  context: AdapterContext,
  options: MemoryContextOptions = {},
): Promise<LayeredMemoryPrompt> {
  const stored = await readStoredMemory(memory, botId, context);
  const { today } = options;
  if (today) {
    await Promise.all([
      bestEffort(
        "archive ended memory entries",
        archiveEndedEntries(memory, { scope: "bot", botId }, stored.bot, today, context),
      ),
      bestEffort(
        "archive ended shared memory entries",
        archiveEndedEntries(memory, { scope: "user" }, stored.user, today, context),
      ),
    ]);
  }
  const documents = promptDocuments(stored, today);
  // Existing run assembly passes a run id but no query. Only the local Markdown store
  // can resolve it. A missing task or a different provider still gets a bounded prompt.
  const query =
    options.query ??
    (documents.length && context.runId && memory.memoryQuery
      ? await bestEffort("load current memory query", memory.memoryQuery(botId, context))
      : undefined);
  const local = options.localEmbedding;
  const prepared = prepareMemory(documents, { ...options, query }, local ? 8 : 5);
  if (!("hits" in prepared)) return prepared;
  const ranked =
    local && query ? await rerankLocal(local, query, prepared.hits, context.signal) : prepared.hits;
  return renderMemory(prepared, ranked.slice(0, 5));
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

const RECALL_CHARS = 1200;
const DELTA_BYTES = 1536;
const HEAD_BYTES = 3072;

export function buildLayeredMemoryPrompt(
  input: readonly MemoryPromptDocument[],
  options: MemoryContextOptions = {},
): LayeredMemoryPrompt {
  const prepared = prepareMemory(input, options, 5);
  return "hits" in prepared ? renderMemory(prepared, prepared.hits) : prepared;
}

function prepareMemory(
  input: readonly MemoryPromptDocument[],
  options: MemoryContextOptions,
  limit: number,
) {
  const documents = input.filter((doc) => doc.path !== MEMORY_ARCHIVE_PATH);
  const maxBytes = Math.max(0, options.maxBytes ?? 8192);
  const entryHashes = new Set<string>();
  if (!documents.length || maxBytes < byteLength(PREAMBLE + CLOSING)) {
    return {
      frozenHeadBlock: "",
      frozenRevisionHash: sha256(""),
      entryHashes,
    } as LayeredMemoryPrompt;
  }
  // A content projection avoids a process-wide cache of private data. Revision numbers,
  // timestamps and byte counters never enter the frozen block, even after a cold start.
  const pins: Record<MemoryPromptDocument["scope"], string[]> = { bot: [], user: [] };
  const entries = [];
  for (const doc of documents) {
    const pinned: string[] = [];
    for (const line of doc.content.split(/\r?\n/)) {
      if (!line.trim()) continue;
      if (doc.path === MEMORY_INDEX_PATH && isPinnedEntry(line)) {
        pinned.push(escapePromptData(line));
        continue;
      }
      const hash = sha256(JSON.stringify([doc.scope, doc.path, line]));
      entryHashes.add(hash);
      entries.push({ doc, text: line, path: doc.path, hash });
    }
    if (pinned.length)
      pins[doc.scope].push(
        `## ${SCOPE_LABELS[doc.scope]}: ${MEMORY_INDEX_PATH} (pinned)\n${pinned.join("\n")}\n`,
      );
  }
  const budget = maxBytes - byteLength(CLOSING);
  const frozenHeadBlock = truncateUtf8(
    PREAMBLE + [...pins.bot.sort(), ...pins.user.sort()].join(""),
    Math.min(budget, HEAD_BYTES),
  );
  const remaining = budget - byteLength(frozenHeadBlock);
  const hits = options.query
    ? rankMemoryPassages(entries, options.query, {
        autoRecall: true,
        limit,
        maxShortTermDfRatio: options.maxShortTermDfRatio,
      })
    : [];
  return { options, entries, hits, remaining, maxBytes, entryHashes, frozenHeadBlock };
}

type Prepared = Exclude<ReturnType<typeof prepareMemory>, LayeredMemoryPrompt>;
function renderMemory(prepared: Prepared, hits: Prepared["hits"]): LayeredMemoryPrompt {
  const { options, entries, maxBytes, entryHashes, frozenHeadBlock } = prepared;
  let remaining = prepared.remaining;
  const recalled = new Set<string>();
  let recall = "";
  const closeRecall = "\n</memory_recall>";
  for (const { passage, snippet } of hits) {
    if (recalled.has(passage.hash)) continue;
    const heading = `${SCOPE_LABELS[passage.doc.scope]}: ${escapePromptData(passage.path)}`;
    const next = `${recall || "<memory_recall>"}\n- ${heading} — ${escapePromptData(snippet)}`;
    if ((next + closeRecall).length > RECALL_CHARS || byteLength(next + closeRecall) > remaining)
      continue;
    recall = next;
    recalled.add(passage.hash);
  }
  const recalledTopicBlock = recall ? recall + closeRecall : undefined;
  remaining -= byteLength(recalledTopicBlock ?? "");
  const changes = new Map<MemoryPromptDocument, string[]>();
  for (const entry of entries) {
    if (recalled.has(entry.hash) || options.previousEntryHashes?.has(entry.hash)) continue;
    const lines = changes.get(entry.doc) ?? [];
    lines.push(entry.text);
    changes.set(entry.doc, lines);
  }
  const deltaDocs = Array.from(changes, ([doc, lines]) => ({ ...doc, content: lines.join("\n") }));
  const openDelta = maxBytes >= 512 ? "<memory_delta>\n" : "";
  const closeDelta = openDelta ? "\n</memory_delta>\n" : "";
  const allowance = Math.min(DELTA_BYTES, remaining - byteLength(openDelta + closeDelta));
  const sections =
    allowance > 0 ? buildAgentMemoryPrompt(deltaDocs, allowance, true).text : undefined;
  const tailDeltaBlock = sections ? openDelta + sections + closeDelta : undefined;
  return {
    frozenHeadBlock,
    frozenRevisionHash: sha256(frozenHeadBlock),
    entryHashes,
    tailDeltaBlock,
    recalledTopicBlock,
    text: frozenHeadBlock + (tailDeltaBlock ?? "") + (recalledTopicBlock ?? "") + CLOSING,
  };
}

/**
 * The bot's own memory plus the Space's shared memory, in the shape the prompt builder reads.
 * Archives are never shown, and with `today` neither are entries that ended before it.
 */
export async function readAgentMemory(
  memory: MemoryStore,
  botId: string,
  context: AdapterContext,
  today?: string,
): Promise<MemoryPromptDocument[]> {
  return promptDocuments(await readStoredMemory(memory, botId, context), today);
}

type StoredDocument = MemorySnapshot["documents"][number];
type StoredMemory = { bot: StoredDocument[]; user: StoredDocument[] };

async function readStoredMemory(
  memory: MemoryStore,
  botId: string,
  context: AdapterContext,
): Promise<StoredMemory> {
  const [bot, user] = await Promise.all([
    memory.read({ scope: "bot", botId }, context),
    memory.read({ scope: "user" }, context),
  ]);
  return { bot: bot.documents, user: user.documents };
}

function promptDocuments(stored: StoredMemory, today?: string): MemoryPromptDocument[] {
  const shown = (documents: StoredDocument[], scope: MemoryPromptDocument["scope"]) =>
    documents
      .filter((document) => document.path !== MEMORY_ARCHIVE_PATH)
      .map((document) => ({
        ...document,
        scope,
        content: today ? splitEndedEntries(document.content, today).current : document.content,
      }));
  return [...shown(stored.bot, "bot"), ...shown(stored.user, "user")];
}

/**
 * Appends ended entries to the archive before taking them out of their documents, so a failure
 * between the saves repeats the move next run instead of losing them; the archive keeps one copy.
 */
async function archiveEndedEntries(
  memory: MemoryStore,
  owner: { scope: "bot"; botId: string } | { scope: "user" },
  documents: StoredDocument[],
  today: string,
  context: AdapterContext,
): Promise<void> {
  const moves = documents
    .filter((document) => document.path !== MEMORY_ARCHIVE_PATH)
    .map((document) => ({ document, ...splitEndedEntries(document.content, today) }))
    .filter((move) => move.ended.length);
  if (!moves.length) return;
  const archive = documents.find((document) => document.path === MEMORY_ARCHIVE_PATH);
  await memory.commit(
    {
      ...owner,
      path: MEMORY_ARCHIVE_PATH,
      content: moves.flatMap((move) => move.ended).reduce(appendMemoryFact, archive?.content ?? ""),
      expectedRevision: archive?.revision ?? 0,
    },
    context,
  );
  for (const { document, current } of moves) {
    await memory.commit(
      {
        ...owner,
        path: document.path,
        content: current,
        expectedRevision: document.revision,
      },
      context,
    );
  }
}
