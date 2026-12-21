import { OptionSelect } from "@rakazo/ui-web";
import { useId, useState } from "react";
export function Snapshot({
  payload,
  query,
  output,
}: {
  payload: Record<string, unknown>;
  query: string;
  output: boolean;
}) {
  const fieldId = useId();
  const [part, setPart] = useState("");
  const messages = Object.entries(payload)
    .filter(([k, v]) => ["messages", "input", "contents"].includes(k) && Array.isArray(v))
    .flatMap(([k, v]) => (v as unknown[]).map((message, i) => ({ path: `${k}[${i}]`, message })));
  const json =
    JSON.stringify(part ? messages.find((m) => m.path === part)?.message : payload, null, 2) ?? "";
  const lines = query
    ? json.split("\n").filter((line) => line.toLowerCase().includes(query.toLowerCase()))
    : [json];
  return (
    <div className="space-y-2">
      {messages.length > 0 && (
        <label htmlFor={`${fieldId}-part`} className="flex items-center gap-2 text-label">
          查看范围
          <OptionSelect
            id={`${fieldId}-part`}
            aria-label="查看范围"
            value={part}
            onValueChange={setPart}
            options={[
              { value: "", label: "完整请求" },
              ...messages.map((m) => ({ value: m.path, label: m.path })),
            ]}
            className="w-auto"
          />
        </label>
      )}
      <section aria-label={output ? "模型输出 JSON" : "实际请求 JSON"}>
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted p-3 text-caption">
          {lines.length ? lines.join("\n") : "没有匹配的行"}
        </pre>
      </section>
    </div>
  );
}
