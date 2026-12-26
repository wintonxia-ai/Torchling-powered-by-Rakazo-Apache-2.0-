import type { AgentSkillCatalogEntry, SkillGovernanceMeta } from "@rakazo/contracts";
import { classifySkillDisplay } from "@rakazo/contracts";
import { catalogText } from "@rakazo/i18n/plugin-catalog";
import { Badge } from "@rakazo/ui-web";
import { AvailabilityLabel } from "../../components/integrations/space-availability";

export function SkillBadges({ meta }: { meta: SkillGovernanceMeta }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1 align-middle text-caption text-muted-foreground">
      <Badge variant="secondary">{meta.sourceBadge}</Badge>
      <Badge variant="outline">{meta.mountPolicyBadge}</Badge>
      <span>{meta.consumesSlot ? "激活占 1 槽" : "不占 5 槽"}</span>
    </span>
  );
}

export function SkillSourceBadge({
  source,
  id,
  organization,
  sourceKind,
}: {
  source: AgentSkillCatalogEntry["source"];
  id?: string;
  organization?: boolean;
  sourceKind?: string;
}) {
  return <SkillBadges meta={classifySkillDisplay({ id, source, organization, sourceKind })} />;
}

export function SkillCard({
  entry,
  busy,
  openSkill,
  sourceKind,
}: {
  entry: AgentSkillCatalogEntry;
  busy: boolean;
  openSkill: (entry: AgentSkillCatalogEntry) => void;
  sourceKind?: string;
}) {
  const meta = classifySkillDisplay({ ...entry, sourceKind });
  if (meta.hiddenInCatalog) return null;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void openSkill(entry)}
      className="flex min-w-0 flex-col items-stretch gap-3 whitespace-normal rounded-xl border bg-card p-4 text-start hover:border-foreground/25 hover:bg-accent"
    >
      <span className="flex w-full items-center justify-between gap-3">
        <span className="min-w-0 truncate text-body font-medium text-foreground" dir="auto">
          {entry.source === "user" ? entry.name : catalogText(entry.name)}
        </span>
        <span className="flex shrink-0 items-center gap-2 text-caption text-muted-foreground">
          <AvailabilityLabel availability={entry.availability} />
        </span>
      </span>
      <span className="line-clamp-2 h-10 text-body-sm leading-5 text-muted-foreground" dir="auto">
        {entry.source === "user" ? entry.description : catalogText(entry.description)}
      </span>
      <span className="mt-auto flex flex-wrap items-center justify-between gap-2">
        <SkillBadges meta={meta} />
        <span className="text-label text-tone-jade">查看详情</span>
      </span>
    </button>
  );
}
