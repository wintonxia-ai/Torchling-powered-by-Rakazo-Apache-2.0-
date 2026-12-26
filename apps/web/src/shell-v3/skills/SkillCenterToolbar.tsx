import { Button, Input, OptionSelect } from "@rakazo/ui-web";
import { Search } from "lucide-react";
import type { SkillPolicyFilter, SkillRowDensity, SkillSourceFilter } from "./skill-center-model";
import { POLICY_FILTERS, policyDotClass, SOURCE_FILTERS } from "./skill-center-model";

export function SkillCenterToolbar({
  source,
  policy,
  query,
  density,
  counts,
  onSource,
  onPolicy,
  onQuery,
  onDensity,
}: {
  source: SkillSourceFilter;
  policy: SkillPolicyFilter;
  query: string;
  density: SkillRowDensity;
  counts: Record<SkillSourceFilter, number>;
  onSource: (source: SkillSourceFilter) => void;
  onPolicy: (policy: SkillPolicyFilter) => void;
  onQuery: (query: string) => void;
  onDensity: (density: SkillRowDensity) => void;
}) {
  return (
    <div
      className="flex h-10 w-full min-w-0 shrink-0 items-center gap-2 overflow-x-auto border-b px-3 md:px-4"
      data-testid="skill-center-toolbar"
    >
      <div className="flex shrink-0 items-center gap-0.5" role="tablist" aria-label="技能来源">
        {SOURCE_FILTERS.map((item) => {
          const selected = source === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`rounded-md px-2 py-1 text-body-sm tabular-nums ${
                selected
                  ? "bg-accent font-semibold text-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
              onClick={() => onSource(item.id)}
            >
              {item.label}
              <span
                className="ms-1 tabular-nums"
                data-testid={item.id === source ? "skill-lane-count" : undefined}
              >
                {counts[item.id]}
              </span>
            </button>
          );
        })}
      </div>
      <span className="h-4 w-px shrink-0 bg-border" aria-hidden="true" />
      <span
        className={`size-2 shrink-0 rounded-full ${policy === "all" ? "bg-muted-foreground" : policyDotClass(policy)}`}
        aria-hidden="true"
      />
      <OptionSelect
        aria-label="治理层级"
        value={policy}
        onValueChange={onPolicy}
        options={POLICY_FILTERS.map((item) => ({ value: item.id, label: item.label }))}
        size="sm"
        className="w-36 shrink-0"
      />
      <div className="relative ms-auto min-w-32 max-w-xs flex-1">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute start-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          className="ps-8"
          size="sm"
          aria-label="搜索技能"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder="搜索名称、场景或用途"
        />
      </div>
      <Button
        type="button"
        size="sm"
        variant={density === "comfortable" ? "secondary" : "ghost"}
        aria-pressed={density === "comfortable"}
        onClick={() => onDensity("comfortable")}
      >
        舒适行
      </Button>
      <Button
        type="button"
        size="sm"
        variant={density === "compact" ? "secondary" : "ghost"}
        aria-pressed={density === "compact"}
        onClick={() => onDensity("compact")}
      >
        极简行
      </Button>
    </div>
  );
}
