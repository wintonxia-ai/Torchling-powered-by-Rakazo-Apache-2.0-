import { Button, FieldLabel, Input } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSave } from "../../../lib/query/query";
import type { FileItem, Post, Receipt, Row } from "./api";
import { files, keys, ledger, read, readFile, useIntent, write } from "./api";
import type { Pending } from "./rows";
import { confirmation, correction, imported, monthly, pendingRows, positive } from "./rows";

type Props = { ctx: Post; space?: string; receipt: (msg: string) => void };
async function decode(file: File) {
  if (file.size > 16777216) throw Error("文件超过 16 MiB，请先在本机分批。");
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
  }
}
function ImportBills({
  ctx,
  receipt,
  add,
}: {
  ctx: Post;
  receipt: Props["receipt"];
  add: (rows: Pending[]) => void;
}) {
  const [batch, stage] = useState<Awaited<ReturnType<typeof monthly>>>();
  const parse = useSave<File, Awaited<ReturnType<typeof monthly>>>({
    save: async (file) => {
      if (!/\.(csv|json)$/i.test(file.name)) throw Error("请拖入 CSV 或脱敏 JSON 文件。");
      return monthly(await decode(file), /\.json$/i.test(file.name));
    },
    onSaved: stage,
    failed: "请核对月账格式。",
  });
  const send = useSave<NonNullable<typeof batch>, { receipts: Receipt[] }>({
    save: ({ rows }) => write(ledger(ctx.bot), { action: "import", rows }),
    onSaved: ({ receipts }, { rows }) => {
      add(imported(rows, receipts));
      stage(undefined);
      receipt(
        "月账已导入 · " +
          receipts.length +
          " 笔回执，含 " +
          receipts.filter((r) => r.duplicate).length +
          " 笔重复 · " +
          [...new Set(receipts.map((r) => r.fileName))].join("、"),
      );
    },
    failed: "请核对订单后重试。",
  });
  function open(file?: File) {
    if (!file || parse.pending || send.pending) return;
    stage(undefined);
    send.reset();
    parse.run(file);
  }
  return (
    <details className="min-w-0 space-y-3 border-t pt-3">
      <summary className="cursor-pointer font-medium">导入淘宝 / 支付宝月账</summary>
      <label
        className="block space-y-2 bg-muted/50 p-4 text-body-sm"
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          open(e.dataTransfer.files[0]);
        }}
      >
        拖入 CSV 或本机脱敏 JSON，每批最多 200 行。只发送核对后的业务列，原件保留在本机。
        <input
          className="block max-w-full cursor-pointer py-2 file:me-3 file:text-link"
          type="file"
          disabled={parse.pending || send.pending}
          accept=".csv,.json"
          aria-label="月账文件"
          onChange={(e) => {
            open(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>
      {batch && (
        <>
          <p>
            本机预处理 · 待导入 {batch.rows.length} 笔，跳过 {batch.skipped}{" "}
            笔。请核对金额及隐私信息。
          </p>
          <div className="max-h-56 overflow-auto">
            {batch.rows.map((r) => (
              <p key={r.key} className="break-all border-b py-2 text-body-sm">
                {r.payTime} · {r.orderNo} {r.subOrderNo} · {r.merchant} · {r.category} · {r.product}{" "}
                · {r.status} · 实付 {r.paid} − 退款 {r.refund} = {r.amount}
              </p>
            ))}
          </div>
          <Button size="sm" disabled={send.pending} onClick={() => send.run(batch)}>
            确认导入
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={send.pending}
            onClick={() => stage(undefined)}
          >
            取消
          </Button>
        </>
      )}
      {(parse.error || send.error) && (
        <p role="alert">{parse.error?.message ?? send.error?.message}</p>
      )}
    </details>
  );
}
const labels: Row = {
  date: "日期",
  merchant: "商户",
  amount: "金额",
  product: "商品",
  category: "品类",
  status: "状态",
  orderNo: "订单号",
  subOrderNo: "子单号",
  payTime: "付款时间",
  paid: "实付",
  refund: "退款",
  note: "备注",
};
export function Entries({ ctx, space, receipt }: Props) {
  const [rows, set] = useState<Pending[]>([]),
    [ids, choose] = useState<string[]>([]);
  const [editing, edit] = useState<Pending>(),
    [row, change] = useState<Row>({});
  const [closed, close] = useState<string[]>([]);
  const key = useIntent();
  const list = useQuery({
    queryKey: [...keys(ctx), "mounted", space, "ledgers"],
    gcTime: 0,
    retry: false,
    enabled: !!space,
    queryFn: async ({ signal }) => {
      if (!space) return [];
      const root = await read<{ rows: FileItem[] }>(files(space), signal);
      const folder = root.rows.find(
        (f) => f.name === "ledgers" && f.folder && f.active && !f.parent,
      );
      if (!folder) return [];
      const data = await read<{ rows: FileItem[] }>(files(space, folder.id), signal);
      return data.rows.filter(
        (f) =>
          f.active &&
          f.parent === folder.id &&
          !f.folder &&
          !f.name.startsWith("contracts-") &&
          f.name.endsWith(".csv"),
      );
    },
  });
  const load = useSave<File | FileItem, Pending[]>({
    save: async (file) => {
      if (file.size > 16777216) throw Error("文件超过 16 MiB，请分批核对。");
      if (file instanceof File) return pendingRows(ctx.bot, file.name, await decode(file));
      if (!space || !list.data?.some((f) => f.id === file.id)) throw Error("请重新核对来源。");
      return pendingRows(
        ctx.bot,
        file.name,
        await readFile(space, file.id, AbortSignal.timeout(30000)),
      );
    },
    onSaved: (items, file) => {
      go(0);
      confirm.reset();
      correct.reset();
      set(items.filter((i) => !closed.includes(i.id)));
      choose([]);
      edit(undefined);
      receipt(file.name + " · 已核对审计列");
    },
    failed: "台账读取失败。",
  });
  const confirm = useSave<string[], { receipts: Receipt[] }>({
    save: (input) =>
      write(
        ledger(ctx.bot),
        confirmation(input, (i) => key(input, i)),
      ),
    onSaved: ({ receipts }, input) => {
      close((old) => [...old, ...input]);
      set((old) => old.filter((i) => !input.includes(i.id)));
      choose([]);
      receipt(
        "已核定 " + receipts.length + " 笔 · 回执 " + receipts.map((r) => r.entryId).join("、"),
      );
    },
    failed: "核定失败，请重新核对。",
  });
  const correct = useSave<Pending, { reversal: Receipt; replacement: Receipt }>({
    save: (item) => {
      const change = [item.id, row];
      return write(ledger(ctx.bot), correction(item, row, key(change, 0), key(change, 1)));
    },
    onSaved: ({ reversal, replacement }, item) => {
      edit(undefined);
      close((old) => [...old, item.id]);
      choose((old) => old.filter((id) => id !== item.id));
      set((old) =>
        old.map((i) => (i.id === item.id ? { ...item, id: replacement.entryId, row } : i)),
      );
      receipt("已冲红 · " + reversal.entryId + " · 新记录待核 " + replacement.entryId);
    },
    failed: "更正失败，请核对原始记录。",
  });
  const [pageIndex, go] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / 50)),
    page = Math.min(pageIndex, pages - 1);
  const busy = load.pending || confirm.pending || correct.pending;
  return (
    <div className="min-w-0 space-y-3">
      {space && !list.error && !!list.data?.length && (
        <div className="flex max-h-28 flex-wrap gap-2 overflow-auto">
          {list.data.map((f) => (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy || !!editing}
              key={f.id}
              onClick={() => load.run(f)}
            >
              {f.name}
            </Button>
          ))}
        </div>
      )}
      <label className="block text-body-sm text-muted-foreground">
        在本机读取本岗导出的完整台账 CSV，保留原文件名和审计列。
        <input
          type="file"
          aria-label="本岗台账 CSV"
          accept=".csv"
          className="mt-1 block max-w-full cursor-pointer py-1 file:me-3 file:text-link"
          disabled={busy || !!editing}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) load.run(file);
            e.target.value = "";
          }}
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>待核 {rows.length} 笔</strong>
        {!!rows.length && !editing && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !ids.length}
            onClick={() => confirm.run(ids)}
          >
            月底批量核定（{ids.length}/200）
          </Button>
        )}
      </div>
      <div className="max-h-64 overflow-auto">
        {rows.slice(page * 50, (page + 1) * 50).map((item) => (
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-body-sm"
            key={item.id}
          >
            <label className="flex min-w-0 flex-1 items-center gap-3">
              <input
                type="checkbox"
                className="accent-primary"
                disabled={busy || !!editing || (!ids.includes(item.id) && ids.length >= 200)}
                checked={ids.includes(item.id)}
                onChange={(e) =>
                  choose(e.target.checked ? [...ids, item.id] : ids.filter((v) => v !== item.id))
                }
              />
              <span className="min-w-0 break-words">
                {item.row.merchant || item.row.product || item.ledgerKey}
                <span className="block text-muted-foreground">
                  {item.row.date || item.row.payTime} · {item.id.slice(0, 8)}
                </span>
              </span>
            </label>
            <strong className="tabular-nums">{item.row.amount}</strong>
            {positive(item.row.amount) && !editing && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  correct.reset();
                  edit(item);
                  change(item.row);
                }}
              >
                有误 · 冲红更正
              </Button>
            )}
          </div>
        ))}
      </div>
      {pages > 1 && (
        <div className="flex items-center gap-3">
          <Button
            size="sm"
            variant="ghost"
            disabled={!page || !!editing || busy}
            onClick={() => go(page - 1)}
          >
            上一页
          </Button>
          {page + 1} / {pages}
          <Button
            size="sm"
            variant="ghost"
            disabled={page + 1 === pages || !!editing || busy}
            onClick={() => go(page + 1)}
          >
            下一页
          </Button>
        </div>
      )}
      {editing && (
        <fieldset disabled={busy} className="space-y-3">
          <legend>冲红 −{editing.row.amount} · 填写新记录</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {editing.columns.map((k) => (
              <FieldLabel key={k} className="flex min-w-0 flex-col items-start gap-1">
                {labels[k] ?? k}
                <Input
                  aria-label={labels[k] ?? k}
                  value={row[k] ?? ""}
                  onChange={(e) => change({ ...row, [k]: e.target.value })}
                />
              </FieldLabel>
            ))}
          </div>
          <Button
            size="sm"
            disabled={
              !positive(row.amount) || editing.columns.every((k) => editing.row[k] === row[k])
            }
            onClick={() => correct.run(editing)}
          >
            确认冲红并写入新记录
          </Button>
          <Button size="sm" variant="ghost" onClick={() => edit(undefined)}>
            取消
          </Button>
        </fieldset>
      )}
      {busy && <p role="status">正在核对记录…</p>}
      {(load.error || confirm.error || correct.error) && (
        <p role="alert">
          {load.error?.message ?? confirm.error?.message ?? correct.error?.message}
        </p>
      )}
      {!busy && !editing && (
        <ImportBills
          ctx={ctx}
          receipt={receipt}
          add={(items) => {
            go(0);
            set((old) => [...items, ...old]);
          }}
        />
      )}
    </div>
  );
}
