import type { Bot } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { Suspense, useId, useState } from "react";
import { ErrorBoundary, SectionLoadFailed } from "../../components/ErrorBoundary";
import { lazyComponent } from "../../lib/platform/preload-recovery";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { DescriptionGroup } from "../../pages/shell/bots/bot-settings-sections";
import { InstructionSettings } from "../../pages/shell/bots/instruction-settings";

const KnowledgeSection = lazyComponent(() =>
  import("../../pages/space/KnowledgeSection").then((m) => m.KnowledgeSection),
);

function ProfileEntry({ title, children }: { title: string; children: ReactNode }) {
  const [visited, visit] = useState(false);
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) visit(true);
      }}
    >
      <summary className="cursor-pointer rounded-lg px-3 py-2.5 text-body-sm font-medium hover:bg-accent focus-visible:outline-ring">
        {title}
      </summary>
      {visited && (
        <div className="min-w-0 px-3 pb-3">
          <ErrorBoundary fallback={<SectionLoadFailed />}>
            <Suspense fallback={<p role="status">正在读取…</p>}>{children}</Suspense>
          </ErrorBoundary>
        </div>
      )}
    </details>
  );
}

export function PrivateProfile({ bot, onSaved }: { bot: Bot; onSaved: (updated: Bot) => void }) {
  const ids = useId();
  const queries = useSpaceQueries();
  const [draft, setDraft] = useState<string>();
  const card = useSave({
    save: (description: string, rpc) => rpc.bots.update({ botId: bot.id, description }),
    stale: [queries.bots.list.key(), queries.bots.get.queryKey({ input: { botId: bot.id } })],
    failed: "协作名片保存失败",
    onSaved: (updated, value) => {
      setDraft((current) => (current?.trim() === value ? undefined : current));
      onSaved(updated);
    },
  });
  const description = draft ?? bot.description;
  const dirty = description.trim() !== bot.description;
  return (
    <div className="divide-y rounded-xl border bg-card/80">
      <ProfileEntry title="角色职责指令（系统指令 / 人设）">
        <InstructionSettings bot={bot} profile />
      </ProfileEntry>
      <ProfileEntry title="协作名片">
        <fieldset disabled={card.pending} className="min-w-0">
          <DescriptionGroup
            profile
            ids={ids}
            description={description}
            onDescriptionChange={setDraft}
            onCommit={() => {
              if (dirty) card.run(description.trim());
            }}
            feedback={
              card.pending
                ? "正在保存…"
                : dirty
                  ? "有未保存的修改"
                  : card.input !== undefined && !card.error
                    ? "协作名片已保存"
                    : undefined
            }
          />
        </fieldset>
      </ProfileEntry>
      <ProfileEntry title="长期记忆">
        <KnowledgeSection botId={bot.id} profile />
      </ProfileEntry>
    </div>
  );
}
