import { useLingui } from "@lingui/react/macro";
import { SectionHeading } from "@rakazo/ui-web";
import { EntryListItem } from "./EntryListItem";
import { workbenchSessions } from "./model";
import type { ConversationEntry } from "./types";

export function WorkbenchEntryList({
  sessions,
  onOpenConversation,
}: {
  sessions: readonly ConversationEntry[];
  onOpenConversation: (conversationId: string) => void;
}) {
  const { t } = useLingui();
  const personal = workbenchSessions(sessions);
  const ungrouped = personal.filter((entry) => !entry.group);
  const named = new Map<string, ConversationEntry[]>();
  for (const entry of personal) {
    if (!entry.group) continue;
    const bucket = named.get(entry.group);
    if (bucket) bucket.push(entry);
    else named.set(entry.group, [entry]);
  }
  const sessionRow = (entry: ConversationEntry) => (
    <EntryListItem
      key={entry.conversationId}
      entry={entry}
      preview={entry.botScope === "private-assistant" ? t`私人主 Bot` : t`私人 Bot`}
      onOpen={() => onOpenConversation(entry.conversationId)}
    />
  );
  return (
    <section aria-label={t`工作台`} className="min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <SectionHeading as="h2" variant="heading">{t`工作台`}</SectionHeading>
        </header>
        <div>
          <SectionHeading as="h3" variant="title" className="mb-1">{t`个人会话`}</SectionHeading>
          <p className="mb-2 text-body-sm text-muted-foreground">{t`私人助理与私人 Bot`}</p>
          {ungrouped.map(sessionRow)}
        </div>
        {[...named].map(([label, group]) => (
          <div key={label}>
            <SectionHeading as="h3" variant="title" className="mb-2">
              {label}
            </SectionHeading>
            {group.map(sessionRow)}
          </div>
        ))}
      </div>
    </section>
  );
}
