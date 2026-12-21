import { Button, SectionHeading } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { recheckSessionOnUnauthorized } from "../../lib/query/rpc";

type Budget = {
  spaceId: string;
  month: string;
  cents: number | null;
  revision: number;
  spent: number;
  unknown: number;
  calls: number;
  runs?: {
    run: string;
    state: "held" | "settled" | "released" | "reconciling";
    reserved: string;
    day: string;
  }[];
};
const amount = (n: number) => `$${n.toFixed(2)}`;
async function request(
  spaceId: string,
  change?: Pick<Budget, "month" | "revision" | "cents">,
  signal?: AbortSignal,
) {
  const res = await fetch("/api/torchling/space-budget", {
    method: change ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-rakazo-space-id": spaceId },
    body: change ? JSON.stringify(change) : undefined,
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    signal,
  });
  if (res.status === 401) recheckSessionOnUnauthorized(401);
  if (!res.ok)
    throw Error(
      res.status === 409
        ? "预算或月份已变更，请刷新后重新核对。"
        : "无法核实预算，请检查空间权限。",
    );
  const value: Budget = await res.json();
  if (value.spaceId !== spaceId) throw Error("空间已切换，请刷新。");
  return value;
}

export function SpaceBudget({
  uid,
  spaceId,
  name,
}: {
  uid: string;
  spaceId: string;
  name: string;
}) {
  const client = useQueryClient();
  const key = ["torchling", "space-budget", uid, spaceId];
  const [edit, setEdit] = useState<{ month: string; revision: number; text: string }>();
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => request(spaceId, undefined, signal),
    gcTime: 0,
    retry: false,
  });
  const save = useMutation({
    mutationFn: (next: Pick<Budget, "month" | "revision" | "cents">) => request(spaceId, next),
    onSuccess: async () => {
      setEdit(undefined);
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const b = query.data;
  if (query.isError)
    return (
      <p role="alert" className="mb-4 text-body-sm">
        无法核实空间预算 <Button onClick={() => void query.refetch()}>重试</Button>
      </p>
    );
  if (!b) return <p className="text-body-sm">正在读取空间预算…</p>;
  const left = b.cents === null ? null : b.cents / 100 - b.spent;
  return (
    <section
      data-testid="space-budget"
      className="mb-5 space-y-3 rounded-xl border bg-card p-5 text-body-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeading variant="heading">
          {name} <span className="ms-2 text-muted-foreground">{b.month} 月度预算</span>
        </SectionHeading>
        {!edit && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              save.reset();
              setEdit({
                month: b.month,
                revision: b.revision,
                text: b.cents === null ? "" : (b.cents / 100).toFixed(2),
              });
            }}
          >
            设置预算
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <span>额度 {b.cents === null ? "未设置" : amount(b.cents / 100)}</span>
        <span>
          {b.unknown && !b.spent ? "实付待确认" : "已计费用 " + amount(b.spent)}{" "}
          <span className="ms-2 text-muted-foreground">{b.calls} 笔</span>
        </span>
        {left !== null && !b.unknown && (
          <span>
            {left < 0 ? "超出" : "剩余"} {amount(Math.abs(left))}
          </span>
        )}
      </div>
      {b.unknown > 0 && (
        <p>{b.unknown} 笔费用待确认，暂不计算剩余额度。供应商未返回实付金额，按本机估算。</p>
      )}
      {!!b.runs?.length && (
        <details>
          <summary className="cursor-pointer">我的运行预留与核销</summary>
          <p className="my-2 text-muted-foreground">预留为本机估算上限，不计入实付。</p>
          {b.runs.map((r) => (
            <div key={r.run} className="flex flex-wrap justify-between gap-2 border-t py-2">
              <span>{r.day}</span>
              <span>运行尾号 {r.run}</span>
              <span>预留上限 ${(Number(r.reserved) / 1e6).toFixed(6)}</span>
              <span>
                {
                  { held: "已预留", settled: "已核销", released: "已释放", reconciling: "待核销" }[
                    r.state
                  ]
                }
              </span>
            </div>
          ))}
        </details>
      )}
      {edit && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!save.isPending)
              save.mutate({
                month: edit.month,
                revision: edit.revision,
                cents: Math.round(Number(edit.text) * 100),
              });
          }}
        >
          <label>
            月度额度（美元）
            <input
              className="ms-2 rounded-md border bg-background px-3 py-2"
              inputMode="decimal"
              required
              pattern="[0-9]{1,7}(\.[0-9]{1,2})?"
              value={edit.text}
              onChange={(e) => setEdit({ ...edit, text: e.currentTarget.value })}
            />
          </label>
          <Button type="submit" disabled={save.isPending}>
            保存预算
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={save.isPending}
            onClick={() => setEdit(undefined)}
          >
            取消
          </Button>
          {save.isError && <p role="alert">{save.error.message}</p>}
        </form>
      )}
      <p className="text-muted-foreground">
        按 UTC 自然月汇总本组织空间的美元费用，仅作规划提醒。下方是你在该空间的个人用量。
      </p>
    </section>
  );
}
