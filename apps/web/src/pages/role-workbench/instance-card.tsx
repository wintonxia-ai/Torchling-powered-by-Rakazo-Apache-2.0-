import type { Bot } from "@rakazo/contracts";
import { BOT_DESCRIPTION_MAX_LENGTH } from "@rakazo/contracts";
import { Button, Field, FieldGroup, FieldLabel, Textarea } from "@rakazo/ui-web";
import { useId, useState } from "react";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";

export function InstanceCard({ bot, refresh }: { bot: Bot; refresh?: () => Promise<void> }) {
  const uid = useQueryUserId();
  const queries = useSpaceQueries();
  const [saved, setSaved] = useState(false);
  const save = useSave({
    save: (data: { description: string }, rpc) => rpc.bots.update({ botId: bot.id, ...data }),
    stale: [
      queries.bots.list.key(),
      queries.bots.get.key(),
      ["torchling", "org-structure", uid],
      ["ai-organizations", uid],
    ],
    failed: "未能保存简介",
    onSaved: async () => {
      setSaved(true);
      await refresh?.();
    },
  });
  return (
    <CardFields
      key={JSON.stringify([bot.id, bot.description])}
      name={bot.name}
      description={bot.description}
      pending={save.pending}
      saved={saved}
      failed={!!save.error}
      submit={(patch) => {
        setSaved(false);
        save.run(patch);
      }}
    />
  );
}
export function CardFields({
  name,
  description,
  pending,
  submit,
  saved = false,
  failed = false,
}: {
  saved?: boolean;
  failed?: boolean;
  name: string;
  description: string;
  pending: boolean;
  submit: (patch: { description: string }) => void;
}) {
  const id = useId();

  const [text, setText] = useState(description);
  const changed = text.trim() !== description;
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending && changed) submit({ description: text.trim() });
      }}
    >
      <FieldGroup>
        <p className="rounded-lg bg-muted px-3 py-2 text-body-sm">
          <span className="sr-only">身份预览</span>
          {name}
        </p>
        <Field>
          <FieldLabel htmlFor={`${id}card`}>简介</FieldLabel>
          <Textarea
            id={`${id}card`}
            rows={6}
            className="min-h-36"
            placeholder="我擅长什么，如何与我协作"
            value={text}
            disabled={pending}
            maxLength={BOT_DESCRIPTION_MAX_LENGTH}
            onChange={(event) => setText(event.target.value)}
          />
        </Field>
      </FieldGroup>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 border-t bg-card py-2">
        <span role="status" className="text-body-sm">
          {pending
            ? "正在保存简介…"
            : failed
              ? "简介未保存，请重试"
              : changed
                ? "有未保存的修改"
                : saved
                  ? "简介已保存"
                  : ""}
        </span>
        <Button type="submit" disabled={!changed || pending}>
          {pending ? "保存中…" : "保存简介"}
        </Button>
      </div>
    </form>
  );
}
