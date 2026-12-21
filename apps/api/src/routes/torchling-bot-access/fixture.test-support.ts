import type { BotAccessDb, BotFileAccessRow, ProjectBotRow } from "./model.js";
import type { BotAccessStore } from "./store.js";

/**
 * A pure contract double for the store. Each statement is answered with rows the test set in
 * advance; the double never derives an authorization decision, a unique-key winner or a
 * de-duplication result. The conversation claim is modelled as two scripted response queues
 * (insert then select), so a test states exactly which call observes a conflict and which call
 * reads the winner. The SQL itself is covered by `sql.test.ts`.
 */
export type FixtureQuery = { sql: string; params: unknown[] };
type ScriptedRows = Record<string, unknown>[];

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export class BotAccessFixture implements BotAccessStore {
  /** The rows the projection statements return, set by the test. */
  projectBotsRows: ScriptedRows = [];
  projectBotRows: ScriptedRows = [];
  accessibleBotRows: ScriptedRows = [];
  fileAccessRows: ScriptedRows = [];
  /** One entry per conversation INSERT call; an empty list models the unique-key conflict. */
  readonly conversationInsertRows: ScriptedRows[] = [];
  /** One entry per conversation SELECT fallback call; an empty list models a revoked/absent row. */
  readonly conversationSelectRows: ScriptedRows[] = [];
  readonly queries: FixtureQuery[] = [];
  private insertCursor = 0;
  private selectCursor = 0;

  transaction<T>(work: (db: BotAccessDb) => Promise<T>): Promise<T> {
    const query = ((sql: string, params?: unknown[]) => this.run(sql, params)) as Query;
    return work({ query } as unknown as BotAccessDb);
  }

  private async run(
    sql: string,
    params: unknown[] = [],
  ): Promise<{ rows: Record<string, unknown>[] }> {
    this.queries.push({ sql, params });
    if (sql.includes("/* t52:project-bots */")) return this.reply(this.projectBotsRows);
    if (sql.includes("/* t52:project-bot */")) return this.reply(this.projectBotRows);
    if (sql.includes("/* t52:bot */")) return this.reply(this.accessibleBotRows);
    if (sql.includes("/* t52:conversation-insert */")) {
      return this.reply(this.conversationInsertRows[this.insertCursor++] ?? []);
    }
    if (sql.includes("/* t52:conversation-select */")) {
      return this.reply(this.conversationSelectRows[this.selectCursor++] ?? []);
    }
    if (sql.includes("/* t52:file-access */")) return this.reply(this.fileAccessRows);
    throw new Error(`unexpected statement: ${sql.slice(0, 80)}`);
  }

  private reply(list: ScriptedRows): { rows: Record<string, unknown>[] } {
    return { rows: list.map((row) => ({ ...row })) };
  }
}

/** A projected row as the projection statement returns it. */
export function projectBotRow(overrides: Partial<ProjectBotRow> = {}): ProjectBotRow {
  return {
    id: "bot-1",
    name: "Plan Bot",
    description: null,
    color: null,
    avatarSet: null,
    spaceId: "project-space",
    projectId: "project-space",
    conversationId: null,
    owner: false,
    admin: false,
    fileAccess: false,
    ...overrides,
  };
}

/** A granted, referenced file row. */
export function allowedFile(overrides: Partial<BotFileAccessRow> = {}): BotFileAccessRow {
  return {
    member: true,
    bot: true,
    granted: true,
    file: "11111111-1111-4111-8111-111111111111",
    name: "plan.md",
    bytes: 13,
    created_at: new Date("2026-01-02T03:04:05.000Z"),
    contents: Buffer.from("approved plan"),
    ...overrides,
  };
}

/** The one seed row the guard returns when nothing is authorized. */
export function deniedFile(overrides: Partial<BotFileAccessRow> = {}): BotFileAccessRow {
  return {
    member: true,
    bot: true,
    granted: false,
    file: null,
    name: null,
    bytes: null,
    created_at: null,
    contents: null,
    ...overrides,
  };
}
