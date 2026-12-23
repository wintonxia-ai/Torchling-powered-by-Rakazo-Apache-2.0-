import { createHash } from "node:crypto";

export type GuiCost = { screenshots: number; actions: number };
type Limits = { maxScreenshots: number; maxActions: number };
type Charge = GuiCost & { orgId: string; rootTaskId: string; executionId: string };
type Decision = "reserved" | "duplicate" | "limit";
type Query = (sql: string, values: (string | number)[]) => Promise<{ decision: Decision }[]>;

export interface CloudGuiBudgetStore {
  reserve(charge: Charge): Promise<Decision>;
}

export function cloudGuiLimits(env = process.env): Limits {
  const limit = (value: string | undefined, ceiling: number) => {
    if (value === undefined || value.trim() === "") return ceiling;
    if (!/^[1-9]\d*$/.test(value)) throw new Error("Invalid cloud GUI budget");
    return Math.min(ceiling, Number(value));
  };
  return {
    maxScreenshots: limit(env.RAKAZO_CLOUD_GUI_MAX_SCREENSHOTS, 30),
    maxActions: limit(env.RAKAZO_CLOUD_GUI_MAX_ACTIONS, 60),
  };
}

// A retry may have its own task. Only server-side lineage can identify its budget.
type RunLink = {
  id: string;
  taskId: string;
  delegatedFromRunId: string | null;
  retryOfRunId: string | null;
};
export async function guiRootTask(run: RunLink, parent: (id: string) => Promise<RunLink | null>) {
  const seen = new Set<string>();
  let current = run;
  while (current.id && !seen.has(current.id) && seen.size < 64) {
    seen.add(current.id);
    const id = current.delegatedFromRunId ?? current.retryOfRunId;
    if (!id && current.taskId) return current.taskId;
    if (!id) break;
    const link = await parent(id);
    if (!link || link.id !== id) break;
    current = link;
  }
  throw new Error("Unverified cloud GUI task lineage");
}

const RECEIPT = "@gui-exec:";
function validate(c: Charge) {
  if (
    !c.orgId?.trim() ||
    !c.rootTaskId?.trim() ||
    c.rootTaskId.startsWith(RECEIPT) ||
    !c.executionId?.trim() ||
    ![c.screenshots, c.actions].every((v) => Number.isSafeInteger(v) && v >= 0) ||
    (!c.screenshots && !c.actions)
  )
    throw new Error("Invalid cloud GUI charge");
}

// The seven-column contract has one unique (org_id, root_task_id) key. Reserve a
// disjoint key range for zero-usage execution receipts. A receipt authorizes only
// the INSERT winner to dispatch. ON CONFLICT takes the aggregate row lock and
// checks both ceilings on its latest version, even on concurrent first use.
const RESERVE = `
WITH receipt AS (
  INSERT INTO torchling_governance.cloud_gui_task_usage
    (org_id,root_task_id,screenshots_used,actions_used,max_screenshots,max_actions,updated_at)
  VALUES ($1,$3,0,0,$6::int,$7::int,clock_timestamp())
  ON CONFLICT (org_id,root_task_id) DO NOTHING RETURNING 1
), charged AS (
  INSERT INTO torchling_governance.cloud_gui_task_usage AS u
    (org_id,root_task_id,screenshots_used,actions_used,max_screenshots,max_actions,updated_at)
  SELECT $1,$2,$4::int,$5::int,$6::int,$7::int,clock_timestamp() FROM receipt
  WHERE $4::int <= $6::int AND $5::int <= $7::int
  ON CONFLICT (org_id,root_task_id) DO UPDATE SET
    screenshots_used = u.screenshots_used + EXCLUDED.screenshots_used,
    actions_used = u.actions_used + EXCLUDED.actions_used,
    max_screenshots = LEAST(u.max_screenshots,EXCLUDED.max_screenshots),
    max_actions = LEAST(u.max_actions,EXCLUDED.max_actions),
    updated_at = clock_timestamp()
  WHERE u.screenshots_used <= LEAST(u.max_screenshots,EXCLUDED.max_screenshots) - EXCLUDED.screenshots_used
    AND u.actions_used <= LEAST(u.max_actions,EXCLUDED.max_actions) - EXCLUDED.actions_used
  RETURNING 1
)
SELECT CASE WHEN EXISTS (SELECT FROM charged) THEN 'reserved'
  WHEN EXISTS (SELECT FROM receipt) THEN 'limit' ELSE 'duplicate' END AS decision`;

export function postgresGuiBudget(query: Query, limits = cloudGuiLimits()): CloudGuiBudgetStore {
  return {
    async reserve(c) {
      validate(c);
      const digest = createHash("sha256")
        .update(JSON.stringify([c.rootTaskId, c.executionId]))
        .digest("hex");
      const [row] = await query(RESERVE, [
        c.orgId,
        c.rootTaskId,
        RECEIPT + digest,
        c.screenshots,
        c.actions,
        limits.maxScreenshots,
        limits.maxActions,
      ]);
      if (!row || !["reserved", "duplicate", "limit"].includes(row.decision))
        throw new Error("Cloud GUI usage unavailable");
      return row.decision;
    },
  };
}

// For deterministic offline tests. Production never falls back to local memory.
export function memoryGuiBudget(limits = cloudGuiLimits()): CloudGuiBudgetStore {
  const tasks = new Map<string, GuiCost & { executions: Set<string> }>();
  return {
    async reserve(c) {
      validate(c);
      const key = JSON.stringify([c.orgId, c.rootTaskId]);
      const task = tasks.get(key) ?? { screenshots: 0, actions: 0, executions: new Set<string>() };
      if (task.executions.has(c.executionId)) return "duplicate";
      if (
        task.actions + c.actions > limits.maxActions ||
        task.screenshots + c.screenshots > limits.maxScreenshots
      )
        return "limit";
      task.executions.add(c.executionId);
      task.actions += c.actions;
      task.screenshots += c.screenshots;
      tasks.set(key, task);
      return "reserved";
    },
  };
}
