import { Plural, Trans, useLingui } from "@lingui/react/macro";
import type { Bot, CapabilityInstall, PluginMarketplaceEntry } from "@rakazo/contracts";
import {
  classifySkillDisplay,
  PluginPreviewSchema,
  stripBuiltinSkillName,
} from "@rakazo/contracts";
import { governanceSkillCatalog } from "@rakazo/contracts/stage-a";
import {
  installedPluginParts,
  installedPluginSelection,
  matchesPluginQuery,
  refreshQueriesAfterSignal,
} from "@rakazo/core";
import { catalogText, pluginDescriptionLabel } from "@rakazo/i18n/plugin-catalog";
import { Button, Field, FieldLabel, Input, SectionHeading, Spinner } from "@rakazo/ui-web";
import { Empty } from "@rakazo/ui-web/components/ui/empty";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { enterpriseUI } from "../../lib/enterprise";
import { followStream } from "../../lib/query/follow-stream";
import { useQueryUserId, useSpaceQueries } from "../../lib/query/query";
import { selectedSpaceId } from "../../lib/query/rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { AgentSkills } from "../../pages/space/KnowledgeSection";
import { useEnterpriseAdmin } from "../../shell-v3/enterprise-access";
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

function GovernanceSkills({ search, lane }: { search: string; lane?: "official" | "enterprise" }) {
  const term = search.trim().toLowerCase();
  const matches = governanceSkillCatalog.filter(
    ({ skill, name, shortPurpose, guide, description }) => {
      const classified = classifySkillDisplay({ id: skill, name, source: "builtin" });
      if (lane && classified.lane !== lane) return false;
      return [skill, name, shortPurpose, guide, description].some((text) =>
        text.toLowerCase().includes(term),
      );
    },
  );
  if (!matches.length) return null;
  return (
    <details open={!!term} aria-label="组织规则与审批说明" className="px-2.5">
      <summary className="mb-2 cursor-pointer py-2 text-body-sm font-medium">
        组织规则与审批说明（只读）
      </summary>
      <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
        {matches.map(({ skill, name, description, guide }) => {
          const classified = classifySkillDisplay({ id: skill, name, source: "builtin" });
          return (
            <details key={skill} className="rounded-xl border bg-card p-4">
              <summary className="cursor-pointer text-body font-medium">
                {stripBuiltinSkillName(name)}
                <span className="ms-2 text-caption font-normal text-muted-foreground">
                  {classified.badge}
                </span>
                <span className="mt-1 block text-body-sm font-normal text-muted-foreground">
                  {description}
                </span>
              </summary>
              <p className="mt-3 text-body-sm leading-relaxed">{guide}</p>
            </details>
          );
        })}
      </div>
    </details>
  );
}

function skillCount(install: CapabilityInstall) {
  const parsed = PluginPreviewSchema.safeParse(install.config);
  return parsed.success ? parsed.data.skills.length : 0;
}

/** Your skills in this space, the skills plugins added, and skill packs to browse. */
type SkillsProps = {
  bots?: Bot[];
  activeBotId?: string;
  openChat?: (bot: Bot) => void;
};
export function SkillsPanel(props: SkillsProps = {}) {
  const user = useQueryUserId();
  const admin = useEnterpriseAdmin(user ?? null);
  const canImport = !enterpriseUI() || admin;
  // Discard open import and creation forms when the account or role changes.
  return <SkillsContent key={JSON.stringify([user, canImport])} {...props} canImport={canImport} />;
}

function SkillsContent({
  bots = [],
  activeBotId,
  openChat,
  canImport,
}: SkillsProps & { canImport: boolean }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const user = useQueryUserId();
  const space = selectedSpaceId() ?? "";
  const refreshSkills = useCallback(() => {
    for (const queryKey of [
      queries.agentSkills.key(),
      queries.capabilities.key(),
      ["torch-skills", user, space],
    ]) {
      void refreshQueriesAfterSignal(queryClient, { queryKey });
    }
  }, [queries, queryClient, user, space]);
  // setLifecycle publishes "capabilities" to every space in the organization after commit.
  // Use the same space-bound RPC as the list, including when the shell tracks another space.
  useEffect(
    () =>
      followStream(
        (signal) => queries.notifications.subscribe.call(undefined, { signal }),
        (frame) => {
          if (frame.type === "capabilities") refreshSkills();
        },
      ),
    [queries, refreshSkills],
  );
  useEventListener(window, "focus", refreshSkills);
  useEventListener(document, "visibilitychange", () => {
    if (document.visibilityState === "visible") refreshSkills();
  });
  const center = import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1";
  const [source, setSource] = useState<"官方" | "企业" | "第三方" | "自建" | "Bot 自训练">("官方");
  const [category, pick] = useState<"全部" | "官方技能" | "企业技能" | "我的技能" | "三方发现">(
    "全部",
  );
  const [viewingSkill, setViewingSkill] = useState(false);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const discover = canImport && (center || category === "全部" || category === "三方发现");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<PluginSelection | null>(null);
  const [importing, setImporting] = useState(false);
  const [gitSource, setGitSource] = useState("");
  const browsePacks =
    canImport && (!center || source === "第三方" || importing || Boolean(selection));
  const catalog = useQuery({
    ...queries.marketplace.catalog.queryOptions({ input: { query: "" }, staleTime: 60_000 }),
    enabled: browsePacks,
  });
  const hintId = useId();
  const importHint = catalog.isPending
    ? "正在检查外部技能目录，加载完成后可从 GitHub 导入。"
    : catalog.isError || !catalog.data
      ? "外部技能目录加载失败，请重试。目录可用后才能导入。"
      : catalog.data.externalCatalogStatus === "isolated"
        ? "尚未启用外部 GitHub 连接，请联系管理员配置后再导入。"
        : catalog.data.externalCatalogStatus
          ? "外部技能目录暂不可用，请检查 GitHub 连接后重试。"
          : undefined;
  const installs = useQuery({ ...queries.capabilities.list.queryOptions(), enabled: browsePacks });
  const packs = (catalog.data?.entries ?? NO_ENTRIES).filter(
    (entry) =>
      entry.skillCount > 0 &&
      !entry.hasConnector &&
      matchesPluginQuery(entry, query, "", pluginDescriptionLabel),
  );
  const pluginInstalls = (installs.data ?? []).filter((row) => row.kind === "plugin");
  const skillSets = pluginInstalls.filter(
    (row) =>
      row.name.toLowerCase().includes(query.trim().toLowerCase()) &&
      installedPluginParts(row.config).includes("skills") &&
      skillCount(row) > 0,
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
    if (center && source === "官方") return <OfficialSkills lane="official" />;
    if (center && source === "企业") return <OfficialSkills lane="enterprise" />;
    if (center && source === "Bot 自训练")
      return <BotTrainingIndex bots={bots} activeBotId={activeBotId} openChat={openChat} />;
    if (center && source === "自建")
      return (
        <AgentSkills
          key="user-skills"
          canCreate={canImport}
          displayLane="custom"
          onViewChange={setViewingSkill}
        />
      );
    return (
      <div className="mx-auto max-w-6xl space-y-7">
        {!center && (
          <section data-testid="your-skills" hidden={!viewingSkill && category === "三方发现"}>
            {!viewingSkill && (
              <SectionHeading variant="label" className="mb-2 sm:px-2.5">
                <Trans>Your skills</Trans>
              </SectionHeading>
            )}
            <div className="sm:px-2.5">
              <AgentSkills
                onViewChange={setViewingSkill}
                canCreate={canImport}
                actionSlot={slot}
                search={query}
                displayLane={
                  category === "我的技能"
                    ? "custom"
                    : category === "官方技能"
                      ? "official"
                      : category === "企业技能"
                        ? "enterprise"
                        : undefined
                }
              />
            </div>
          </section>
        )}
        {!viewingSkill &&
          !center &&
          (category === "全部" || category === "官方技能" || category === "企业技能") && (
            <GovernanceSkills
              search={query}
              lane={
                category === "官方技能"
                  ? "official"
                  : category === "企业技能"
                    ? "enterprise"
                    : undefined
              }
            />
          )}
        {!viewingSkill && discover && (
          <>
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
                <SectionHeading variant="label" className="mb-2 px-2.5">
                  <Trans>Plugins</Trans>
                </SectionHeading>
                <div className="flex flex-wrap items-stretch gap-3 [&>*]:min-w-0 [&>*]:grow [&>*]:basis-96 [&>button]:border [&>button]:bg-card [&>button]:p-4">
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
                        <PluginLogo name={catalogText(set.name)} logo={set.logo} site={set.site} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-body-lg font-medium">
                            {catalogText(set.name)}
                          </span>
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
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <SectionHeading variant="label">
                  <Trans>Browse</Trans>
                </SectionHeading>{" "}
                {catalog.error || catalog.data?.unavailableRegistries.length ? (
                  <div
                    role="alert"
                    className="flex items-center gap-2 text-caption text-muted-foreground"
                  >
                    <Trans>Some plugins could not be loaded.</Trans>
                    <Button variant="ghost" size="sm" onClick={() => void catalog.refetch()}>
                      <Trans>Retry</Trans>
                    </Button>
                  </div>
                ) : null}
              </div>

              {catalog.data?.externalCatalogStatus === "isolated" && (
                <Empty className="mb-4" role="status">
                  本机未启用外部第三方技能目录。
                  {center && (
                    <Button variant="outline" size="sm" onClick={() => setSource("官方")}>
                      浏览官方技能
                    </Button>
                  )}
                </Empty>
              )}
              {catalog.isPending ? (
                <div className="grid place-items-center py-10">
                  <Spinner className="size-5 text-muted-foreground" aria-label={t`Loading…`} />
                </div>
              ) : null}
              <div
                data-testid="skill-packs"
                className="flex flex-wrap items-stretch gap-3 [&>*]:min-w-0 [&>*]:grow [&>*]:basis-96"
              >
                {packs.map((entry) => {
                  const pack = pluginSelection(entry);
                  return (
                    <PluginRow
                      card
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
              catalog.data?.externalCatalogStatus !== "isolated" &&
              !catalog.data?.unavailableRegistries.length &&
              packs.length === 0 ? (
                <Empty role="status">
                  {query.trim() ? (
                    <Trans>No skills match your search.</Trans>
                  ) : (
                    "当前目录暂无第三方技能包。"
                  )}
                </Empty>
              ) : null}
            </section>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      {!viewingSkill && !selection && !importing && (
        <div className="mx-auto flex w-full max-w-6xl shrink-0 flex-wrap items-center gap-3 px-4 pt-4 sm:px-7">
          {!center && (
            <nav
              className="flex max-w-full flex-wrap gap-1 rounded-xl bg-muted p-1"
              aria-label="技能分类"
            >
              {(["全部", "官方技能", "企业技能", "我的技能", "三方发现"] as const)
                .filter((c) => canImport || c !== "三方发现")
                .map((c) => (
                  <Button
                    key={c}
                    size="sm"
                    variant="ghost"
                    className="rounded-full aria-pressed:bg-card aria-pressed:text-tone-jade aria-pressed:shadow-sm"
                    aria-pressed={category === c}
                    onClick={() => pick(c)}
                  >
                    {c}
                  </Button>
                ))}
            </nav>
          )}
          {(!center || source === "第三方") && (
            <>
              {" "}
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={t`Search skills`}
                placeholder={t`Search skills`}
                maxLength={200}
                size="lg"
                className="min-w-36 max-w-md flex-1 rounded-full"
              />
              <div className="ms-auto" ref={setSlot} />
            </>
          )}
          {center && (
            <nav
              aria-label="技能来源"
              className="flex max-w-full flex-wrap items-center gap-1 rounded-xl border bg-muted p-1"
            >
              {(["官方", "企业", "第三方", "自建", "Bot 自训练"] as const)
                .filter((tab) => canImport || tab !== "第三方")
                .map((tab) => (
                  <Button
                    type="button"
                    key={tab}
                    className="shrink-0 rounded-full aria-pressed:bg-card aria-pressed:text-tone-jade aria-pressed:shadow-sm"
                    variant={source === tab ? "secondary" : "ghost"}
                    size="sm"
                    aria-pressed={source === tab}
                    onClick={() => setSource(tab)}
                  >
                    {tab === "Bot 自训练" ? tab : `${tab}技能`}
                  </Button>
                ))}
            </nav>
          )}
          {canImport && (!center || source === "第三方") && (
            <details className="min-w-0 max-w-full text-body-sm">
              <summary className="cursor-pointer py-2 font-medium">高级导入</summary>
              <span
                className="inline-flex max-w-full flex-wrap items-center gap-2"
                title={importHint}
              >
                <Button
                  variant="outline"
                  size="sm"
                  title={importHint}
                  className="disabled:bg-muted disabled:text-muted-foreground disabled:opacity-75"
                  aria-describedby={importHint ? hintId : undefined}
                  aria-disabled={Boolean(importHint)}
                  disabled={Boolean(importHint)}
                  onClick={() => setImporting(true)}
                >
                  从 GitHub 导入
                </Button>
                {importHint && (
                  <span id={hintId} className="text-label text-muted-foreground">
                    {importHint}
                  </span>
                )}
              </span>
            </details>
          )}
        </div>
      )}
      <div className="rk-scroll @container min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-4 sm:px-7 sm:py-5">
        {content()}
      </div>
    </>
  );
}
