import type { Rejection } from "@rakazo/contracts/stage-a/dto";

type Summary = {
  status: string;
  confirmed?: boolean;
  summary?: readonly string[];
  conditions: readonly string[];
  pending?: boolean;
  options?: readonly string[];
};
export function ConflictNotice({
  pending,
  options,
}: {
  pending?: boolean;
  options?: readonly string[];
}) {
  return (
    <section role="alert" className="space-y-1 text-warning">
      <strong>{pending ? "等待指定负责人" : "待负责人裁决"}</strong>
      <p>已暂停建单、发布和派发。</p>
      {options?.length ? <p>{options.join("、")}</p> : null}
    </section>
  );
}
export function ReviewSummary({ review, issue }: { review?: Summary; issue?: Rejection }) {
  if (issue)
    return (
      <p role="alert">
        {issue.reason}。{issue.nextAction}
      </p>
    );
  if (!review || review.status === "exempt") return null;
  return (
    <section aria-label="审查摘要" className="space-y-2 rounded-lg border p-3 text-body-sm">
      {review.status === "conflict" ? (
        <ConflictNotice pending={review.pending} options={review.options} />
      ) : (
        <strong>
          {review.status === "pass"
            ? review.confirmed
              ? "审查通过"
              : "审查通过，待确认"
            : "请调整后重审"}
        </strong>
      )}
      <details>
        <summary>审查依据与通过条件</summary>
        <dl>
          {["动机", "目标", "价值", "边界", "路径", "一致性"].map((name, i) => (
            <div key={name} className="flex gap-2">
              <dt className="shrink-0 text-muted-foreground">{name}</dt>
              <dd>{review.summary?.[i]}</dd>
            </div>
          ))}
        </dl>
        <ul className="list-disc pl-4">
          {[...new Set(review.conditions)].map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
