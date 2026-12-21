import { Button, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import { useEffect, useId, useState } from "react";
import { Notice } from "../../components/Notice";
import { withSpaceHeaders } from "../../lib/query/rpc";

type Change = { path: string; kind: string; before?: string; after?: string };
function differences(a: unknown, b: unknown) {
  const rows: Change[] = [];
  let limited = false;
  function visit(left: unknown, right: unknown, path: string) {
    if (Object.is(left, right)) return;
    if (rows.length >= 150) {
      limited = true;
      return;
    }
    const obj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object";
    if (obj(left) && obj(right) && Array.isArray(left) === Array.isArray(right)) {
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
        visit(
          Object.hasOwn(left, key) ? left[key] : undefined,
          Object.hasOwn(right, key) ? right[key] : undefined,
          `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`,
        );
        if (limited) break;
      }
      return;
    }
    function show(v: unknown) {
      if (v === undefined) return undefined;
      const str = JSON.stringify(v);
      return str.length > 400 ? `${str.slice(0, 400)}…` : str;
    }
    rows.push({
      path: path || "/",
      kind: left === undefined ? "新增" : right === undefined ? "移除" : "修改",
      before: show(left),
      after: show(right),
    });
  }
  visit(a, b, "");
  return { rows, limited };
}
export function PromptComparison({
  endpoint,
  selected,
  options,
  reason,
}: {
  endpoint: string;
  selected: string;
  options: { id: string; label: string }[];
  reason: string;
}) {
  const fieldId = useId();
  const [previous, select] = useState(""),
    [sequence, compare] = useState(0);
  const [diff, setDiff] = useState<ReturnType<typeof differences> | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!sequence || !previous || !selected || previous === selected || !reason.trim()) return;
    const ctrl = new AbortController();
    async function snapshot(attempt: string) {
      const res = await fetch(endpoint, {
        method: "POST",
        cache: "no-store",
        headers: withSpaceHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({ action: "detail", reason, attempt }),
        signal: ctrl.signal,
      });
      const data = await res.json();
      if (!res.ok || !data.payload) throw Error(data.error ?? "追踪不完整：缺少可读取的请求快照");
      return data.payload;
    }
    setBusy(true);
    setDiff(null);
    setError("");
    Promise.all([snapshot(previous), snapshot(selected)])
      .then(([before, after]) => {
        if (!ctrl.signal.aborted) setDiff(differences(before, after));
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : "无法读取快照");
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setBusy(false);
      });
    return () => ctrl.abort();
  }, [endpoint, selected, previous, sequence, reason]);
  return (
    <section aria-label="Prompt Diff" className="space-y-2 text-body-sm">
      <SectionHeading as="h4">
        Prompt Diff<span className="ms-2 text-muted-foreground">请求正文对比</span>
      </SectionHeading>
      <label htmlFor={`${fieldId}-previous`}>
        对照请求
        <OptionSelect
          id={`${fieldId}-previous`}
          aria-label="对照请求"
          value={previous}
          onValueChange={(value) => {
            select(value);
            compare(0);
            setDiff(null);
            setBusy(false);
            setError("");
          }}
          options={[
            { value: "", label: "选择另一次调用" },
            ...options
              .filter((o) => o.id !== selected)
              .map((o) => ({ value: o.id, label: o.label })),
          ]}
        />
      </label>
      <Button
        variant="outline"
        size="sm"
        disabled={busy || !previous || !reason.trim()}
        onClick={() => compare((n) => n + 1)}
      >
        比较两个快照
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
      {diff && (
        <div className="max-h-80 overflow-auto">
          {!diff.rows.length && <p>两份脱敏请求正文一致。</p>}
          {diff.rows.map((row) => (
            <div key={row.path} className="border-b py-2">
              <strong>{row.kind}</strong>
              <span className="ms-2 text-muted-foreground">{row.path}</span>
              {row.before !== undefined && (
                <pre className="whitespace-pre-wrap break-all">− {row.before}</pre>
              )}
              {row.after !== undefined && (
                <pre className="whitespace-pre-wrap break-all">+ {row.after}</pre>
              )}
            </div>
          ))}
          {diff.limited && <p>已显示前 150 处差异。</p>}
        </div>
      )}
    </section>
  );
}
