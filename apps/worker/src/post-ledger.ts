import { csvRows, ledgerPolicy, postInputs, safeCell } from "@rakazo/contracts/public-ledger";
import type { Pool } from "@rakazo/db";
import { names, offeredPostTools } from "./post-ledger.tool-definition.js";

type Session = {
  org: string;
  bot: string;
  member_id: string;
  space: string;
  seq: string;
  conversation: string;
};
type Holder = { runRef: string; epoch: string; authorize(): Promise<boolean> };
export async function postSandbox(pool: Pool, turn: Session, holder: Holder) {
  const denied = { error: "本岗未授权该操作，或单据内容、大小、版本不符合要求" };
  async function rpc(op: string, x: object) {
    const tx = await pool.connect();
    try {
      await tx.query("BEGIN");
      await tx.query(
        "SELECT set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true)",
        [turn.org, turn.space, turn.member_id],
      );
      const res = await tx.query<{ result: Record<string, unknown> }>(
        "SELECT torchling_governance.post_ledger_write($1,$2,$3,$4::jsonb,NULL,$5,$6,$7) AS result",
        [
          turn.org,
          turn.bot,
          op,
          JSON.stringify(x),
          `${turn.conversation}:${turn.seq}`,
          holder.runRef,
          holder.epoch,
        ],
      );
      await tx.query("COMMIT");
      return res.rows[0]?.result;
    } catch (error) {
      await tx.query("ROLLBACK");
      if (
        error instanceof Error &&
        "code" in error &&
        ["42501", "23514", "23505", "22P02", "42883"].includes(String(error.code))
      )
        return;
      throw error;
    } finally {
      tx.release();
    }
  }
  const policy = ledgerPolicy.safeParse(await rpc("policy", {})).data ?? null;
  const tools = offeredPostTools(policy);
  return {
    tools,
    async execute(name: string, args: Record<string, unknown>) {
      if (
        !policy ||
        !tools.some((t) => t.name === name) ||
        !Object.hasOwn(names, name) ||
        !(await holder.authorize())
      )
        return denied;
      const op = names[name as keyof typeof names];
      const parsed = postInputs[op].safeParse(args);
      if (!parsed.success) return denied;
      const value = parsed.data,
        limit = policy.maxBytesPerWrite;
      let input: object = value;
      if ("fileName" in value) {
        if (
          !policy.allowedFolders.includes(value.folder) ||
          !policy.allowedExtensions.some((s) => value.fileName.toLowerCase().endsWith(s)) ||
          Buffer.byteLength(value.content) > limit
        )
          return denied;
        if (value.media === "text/csv") {
          const { content, ...meta } = value;
          try {
            input = { ...meta, cells: csvRows(content) };
          } catch {
            return denied;
          }
        }
      }
      if ("row" in value) {
        // Preserve raw values for the database's authoritative CSV escaping and audit count.
        if (
          value.ledgerKey.startsWith("taobao-") ||
          value.ledgerKey.startsWith("contracts-") ||
          Buffer.byteLength(
            value.columns.map((key) => safeCell(String(value.row[key] ?? ""))).join(","),
          ) > limit
        )
          return denied;
      }
      return (await rpc(op, input)) ?? denied;
    },
  };
}
