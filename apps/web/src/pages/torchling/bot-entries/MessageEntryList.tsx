import { useLingui } from "@lingui/react/macro";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  SectionHeading,
  ToggleGroup,
  ToggleGroupItem,
} from "@rakazo/ui-web";
import { useState } from "react";
import { EntryListItem } from "./EntryListItem";
import { filterBy, messageEntries } from "./model";
import type { ConversationEntry, MessageFilter } from "./types";

function isMessageFilter(value: string | undefined): value is MessageFilter {
  return value === "all" || value === "human" || value === "bot" || value === "group";
}

export function MessageEntryList({
  entries,
  onOpenConversation,
}: {
  entries: readonly ConversationEntry[];
  onOpenConversation: (conversationId: string) => void;
}) {
  const { t } = useLingui();
  const [filter, setFilter] = useState<MessageFilter>("all");
  const rows = filterBy(filter, messageEntries(entries));
  const filters = [
    ["all", t`全部`],
    ["human", t`同事`],
    ["bot", t`公共/项目 Bot`],
    ["group", t`群`],
  ] as const;
  return (
    <section aria-label={t`消息`} className="min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <SectionHeading as="h2" variant="heading">{t`消息`}</SectionHeading>
        </header>
        <ToggleGroup
          size="sm"
          spacing={1}
          variant="segmented"
          value={[filter]}
          onValueChange={([next]) => {
            if (isMessageFilter(next)) setFilter(next);
          }}
        >
          {filters.map(([key, label]) => (
            <ToggleGroupItem key={key} value={key}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {rows.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t`暂无会话`}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          rows.map((entry) => (
            <EntryListItem
              key={entry.conversationId}
              entry={entry}
              onOpen={() => onOpenConversation(entry.conversationId)}
            />
          ))
        )}
      </div>
    </section>
  );
}
