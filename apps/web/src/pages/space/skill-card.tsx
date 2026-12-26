import { Trans } from "@lingui/react/macro";
import type { AgentSkillCatalogEntry } from "@rakazo/contracts";
import { classifySkillDisplay } from "@rakazo/contracts";
import { catalogText } from "@rakazo/i18n/plugin-catalog";
import { Badge, Button } from "@rakazo/ui-web";
import { AvailabilityLabel } from "../../components/integrations/space-availability";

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
  if (source === "plugin") {
    return (
      <Badge
        variant="secondary"
        className="rounded-full px-1.5 py-0 text-caption font-normal text-muted-foreground"
      >
        <Trans>Plugin</Trans>
      </Badge>
    );
  }
  const classified = classifySkillDisplay({ id, source, organization, sourceKind });
  return (
    <Badge
      variant="secondary"
      className="rounded-full px-1.5 py-0 text-caption font-normal text-muted-foreground"
    >
      {classified.badge}
    </Badge>
  );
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
  return (
    <Button
      variant="ghost"
      type="button"
      disabled={busy}
      onClick={() => void openSkill(entry)}
      className="flex h-auto min-w-0 flex-col items-stretch gap-3 whitespace-normal rounded-xl border bg-card p-4 text-start hover:border-foreground/25 hover:bg-accent"
    >
      <span className="flex w-full items-center justify-between gap-3">
        <span className="min-w-0 truncate text-body font-medium text-foreground" dir="auto">
          {entry.source === "user" ? entry.name : catalogText(entry.name)}
        </span>
        <span className="flex max-w-[52%] items-center gap-2 overflow-hidden text-caption text-muted-foreground">
          <AvailabilityLabel availability={entry.availability} />
          <SkillSourceBadge
            source={entry.source}
            id={entry.id}
            organization={entry.organization}
            sourceKind={sourceKind}
          />
        </span>
      </span>
      <span className="line-clamp-2 h-10 text-body-sm leading-5 text-muted-foreground" dir="auto">
        {entry.source === "user" ? entry.description : catalogText(entry.description)}
      </span>
      <span className="mt-auto text-label text-tone-jade">查看详情</span>
    </Button>
  );
}
