import { Badge, Empty, EmptyDescription, EmptyTitle } from "@rakazo/ui-web";
import type { SkillCenterItem, SkillRowDensity } from "./skill-center-model";
import { policyBadgeVariant, skillTagIcon } from "./skill-center-model";

export function SkillCenterList({
  items,
  selectedId,
  density,
  loading,
  onSelect,
}: {
  items: readonly SkillCenterItem[];
  selectedId: string | null;
  density: SkillRowDensity;
  loading: boolean;
  onSelect: (id: string) => void;
}) {
  if (loading && items.length === 0)
    return (
      <p className="p-4 text-body-sm text-muted-foreground" role="status">
        正在载入技能目录
      </p>
    );
  if (items.length === 0)
    return (
      <Empty className="p-4" role="status">
        <EmptyTitle>没有符合条件的技能</EmptyTitle>
        <EmptyDescription>请调整来源、层级或搜索词。</EmptyDescription>
      </Empty>
    );
  return (
    <div
      role="listbox"
      aria-label="技能清单"
      aria-activedescendant={selectedId ? `skill-row-${selectedId}` : undefined}
      tabIndex={0}
      data-testid="skill-center-list"
      className="skill-center-scroll min-h-0 flex-1 overflow-y-auto outline-none"
    >
      {items.map((item) => {
        const Icon = skillTagIcon(item.meta.tag);
        const selected = item.id === selectedId;
        return (
          <button
            key={item.id}
            id={`skill-row-${item.id}`}
            type="button"
            role="option"
            aria-selected={selected}
            data-skill-id={item.id}
            className={`flex w-full min-w-0 items-start gap-2 border-b px-3 text-start hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              density === "compact" ? "py-1.5" : "py-2.5"
            } ${selected ? "bg-accent" : ""}`}
            onClick={() => onSelect(item.id)}
          >
            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="truncate text-body-sm font-medium">{item.name}</span>
                <Badge variant={policyBadgeVariant(item.meta.mountPolicy)}>
                  {item.meta.mountPolicyBadge}
                </Badge>
                <span className="text-caption text-muted-foreground">{item.meta.badge}</span>
              </span>
              {density === "comfortable" && (
                <span className="mt-0.5 line-clamp-1 block text-caption text-muted-foreground">
                  {item.description}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
