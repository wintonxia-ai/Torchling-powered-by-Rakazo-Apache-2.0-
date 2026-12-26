import { BotAvatar, Button } from "@rakazo/ui-web";
import { ChevronDown, ChevronRight, MessagesSquare, Plus, Star } from "lucide-react";
import type { ReactNode } from "react";
import { lazy, Suspense, useEffect, useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BotPreview } from "./bot-preview";
import type { Card, Roster } from "./target";
import { destination, PUBLIC_BOTS_GROUP_ID } from "./target";

const AiOrgRoundtableHost = lazy(() =>
  import("./AiOrgRoundtableDialog").then((mod) => ({ default: mod.AiOrgRoundtableHost })),
);

type Group = { id: string; name: string; cards: Card[] };
type Peek = { anchor: HTMLAnchorElement; path: string; keyboard: boolean };

const HARD_CABIN =
  "my-1 flex min-w-0 flex-col overflow-hidden rounded-lg border border-solid border-border/70 bg-muted/20 p-0.5";
const DASHED_ORG_ZONE =
  "ms-2 mt-1 min-w-0 overflow-hidden rounded-lg border border-dashed border-border/70 p-1";

function groupId(c: Card, publicBotIds?: ReadonlySet<string>) {
  if (c.mode === "public" || publicBotIds?.has(c.botId)) return PUBLIC_BOTS_GROUP_ID;
  if (c.teamId) return `team/${c.teamId}`;
  if (c.mode === "private") return "personal";
  if (c.mode === "project") return `work/${c.spaceId}`;
  return `work/${c.business ?? c.spaceId}`;
}

function isOrgGroup(id: string) {
  return id.startsWith("team/");
}

function cabinBadge(id: string, cards: Card[]) {
  if (id === PUBLIC_BOTS_GROUP_ID) return "🔒 硬隔离 企业公共";
  if (id === "personal") return "🔒 仅本人 单物理盘";
  const projectish = cards.some(
    (card) =>
      card.mode === "project" || card.business === "project" || card.business === card.spaceId,
  );
  return projectish ? "🔒 硬隔离 项目成员" : "🔒 硬隔离 企业公共";
}

function cabinTitle(group: Group) {
  return group.id === "personal" ? "我的私人空间" : group.name;
}

export function directoryGroups(roster: Roster, term: string) {
  const groups = new Map<string, Group>();
  const publicList = roster.publicBots ?? [];
  const supervisionByBotId = new Map<string, Card>();
  for (const c of roster.supervision) {
    if (!supervisionByBotId.has(c.botId)) supervisionByBotId.set(c.botId, c);
  }
  const mergedPublicBotIds = new Set<string>();
  if (publicList.length) {
    const publicCards: Card[] = [];
    for (const pub of publicList) {
      if (mergedPublicBotIds.has(pub.botId)) continue;
      mergedPublicBotIds.add(pub.botId);
      const supervised = supervisionByBotId.get(pub.botId);
      publicCards.push(supervised ?? pub);
    }
    if (publicCards.length) {
      groups.set(PUBLIC_BOTS_GROUP_ID, {
        id: PUBLIC_BOTS_GROUP_ID,
        name: "企业公共 Bot",
        cards: publicCards,
      });
    }
  }
  for (const c of roster.supervision) {
    if (mergedPublicBotIds.has(c.botId)) continue;
    const id = groupId(c);
    const group = groups.get(id) ?? { id, name: c.workspace ?? "工作空间", cards: [] };
    group.cards.push(c);
    groups.set(id, group);
  }
  const projectBots = roster.projectBots ?? [];
  for (const c of projectBots) {
    if (mergedPublicBotIds.has(c.botId) || supervisionByBotId.has(c.botId)) continue;
    const id = `work/${c.spaceId}`;
    const group = groups.get(id) ?? { id, name: c.workspace ?? "项目空间", cards: [] };
    group.cards.push(c);
    groups.set(id, group);
  }
  groups.set("personal", {
    id: "personal",
    name: roster.personal[0]?.workspace ?? "私人空间",
    cards: roster.personal,
  });
  for (const team of roster.organizations) {
    const id = `team/${team.teamId}`;
    groups.set(id, {
      id,
      name: team.bots[0]?.workspace ?? team.name.replace(/^我的/u, ""),
      cards: team.bots,
    });
  }
  // Public bots appear in the top collapsible group; project bots run in the business space.
  function rank(group: Group) {
    if (group.id === PUBLIC_BOTS_GROUP_ID) return -1;
    if (group.id.startsWith("team/")) return 3;
    if (group.id === "personal") return 2;
    const c = group.cards[0];
    return c?.business && c.business !== c.spaceId ? 0 : 1;
  }
  return [...groups.values()]
    .filter((g) => g.cards.length)
    .sort((l, r) => rank(l) - rank(r))
    .flatMap((group) => {
      if (!term || group.name.toLowerCase().includes(term)) return [group];
      const cards = group.cards.filter((c) =>
        [c.name, c.label, c.mode === "supervision" ? "监管" : ""].some((value) =>
          value.toLowerCase().includes(term),
        ),
      );
      return cards.length ? [{ ...group, cards }] : [];
    });
}

function highlight(name: string, term: string) {
  const at = name.toLowerCase().indexOf(term);
  if (!term || at < 0) return name;
  return (
    <span className="text-tone-gold">
      {name.slice(0, at)}
      <mark className="rounded-sm bg-tone-gold/20 text-foreground">
        {name.slice(at, at + term.length)}
      </mark>
      {name.slice(at + term.length)}
    </span>
  );
}

export function AvatarGrid({
  roster,
  selected,
  filter,
  close,
  createBot,
  onSelectPublicBot,
}: {
  roster: Roster;
  selected?: Card;
  filter: string;
  close: () => void;
  createBot?: () => void;
  onSelectPublicBot?: (botId: string) => void;
}) {
  const term = filter.trim().toLowerCase();
  const groups = useMemo(() => directoryGroups(roster, term), [roster, term]);
  const publicBotIds = useMemo(
    () => new Set((roster.publicBots ?? []).map((card) => card.botId)),
    [roster.publicBots],
  );
  const selectedPath = selected && destination(selected);
  const active = selected && groupId(selected, publicBotIds);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [hiddenMatches, setHiddenMatches] = useState<string[]>([]);
  const [peek, show] = useState<Peek>();
  const [roundtableHost, setRoundtableHost] = useState(false);
  const tip = useId();
  useEffect(() => {
    if (!active) return;
    setCollapsed((ids) => {
      const expand = new Set([active]);
      if (active.startsWith("team/")) expand.add("personal");
      const next = ids.filter((id) => !expand.has(id));
      return next.length === ids.length ? ids : next;
    });
  }, [active]);
  useEffect(() => {
    setHiddenMatches([]);
    show(undefined);
  }, [term]);
  const hidden = term ? hiddenMatches : collapsed;
  const toggle = term ? setHiddenMatches : setCollapsed;
  const dismiss = () => show(undefined);
  const create = createBot && (
    <Button
      size="sm"
      variant="secondary"
      className="shrink-0 text-tone-gold hover:bg-tone-gold/10"
      title="新建私人 Bot"
      aria-label="新建私人 Bot"
      onClick={() => {
        dismiss();
        createBot();
      }}
    >
      <Plus aria-hidden="true" />
      新建 Bot
    </Button>
  );
  const orgGroups = groups.filter((group) => isOrgGroup(group.id));
  const cabinGroups = groups.filter((group) => !isOrgGroup(group.id));
  const personalGroup = cabinGroups.find((group) => group.id === "personal");
  const showPersonal = Boolean(personalGroup || orgGroups.length);
  const personalCabin: Group = personalGroup ?? {
    id: "personal",
    name: roster.personal[0]?.workspace ?? "私人空间",
    cards: [],
  };

  function renderCards(cards: Card[], isPublicGroup: boolean) {
    if (!cards.length) {
      return <p className="px-2 py-1.5 text-label text-muted-foreground">暂无可用的 Bot</p>;
    }
    return (
      <div
        data-testid={isPublicGroup ? "public-bots-list" : undefined}
        className={
          isPublicGroup
            ? "flex flex-col gap-0.5"
            : "grid grid-cols-3 gap-px @min-[244px]:grid-cols-4 @min-[320px]:grid-cols-5"
        }
      >
        {cards.map((card) => {
          const path = destination(card);
          const current =
            selectedPath === path ||
            (isPublicGroup && selected?.mode === "public" && card.botId === selected.botId);
          const preview = peek?.path === path && peek.anchor.isConnected ? peek : undefined;
          return (
            <Link
              key={path}
              to={path}
              preventScrollReset
              data-bot={card.botId}
              data-avatar={card.avatarSet}
              data-shape={card.shape}
              data-mode={card.mode}
              aria-current={current ? "page" : undefined}
              aria-describedby={preview ? tip : undefined}
              onPointerEnter={(e) => {
                if (e.pointerType !== "touch")
                  show({ anchor: e.currentTarget, path, keyboard: false });
              }}
              onPointerLeave={() => {
                if (preview && !preview.keyboard) dismiss();
              }}
              onFocus={(e) => {
                if (e.currentTarget.matches(":focus-visible"))
                  show({ anchor: e.currentTarget, path, keyboard: true });
              }}
              onBlur={() => {
                if (preview) dismiss();
              }}
              onClick={(e) => {
                dismiss();
                close();
                if (
                  card.mode === "public" &&
                  onSelectPublicBot &&
                  !e.metaKey &&
                  !e.ctrlKey &&
                  !e.shiftKey &&
                  !e.altKey &&
                  e.button === 0
                ) {
                  e.preventDefault();
                  onSelectPublicBot(card.botId);
                }
              }}
              className={
                isPublicGroup
                  ? "flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-start outline-none ring-inset transition-colors hover:bg-card/80 hover:ring-1 hover:ring-foreground/15 focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-tone-gold/15 aria-[current=page]:ring-1 aria-[current=page]:ring-tone-gold/40"
                  : "flex min-w-0 flex-col items-center rounded-lg p-px text-center outline-none ring-inset transition-colors hover:bg-card/80 hover:ring-1 hover:ring-foreground/15 focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-tone-gold/15 aria-[current=page]:ring-1 aria-[current=page]:ring-tone-gold/40"
              }
            >
              <div className={isPublicGroup ? "relative shrink-0" : "relative"}>
                <BotAvatar
                  activity="idle"
                  size={isPublicGroup ? 28 : 38}
                  identity={card.botId}
                  color={card.color}
                  avatarSet={card.avatarSet}
                  className="overflow-hidden rounded-full"
                />
                {card.leader && (
                  <span
                    role="img"
                    aria-label={card.label}
                    className="absolute -end-0.5 bottom-0 grid size-3.5 place-items-center rounded-full bg-tone-gold text-primary-foreground ring-2 ring-sidebar brightness-150 dark:brightness-100"
                  >
                    <Star className="size-2.5 fill-current" />
                  </span>
                )}
                {card.unread > 0 && (
                  <span
                    role="img"
                    aria-label={`${card.unread} 条未读`}
                    className={`absolute end-0 size-2.5 rounded-full bg-destructive-fill ring-2 ring-sidebar ${card.leader ? "top-0" : "bottom-0"}`}
                  />
                )}
              </div>
              <span
                className={
                  isPublicGroup
                    ? "min-w-0 flex-1 truncate text-body-sm font-medium"
                    : "w-full min-w-0 truncate text-label"
                }
                title={card.name}
              >
                {highlight(card.name, term)}
              </span>
              {isPublicGroup && card.mode === "supervision" && (
                <span
                  data-testid="supervision-badge"
                  className="shrink-0 rounded-full bg-tone-jade/15 px-1.5 py-px text-caption leading-tight font-medium text-tone-jade"
                >
                  监管
                </span>
              )}
              <span className="sr-only">
                {card.workspace} {card.label}
              </span>
              {preview && (
                <BotPreview
                  id={tip}
                  card={card}
                  anchor={preview.anchor}
                  keyboard={preview.keyboard}
                  dismiss={dismiss}
                />
              )}
            </Link>
          );
        })}
      </div>
    );
  }

  function renderHeading(
    group: Group,
    folded: boolean,
    extras?: ReactNode,
    nestedOrgs: Group[] = [],
  ) {
    const title = cabinTitle(group);
    const badge = !isOrgGroup(group.id) ? cabinBadge(group.id, group.cards) : undefined;
    const count =
      group.id === "personal"
        ? group.cards.length + nestedOrgs.reduce((sum, item) => sum + item.cards.length, 0)
        : group.cards.length;
    return (
      <>
        <div className="flex min-w-0 items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
            aria-expanded={!folded}
            className="min-w-0 flex-1 justify-start px-1.5 text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground aria-expanded:hover:bg-accent aria-expanded:hover:text-foreground"
            onClick={() =>
              toggle(folded ? hidden.filter((key) => key !== group.id) : [...hidden, group.id])
            }
          >
            <span className="min-w-0 truncate font-medium" title={title}>
              {highlight(title, term)}
            </span>
            <span
              data-testid={
                group.id === PUBLIC_BOTS_GROUP_ID
                  ? "public-bots-count"
                  : group.id === "personal"
                    ? "personal-bots-count"
                    : undefined
              }
              className="ms-auto shrink-0 text-caption tabular-nums"
            >
              {count}
            </span>
            {folded ? <ChevronRight /> : <ChevronDown />}
          </Button>
          {extras}
          {group.id === "personal" && create}
        </div>
        {badge ? (
          <p className="truncate px-1.5 pb-0.5 text-caption text-muted-foreground" title={badge}>
            {badge}
          </p>
        ) : null}
      </>
    );
  }

  function openRoundtable(group: Group) {
    const team = roster.organizations.find((item) => item.teamId === group.id.slice(5));
    if (!team) return;
    void import("./AiOrgRoundtableDialog").then((mod) => {
      mod.openAiOrgRoundtable({
        uid: roster.uid,
        teamId: team.teamId,
        spaceId: team.spaceId,
        name: group.name,
      });
      setRoundtableHost(true);
    });
  }

  function roundtableButton(group: Group) {
    return (
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="shrink-0"
        aria-label="圆桌讨论"
        title={`圆桌讨论「${group.name}」`}
        onClick={() => openRoundtable(group)}
      >
        <MessagesSquare aria-hidden="true" />
        <span className="truncate">圆桌讨论</span>
      </Button>
    );
  }

  function renderOrgGroup(group: Group) {
    const folded = hidden.includes(group.id);
    const canRoundtable = group.cards.some(
      (card) => card.mode === "organization" && !card.assignmentId,
    );
    return (
      <section key={group.id} aria-label={group.name} className="flex min-w-0 flex-col">
        {renderHeading(group, folded, canRoundtable ? roundtableButton(group) : null)}
        {!folded && renderCards(group.cards, false)}
      </section>
    );
  }

  function renderCabin(group: Group, nestedOrgs: Group[] = []) {
    const folded = hidden.includes(group.id);
    const isPublicGroup = group.id === PUBLIC_BOTS_GROUP_ID;
    return (
      <section
        key={group.id}
        aria-label={group.name}
        data-testid={isPublicGroup ? "public-bots-group" : undefined}
        data-cabin="hard"
        className={HARD_CABIN}
      >
        {renderHeading(group, folded, undefined, nestedOrgs)}
        {!folded && (
          <>
            {group.cards.length || !nestedOrgs.length
              ? renderCards(group.cards, isPublicGroup)
              : null}
            {group.id === "personal" && nestedOrgs.length ? (
              <section className={DASHED_ORG_ZONE} aria-label="私人 AI 组织专区">
                <div className="flex min-w-0 flex-wrap items-center gap-1 px-1 py-1 text-label text-muted-foreground">
                  <span className="min-w-0 truncate">┈ 私人 AI 组织专区</span>
                  <span className="min-w-0 truncate">🔗 共用私人盘</span>
                </div>
                {nestedOrgs.map((org) => renderOrgGroup(org))}
              </section>
            ) : null}
          </>
        )}
      </section>
    );
  }

  return (
    <div className="space-y-1 px-2 pb-2">
      {!showPersonal && create}
      {!groups.length && !orgGroups.length && (term || !create) && (
        <p className="px-2 py-2 text-label text-muted-foreground">无匹配项</p>
      )}
      {cabinGroups.map((group) =>
        group.id === "personal" ? renderCabin(group, orgGroups) : renderCabin(group),
      )}
      {!personalGroup && orgGroups.length ? renderCabin(personalCabin, orgGroups) : null}
      {roundtableHost ? (
        <Suspense fallback={null}>
          <AiOrgRoundtableHost />
        </Suspense>
      ) : null}
    </div>
  );
}
