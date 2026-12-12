import { Plural, Trans, useLingui } from "@lingui/react/macro";
import type { CapabilityInstall, PluginMarketplaceEntry } from "@rakazo/contracts";
import { PluginPreviewSchema } from "@rakazo/contracts";
import { installedPluginParts, installedPluginSelection, matchesPluginQuery } from "@rakazo/core";
import { pluginDescriptionLabel } from "@rakazo/i18n/plugin-catalog";
import {
  Button,
  Field,
  FieldLabel,
  Input,
  SectionHeading,
  Spinner,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { useState } from "react";
import { useSpaceQueries } from "../../lib/query/query";
import type { Bot } from "@rakazo/contracts";
import { AgentSkills } from "../../pages/space/KnowledgeSection";
import { BotTrainingIndex } from "./native-skill-training";
import { OfficialSkills } from "./official-skills";
import type { PluginSelection } from "./plugin-marketplace";
import {
  PluginDetail,
  PluginLogo,
  PluginRow,
  pluginSelection,
  ROW_HOVER,
} from "./plugin-marketplace";

const NO_ENTRIES: PluginMarketplaceEntry[] = [];
const NO_SERVERS: never[] = [];
const NOT_ASSIGNED = new Set<string>();

function skillCount(install: CapabilityInstall) {
  const parsed = PluginPreviewSchema.safeParse(install.config);
  return parsed.success ? parsed.data.skills.length : 0;
}

/** Your skills in this space, the skills plugins added, and skill packs to browse. */
export function SkillsPanel({ bots = [], activeBotId, openChat }: { bots?: Bot[]; activeBotId?: string; openChat?: (bot: Bot) => void } = {}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const center = import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1";
  const [source, setSource] = useState<"官方" | "第三方" | "自建" | "Bot 自训练">("官方");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<PluginSelection | null>(null);
  const [importing, setImporting] = useState(false);
  const [gitSource, setGitSource] = useState("");
  const browsePacks = !center || source === "第三方" || importing || Boolean(selection);
  const catalog = useQuery({ ...queries.marketplace.catalog.queryOptions({ input: { query: "" }, staleTime: 60_000 }), enabled: browsePacks });
  const installs = useQuery({...queries.capabilities.list.queryOptions(), enabled: browsePacks});
  const packs = (catalog.data?.entries ?? NO_ENTRIES).filter(
    (entry) => !entry.hasConnector && matchesPluginQuery(entry, query, "", pluginDescriptionLabel),
  );
  const pluginInstalls = (installs.data ?? []).filter((row) => row.kind === "plugin");
  const skillSets = pluginInstalls.filter(
    (row) => installedPluginParts(row.config).includes("skills") && skillCount(row) > 0,
  );
  const catalogEntries = catalog.data?.entries ?? NO_ENTRIES;
  function installedSelection(install: CapabilityInstall): PluginSelection {
    return installedPluginSelection(install, catalogEntries);
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queries.capabilities.key() }),
      queryClient.invalidateQueries({ queryKey: queries.agentSkills.key() }),
    ]);
  }

  function back(onBack: () => void) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="-ms-2 text-muted-foreground"
        aria-label={t`Back`}
        onClick={onBack}
      >
        <ChevronLeft />
      </Button>
    );
  }

  function content() {
    if (selection)
      return (
        <PluginDetail
          key={selection.installId ?? selection.installedSource}
          selection={selection}
          installs={pluginInstalls}
          servers={NO_SERVERS}
          assigned={NOT_ASSIGNED}
          skillsOnly
          onBack={() => setSelection(null)}
          onChanged={refresh}
        />
      );
    if (importing)
      return (
        <div data-testid="skills-git-import" className="max-w-xl space-y-6">
          <div className="flex items-center gap-2">
            {back(() => setImporting(false))}
            <SectionHeading as="h2" variant="heading">
              <Trans>From GitHub</Trans>
            </SectionHeading>
          </div>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const source = gitSource.trim().replace(/\/$/, "");
              if (!source) return;
              setSelection({
                source,
                installedSource: source,
                name: source.split("/").pop() ?? source,
              });
            }}
          >
            <Field>
              <FieldLabel htmlFor="skills-git-url">
                <Trans>Plugin GitHub URL</Trans>
              </FieldLabel>
              <Input
                id="skills-git-url"
                value={gitSource}
                onChange={(event) => setGitSource(event.target.value)}
                placeholder="https://github.com/owner/plugin"
                maxLength={2048}
                autoFocus
              />
            </Field>
            <Button type="submit" disabled={!gitSource.trim()}>
              <Trans>Preview</Trans>
            </Button>
          </form>
        </div>
      );
    if (center && source === "官方") return <OfficialSkills/>;
    if (center && source === "Bot 自训练") return <BotTrainingIndex bots={bots} activeBotId={activeBotId} openChat={openChat}/>;
    if (center && source === "自建") return <AgentSkills key="user-skills" sourceFilter="user"/>;
    return (
      <div className="space-y-8">
        {!center && <section data-testid="your-skills">
          <h3 className="mb-2 px-2.5 text-body font-medium text-muted-foreground">
            <Trans>Your skills</Trans>
          </h3>
          <div className="px-2.5">
            <AgentSkills />
          </div>
        </section>}
        {installs.isLoadingError ? (
          <div
            role="alert"
            className="mx-2.5 flex flex-wrap items-center gap-3 text-body text-muted-foreground"
          >
            <Trans>Could not load installed skill packs.</Trans>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void installs.refetch({ cancelRefetch: false })}
            >
              <Trans>Retry</Trans>
            </Button>
          </div>
        ) : null}
        {skillSets.length ? (
          <section data-testid="plugin-skill-sets">
            <h3 className="mb-2 px-2.5 text-body font-medium text-muted-foreground">
              <Trans>Plugins</Trans>
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {skillSets.map((install) => {
                const set = installedSelection(install);
                return (
                  <button
                    key={install.id}
                    type="button"
                    data-testid="plugin-skill-set"
                    onClick={() => setSelection(set)}
                    className={`flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2 text-start focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${ROW_HOVER}`}
                  >
                    <PluginLogo name={set.name} logo={set.logo} site={set.site} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-lg font-medium">{set.name}</span>
                      <span className="block truncate text-body-sm text-muted-foreground">
                        {install.organization ? (
                          <Trans>Organization</Trans>
                        ) : (
                          <Plural value={skillCount(install)} one="# skill" other="# skills" />
                        )}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}
        <section data-testid="skill-packs-section">
          <h3 className="mb-2 px-2.5 text-body font-medium text-muted-foreground">
            <Trans>Browse</Trans>
          </h3>
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t`Search skills`}
            placeholder={t`Search skills`}
            maxLength={200}
            size="xl"
            className="mb-5"
          />
          {catalog.isPending ? (
            <div className="grid place-items-center py-10">
              <Spinner className="size-5 text-muted-foreground" aria-label={t`Loading…`} />
            </div>
          ) : null}
          {catalog.error || catalog.data?.unavailableRegistries.length ? (
            <div
              role="alert"
              className="mb-4 flex items-center gap-3 text-body text-muted-foreground"
            >
              <Trans>Some plugins could not be loaded.</Trans>
              <Button variant="outline" size="sm" onClick={() => void catalog.refetch()}>
                <Trans>Retry</Trans>
              </Button>
            </div>
          ) : null}
          <div data-testid="skill-packs" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {packs.map((entry) => {
              const pack = pluginSelection(entry);
              return (
                <PluginRow
                  key={entry.id}
                  name={entry.displayName}
                  description={entry.description}
                  logo={entry.logo}
                  site={pack.site}
                  installed={pluginInstalls.some((row) => row.source === entry.installedSource)}
                  onOpen={() => setSelection(pack)}
                />
              );
            })}
          </div>
          {!catalog.isPending &&
          !catalog.error &&
          !catalog.data?.unavailableRegistries.length &&
          query.trim() !== "" &&
          packs.length === 0 ? (
            <p role="status" className="text-muted-foreground/80">
              <Trans>No skills match your search.</Trans>
            </p>
          ) : null}
        </section>
      </div>
    );
  }

  return <>
    {!selection && !importing && <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-7">
      {center && <nav aria-label="技能来源" className="flex items-center gap-1">{(["官方","第三方","自建","Bot 自训练"] as const).map(tab=><Button type="button" key={tab} variant={source===tab?"secondary":"ghost"} size="sm" aria-pressed={source===tab} onClick={()=>setSource(tab)}>{tab==="Bot 自训练"?tab:tab+"技能"}</Button>)}</nav>}
      {(!center || source==="第三方") && <Button className="ms-auto" variant="ghost" size="sm" onClick={()=>setImporting(true)}><Trans>From GitHub</Trans></Button>}
    </div>}
    <div className="rk-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-7 sm:py-5">{content()}</div>
  </>;
}
