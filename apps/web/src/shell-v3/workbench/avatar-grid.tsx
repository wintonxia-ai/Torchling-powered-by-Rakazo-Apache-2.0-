import { BotAvatar, Button } from "@rakazo/ui-web";
import { ChevronDown, ChevronRight, Plus, Star } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BotPreview } from "./bot-preview";
import type { Card, Roster } from "./target";
import { destination } from "./target";

type Group = { id: string; name: string; cards: Card[] };
type Peek = { anchor: HTMLAnchorElement; path: string; keyboard: boolean };

function groupId(c: Card) {
  if (c.teamId) return `team/${c.teamId}`;
  if (c.mode === "private") return "personal";
  return `work/${c.business ?? c.spaceId}`;
}

export function directoryGroups(roster: Roster, term: string) {
  const groups = new Map<string, Group>();
  for (const c of roster.supervision) {
    const id = groupId(c);
    const group = groups.get(id) ?? { id, name: c.workspace ?? "工作空间", cards: [] };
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
      name: team.bots[0]?.workspace ?? `${team.name.replace(/^我的/u, "")}的工作空间`,
      cards: team.bots,
    });
  }
  // Public bots use a separate service resource. Project bots run in the business space.
  function rank(group: Group) {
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
        [c.name, c.label].some((value) => value.toLowerCase().includes(term)),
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
}: {
  roster: Roster;
  selected?: Card;
  filter: string;
  close: () => void;
  createBot?: () => void;
}) {
  const term = filter.trim().toLowerCase();
  const groups = useMemo(() => directoryGroups(roster, term), [roster, term]);
  const selectedPath = selected && destination(selected);
  const active = selected && groupId(selected);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [hiddenMatches, setHiddenMatches] = useState<string[]>([]);
  const [peek, show] = useState<Peek>();
  const tip = useId();
  useEffect(() => {
    if (active)
      setCollapsed((ids) => (ids.includes(active) ? ids.filter((id) => id !== active) : ids));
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
  return (
    <div className="space-y-1 px-2 pb-2">
      {!groups.some((group) => group.id === "personal") && create}
      {!groups.length && (term || !create) && (
        <p className="px-2 py-2 text-label text-muted-foreground">无匹配项</p>
      )}
      {groups.map(({ id, name, cards }) => {
        const folded = hidden.includes(id);
        return (
          <section key={id} aria-label={name} className="flex flex-col">
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="xs"
                aria-expanded={!folded}
                className="min-w-0 flex-1 justify-start px-1.5 text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground aria-expanded:hover:bg-accent aria-expanded:hover:text-foreground"
                onClick={() =>
                  toggle(folded ? hidden.filter((key) => key !== id) : [...hidden, id])
                }
              >
                <span className="truncate font-medium" title={name}>
                  {highlight(name, term)}
                </span>
                <span className="ms-auto shrink-0 text-caption tabular-nums">{cards.length}</span>
                {folded ? <ChevronRight /> : <ChevronDown />}
              </Button>
              {id === "personal" && create}
            </div>
            {!folded &&
              (!cards.length ? (
                <p className="px-2 py-1.5 text-label text-muted-foreground">暂无可用的 Bot</p>
              ) : (
                <div className="grid grid-cols-3 gap-px @min-[244px]:grid-cols-4 @min-[320px]:grid-cols-5">
                  {cards.map((card) => {
                    const path = destination(card);
                    const current = selectedPath === path;
                    const preview =
                      peek?.path === path && peek.anchor.isConnected ? peek : undefined;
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
                        onClick={() => {
                          dismiss();
                          close();
                        }}
                        className="flex min-w-0 flex-col items-center rounded-lg p-px text-center outline-none ring-inset transition-colors hover:bg-card/80 hover:ring-1 hover:ring-foreground/15 focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-tone-gold/15 aria-[current=page]:ring-1 aria-[current=page]:ring-tone-gold/40"
                      >
                        <div className="relative">
                          <BotAvatar
                            activity="idle"
                            size={38}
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
                        <span className="w-full truncate text-label" title={card.name}>
                          {highlight(card.name, term)}
                        </span>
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
              ))}
          </section>
        );
      })}
    </div>
  );
}
