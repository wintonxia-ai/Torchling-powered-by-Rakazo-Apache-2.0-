import type { Bot } from "@rakazo/contracts";
import { BOT_DESCRIPTION_MAX_LENGTH, BOT_NAME_MAX_LENGTH } from "@rakazo/contracts";
import { Button, Field, FieldGroup, FieldLabel, Input, Textarea } from "@rakazo/ui-web";
import { useId, useState } from "react";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";

export function InstanceCard({ bot, refresh }: { bot: Bot; refresh?: () => Promise<void> }) {
  const uid = useQueryUserId();
  const queries = useSpaceQueries();
  const [saved, setSaved] = useState(false);
  const save = useSave({
    save: (data: { name: string; description: string }, rpc) =>
      rpc.bots.update({ botId: bot.id, ...data }),
    stale: [
      queries.bots.list.key(),
      queries.bots.get.key(),
      ["torchling", "org-structure", uid],
      ["ai-organizations", uid],
    ],
    failed: "未能保存协作名片",
    onSaved: async () => {
      setSaved(true);
      await refresh?.();
    },
  });
  return (
    <CardFields
      key={JSON.stringify([bot.name, bot.description])}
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
  submit: (patch: { name: string; description: string }) => void;
}) {
  const id = useId();
  const [title, setTitle] = useState(name);
  const [text, setText] = useState(description);
  const changed = title.trim() !== name || text.trim() !== description;
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending && title.trim() && changed)
          submit({ name: title.trim(), description: text.trim() });
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor={id + "name"}>Bot 名称</FieldLabel>
          <Input
            id={id + "name"}
            value={title}
            required
            disabled={pending}
            maxLength={BOT_NAME_MAX_LENGTH}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={id + "card"}>协作名片</FieldLabel>
          <Textarea
            id={id + "card"}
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
            ? "正在保存协作名片…"
            : failed
              ? "协作名片未保存，请重试"
              : changed
                ? "有未保存的修改"
                : saved
                  ? "协作名片已保存"
                  : "编辑后点击保存名片"}
        </span>
        <Button type="submit" disabled={!changed || !title.trim() || pending}>
          {pending ? "保存中…" : "保存名片"}
        </Button>
      </div>
    </form>
  );
}
