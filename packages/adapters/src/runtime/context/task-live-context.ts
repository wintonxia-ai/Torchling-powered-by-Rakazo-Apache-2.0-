import { redactOutput } from "@rakazo/contracts/node/stream-dlp";
import { byteLength, escapePromptData, ONCE_ROUTINE_CRON, truncateUtf8 } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  ciphertextKeyId,
  companyWorkspaceOrg,
  contentEncryptionOf,
  decryptText,
  Prisma,
} from "@rakazo/db";
import {
  TASKS_CLOSING,
  TASKS_CUT_HINT,
  TASKS_PREAMBLE,
  taskCounts,
} from "../../runs/assembly/run-instructions.prompt.js";

const MAX_BYTES = 4 * 1024;
const MAX_ITEMS = 40;
const SEPARATOR = " — ";
const CUT = "…";

type TaskOwner = { botId: string; userId: string; spaceId: string };
type Scope = TaskOwner & { org: string };
type TaskRow = {
  source: "quick_work" | "work_orders";
  id: string;
  title: string;
  notes: string | null;
  status: "open" | "returned" | "parked";
  updatedAt: Date;
  total: number;
};

type Sweep = { staleAt: Date; limit: number };
type View = "turn" | "catalog" | Sweep;

// Only call in a fresh transaction or under the check-in's read-only savepoint.
async function bindTasks(tx: Prisma.TransactionClient, s: Scope, sweep: boolean) {
  if (!s.userId || !s.spaceId || !s.botId || !s.org) return false;
  await tx.$executeRaw`SET LOCAL ROLE rakazo_app`;
  await tx.$queryRaw`SELECT set_config('app.org_id',${s.org},true),
    set_config('app.space_id',${s.spaceId},true),set_config('app.user_id',${s.userId},true),
    set_config('app.rls_bypass','off',true),set_config('app.exec_bot_id','',true)`;
  // A space policy alone does not establish who may read an order. Require
  // a live owner, membership and FORCE RLS even on partially upgraded sites.
  const [actor] = await tx.$queryRaw<{ allowed: boolean }[]>`
    SELECT true AS allowed FROM public.bots b
    JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=${s.org}
    JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."organizationId"=s."organizationId"
      AND sm."userId"=b."userId" AND sm.role IN ('owner','member')
    JOIN public.member m ON m."organizationId"=sm."organizationId" AND m."userId"=sm."userId"
      AND m.role IN ('owner','admin','member')
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    WHERE b.id=${s.botId} AND b."spaceId"=${s.spaceId} AND b."userId"=${s.userId}
      AND b."archivedAt" IS NULL AND (NOT ${sweep} OR b."dailyCheckIns")
      AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
      AND EXISTS (SELECT FROM torchling_governance.visible_workspaces(${s.org},${s.userId}) v WHERE v.id=s.id)
      AND current_user='rakazo_app' AND current_setting('app.rls_bypass')='off'
      AND (SELECT count(*) FROM pg_catalog.pg_class c
        WHERE c.oid IN ('torchling_planner.quick_work'::regclass,
          'torchling_governance.work_orders'::regclass,'torchling_governance.a_w5_work_extensions'::regclass)
        AND c.relforcerowsecurity AND pg_catalog.row_security_active(c.oid))=3`;
  return actor?.allowed === true;
}

function quickScope(s: Scope) {
  return Prisma.sql`q.org=${s.org} AND q.space_id=${s.spaceId} AND q.bot_id=${s.botId}
    AND ${s.userId} IN (q.creator_id,q.assignee_id,q.reviewer_id) AND q.state IN ('open','returned')`;
}

// Like the original check-in, an active one-shot or one fired in the last
// day covers the task. An unrelated routine or text in a note never does.
// Prisma stores lastRunAt as a UTC timestamp, whereas task dates are
// timestamptz. Bind explicit instants even if the session zone is local.
function uncovered(s: Scope, staleAt: Date) {
  return Prisma.sql`NOT EXISTS (SELECT FROM public.routines r
    WHERE r.id=q.followup_routine_id AND r."spaceId"=q.space_id AND r."botId"=q.bot_id
    AND r."userId"=${s.userId} AND r.crons=ARRAY[${ONCE_ROUTINE_CRON}]::text[]
    AND (r.active OR r."lastRunAt">(${staleAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')))`;
}

async function readTasks(tx: Prisma.TransactionClient, s: Scope, view: View) {
  const sweep = typeof view === "object" ? view : undefined;
  if (!(await bindTasks(tx, s, !!sweep))) return { rows: [], parkedCount: 0 };
  const order = sweep ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const limit = view === "catalog" ? Prisma.empty : Prisma.sql`LIMIT ${sweep?.limit ?? MAX_ITEMS}`;
  const rows = await tx.$queryRaw<TaskRow[]>(Prisma.sql`
    WITH tasks AS (
      SELECT 'quick_work' AS source,q.id,q.title,q.status_note AS notes,
        CASE WHEN q.parked_at IS NOT NULL THEN 'parked' ELSE q.state END AS status,q.updated_at
      FROM torchling_planner.quick_work q WHERE ${quickScope(s)}
        ${view === "catalog" ? Prisma.empty : Prisma.sql`AND q.parked_at IS NULL`}
        ${sweep ? Prisma.sql`AND q.updated_at<=${sweep.staleAt.toISOString()}::timestamptz AND ${uncovered(s, sweep.staleAt)}` : Prisma.empty}
      UNION ALL
      SELECT 'work_orders',w.id,w.title,e.blocked_reason,w.state,w.updated_at
      FROM torchling_governance.work_orders w
      LEFT JOIN torchling_governance.a_w5_work_extensions e
        ON e.org=w.org AND e.space_id=w.space_id AND e.work_id=w.id
      WHERE w.org=${s.org} AND w.space_id=${s.spaceId} AND w.lead_bot_id=${s.botId}
        AND ${s.userId} IN (w.creator_id,w.reviewer_id) AND w.state IN ('open','returned')
        AND w.showcase_archived_at IS NULL
        ${sweep ? Prisma.sql`AND w.updated_at<=${sweep.staleAt.toISOString()}::timestamptz` : Prisma.empty}
    )
    SELECT source,id,title,notes,status,updated_at AS "updatedAt",count(*) OVER()::int AS total
    FROM tasks ORDER BY updated_at ${order},id,source ${limit}`);
  const [parked] =
    view === "turn"
      ? await tx.$queryRaw<{ count: number }[]>(Prisma.sql`
    SELECT count(*)::int AS count FROM torchling_planner.quick_work q
    WHERE ${quickScope(s)} AND q.parked_at IS NOT NULL`)
      : [];
  return { rows, parkedCount: parked?.count ?? 0 };
}

// Match the native work codec's associated data. No raw ciphertext, key
// metadata or failure details may reach a prompt, catalog or digest.
async function openTasks(prisma: PrismaClient, s: Scope, rows: TaskRow[]) {
  const ring = contentEncryptionOf(prisma)?.ring;
  const owner = JSON.stringify([s.org, s.spaceId]);
  return Promise.all(
    rows.map(async ({ source, id, status, title, notes, updatedAt }) => {
      async function open(table: string, column: string, value: string) {
        const keyId = ciphertextKeyId(value);
        let text = value;
        if (keyId) {
          const key = await ring?.byId(keyId);
          if (!key || key.spaceId !== s.spaceId) throw Error("Invalid task key");
          text = decryptText(key, { table, column, rowId: id, owner }, value);
        } else if (text.startsWith("\\")) text = text.slice(1);
        if (/rkz\d+:|\$sealed/i.test(text)) return "[redacted]";
        return redactOutput(text).replace(/\s+/g, " ").trim();
      }
      return {
        id,
        source,
        status,
        updatedAt,
        title: await open(source, "title", title),
        notes:
          source === "quick_work"
            ? await open(source, "status_note", notes ?? "")
            : await open("a_w5_work_extensions", "blocked_reason", notes ?? ""),
      };
    }),
  );
}

export async function liveTaskSnapshot(
  prisma: PrismaClient,
  input: TaskOwner,
  view: "catalog" | "turn",
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  const s = { ...input, org };
  try {
    const { rows, parkedCount } = await prisma.$transaction((tx) => readTasks(tx, s, view));
    return { items: await openTasks(prisma, s, rows), parkedCount, total: rows[0]?.total ?? 0 };
  } catch {
    // A missing grant, schema or key disables this optional snapshot, never
    // redirects the enterprise run to the old store.
    return;
  }
}

export async function staleTasksForCheckIn(
  prisma: PrismaClient,
  tx: Prisma.TransactionClient,
  scope: Scope,
  sweep: Sweep,
) {
  // The surrounding admission, L1 and run writes require the original
  // worker context. Restore it without ever setting a bypass flag here.
  await tx.$executeRaw`SAVEPOINT task_snapshot`;
  try {
    const { rows } = await readTasks(tx, scope, sweep);
    return await openTasks(prisma, scope, rows);
  } catch {
    return [];
  } finally {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT task_snapshot`;
    await tx.$executeRaw`RELEASE SAVEPOINT task_snapshot`;
  }
}

export async function parkLiveTasks(
  tx: Prisma.TransactionClient,
  s: Scope,
  forgottenAt: Date,
  staleAt: Date,
) {
  if (!(await bindTasks(tx, s, true))) return 0;
  // SQL 58 only gives lightweight tasks a parking lifecycle. Never turn
  // parking into a work order state transition or archive.
  return tx.$executeRaw(Prisma.sql`
    UPDATE torchling_planner.quick_work q SET parked_at=clock_timestamp()
    WHERE ${quickScope(s)} AND q.parked_at IS NULL AND q.updated_at<=${forgottenAt.toISOString()}::timestamptz
      AND ${s.userId} IN (q.creator_id,q.assignee_id) AND ${uncovered(s, staleAt)}
      AND EXISTS (SELECT FROM public.bots b JOIN public.spaces sp ON sp.id=b."spaceId"
        WHERE b.id=q.bot_id AND b."spaceId"=q.space_id AND b."userId"=${s.userId}
        AND b."archivedAt" IS NULL AND b."dailyCheckIns" AND sp."organizationId"=q.org
        AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL)`);
}

export async function loadAgentTaskLiveContext(
  { prisma }: { prisma: PrismaClient },
  input: TaskOwner,
  maxBytes = MAX_BYTES,
): Promise<string> {
  const snapshot = await liveTaskSnapshot(prisma, input, "turn");
  if (!snapshot || (!snapshot.items.length && !snapshot.parkedCount)) return "";
  const budget = Math.min(maxBytes, MAX_BYTES) - byteLength(TASKS_PREAMBLE + TASKS_CLOSING);
  if (!(budget > 0)) return "";
  const entries = snapshot.items.slice(0, MAX_ITEMS).map((item, index) => ({
    head: `${index ? "\n" : ""}- [${item.status}] ${escapePromptData(item.title)}`,
    notes: escapePromptData(item.notes),
    tail: ` (id: ${escapePromptData(item.id)})`,
  }));
  const titles = entries.map(({ head, tail }) => head + tail).join("");
  const counts = taskCounts(snapshot.total - entries.length, snapshot.parkedCount);
  const wrap = (body: string) => TASKS_PREAMBLE + body + TASKS_CLOSING;
  const wanted = entries.map(({ notes }) => (notes ? byteLength(SEPARATOR + notes) : 0));
  const available = budget - byteLength(titles + counts);
  const fits = wanted.reduce((sum, n) => sum + n, 0) <= available;
  const hint = fits ? "" : TASKS_CUT_HINT;
  if (available < byteLength(hint)) return wrap(keepEnding(titles, counts + hint, budget));
  const granted = fits ? wanted : shareBytes(wanted, available - byteLength(hint));
  const lines = entries.map(({ head, notes, tail }, i) => {
    const allowance = granted[i]!;
    if (allowance === wanted[i]) return head + (notes ? SEPARATOR + notes : "") + tail;
    const remaining = allowance - byteLength(SEPARATOR + CUT);
    return head + (remaining >= 0 ? SEPARATOR + truncateUtf8(notes, remaining) + CUT : "") + tail;
  });
  return wrap(lines.join("") + counts + hint);
}

// Mirror scratchpad-context's fair allocation without changing the upstream path.
function keepEnding(text: string, ending: string, maxBytes: number): string {
  const kept = truncateUtf8(ending, maxBytes);
  return truncateUtf8(text, maxBytes - byteLength(kept)) + kept;
}

function shareBytes(wanted: readonly number[], total: number): number[] {
  const granted = wanted.map(() => 0);
  let left = total;
  const smallestFirst = wanted.map((_, index) => index).sort((a, b) => wanted[a]! - wanted[b]!);
  smallestFirst.forEach((index, position) => {
    granted[index] = Math.min(wanted[index]!, Math.floor(left / (smallestFirst.length - position)));
    left -= granted[index]!;
  });
  return granted;
}
