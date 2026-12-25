import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import type { Bot, ListedBot } from "@rakazo/contracts";
import { BOT_INSTRUCTIONS_MAX_LENGTH } from "@rakazo/contracts";
import { supplementalInstructions } from "@rakazo/core";
import { Button, Disclosure, Textarea } from "@rakazo/ui-web";
import { Popover, PopoverContent, PopoverTrigger } from "@rakazo/ui-web/components/ui/popover";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";

type Change = { kind: "edit" } | { kind: "restore"; versionId: string } | { kind: "reload" };

/** Keep just the affected passage when the surrounding instructions are unchanged. */
function InstructionComparison({ before, after }: { before: string; after: string }) {
  const oldLines = before.split(/\r?\n/);
  const newLines = after.split(/\r?\n/);
  let start = 0;
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (start < oldEnd && start < newEnd && oldLines[start] === newLines[start]) start++;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  return (
    <dl
      className="space-y-2 rounded-lg bg-muted/50 px-3 py-2 text-body-sm"
      aria-label="文字改动对照"
    >
      {[
        ["修改前", oldLines.slice(start, oldEnd).join("\n")],
        ["修改后", newLines.slice(start, newEnd).join("\n")],
      ].map(([label, passage]) => (
        <div key={label}>
          <dt className="text-caption font-medium text-muted-foreground">{label}</dt>
          <dd className="max-h-28 overflow-auto whitespace-pre-wrap break-words" dir="auto">
            {passage || "（空）"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function InstructionSettings({
  bot,
  profile = false,
  onSaved,
}: {
  bot: ListedBot;
  profile?: boolean;
  onSaved?: (updated: Bot) => void;
}) {
  const { i18n, t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const visible = (value: string) => (profile ? supplementalInstructions(value) : value);
  const detailOptions = queries.bots.get.queryOptions({ input: { botId: bot.id } });
  const { data: detail, refetch } = useQuery(detailOptions);
  const history = detail?.instructionHistory;
  const lastRosterInstructions = useRef(bot.instructions);
  useEffect(() => {
    if (lastRosterInstructions.current === bot.instructions) return;
    lastRosterInstructions.current = bot.instructions;
    void refetch();
  }, [bot.instructions, refetch]);
  const id = useId();
  const [previousBot, setPreviousBot] = useState(bot);
  const [current, setCurrent] = useState(bot);
  const [baseline, setBaseline] = useState(() => visible(bot.instructions));
  const [instructions, setInstructions] = useState(() => visible(bot.instructions));
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  // Another open profile may save this Bot while our roster is unchanged.
  const [lastDetail, setLastDetail] = useState(detail);
  if (detail !== lastDetail) {
    setLastDetail(detail);
    if (
      detail?.id === bot.id &&
      Date.parse(detail.updatedAt) > Date.parse(current.updatedAt) &&
      instructions === baseline &&
      bot === previousBot
    ) {
      const next = visible(detail.instructions);
      setInstructions(next);
      setBaseline(next);
      setCurrent(detail);
    }
  }
  if (bot !== previousBot) {
    setPreviousBot(bot);
    if (instructions === baseline) {
      const next = visible(bot.instructions);
      setInstructions(next);
      setBaseline(next);
    }
    setCurrent(bot);
  }
  const change = useSave({
    save: (input: Change, rpc) =>
      input.kind === "restore"
        ? rpc.bots.restoreInstructions({
            botId: bot.id,
            versionId: input.versionId,
            expectedInstructions: current.instructions,
          })
        : input.kind === "reload"
          ? rpc.bots.get({ botId: bot.id })
          : rpc.bots.update({ botId: bot.id, instructions, expectedInstructions: baseline }),
    stale: (input) => (input.kind === "reload" ? [] : [queries.bots.list.key()]),
    onSaved: async (updated, input) => {
      setSaved(input.kind !== "reload");
      await queryClient.cancelQueries({ queryKey: detailOptions.queryKey });
      queryClient.setQueryData(detailOptions.queryKey, updated);
      setConflict(false);
      setCurrent(updated);
      const next = visible(updated.instructions);
      setInstructions(next);
      setBaseline(next);
      if (input.kind !== "reload") onSaved?.(updated);
    },
    onFailed: (error) => {
      if (error instanceof ORPCError && error.code === "CONFLICT") setConflict(true);
    },
  });
  const pending = change.pending;
  const previousVersion = profile
    ? history?.find((version) => visible(version.instructions) !== baseline)
    : undefined;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between pe-1">
        <label
          htmlFor={`${id}-instructions`}
          className="text-label font-medium text-muted-foreground"
        >
          {profile ? "我对它的专属要求与沟通偏好（选填）" : <Trans>Instructions</Trans>}
        </label>
        {history?.length ? (
          <Popover>
            <PopoverTrigger
              render={
                <Button
                  variant="ghost"
                  size={profile ? "xs" : "icon-xs"}
                  aria-label={profile ? "版本记录" : t`Instruction history`}
                  title={t`Instruction history`}
                />
              }
            >
              <History className="size-4 text-muted-foreground" />
              {profile ? "版本记录" : null}
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="max-h-96 overflow-y-auto"
              aria-label={profile ? "版本记录" : t`Instruction history`}
            >
              {history.map((version) => (
                <div key={version.id} className="mt-2 text-body">
                  <Disclosure
                    summary={
                      <span className="inline-flex flex-wrap gap-x-2">
                        <span>
                          {new Date(version.createdAt).toLocaleString(i18n.locale || "en")}
                        </span>
                        <span className="text-muted-foreground">{version.reason}</span>
                      </span>
                    }
                  >
                    <pre className="whitespace-pre-wrap">{version.instructions}</pre>
                  </Disclosure>
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => change.run({ kind: "restore", versionId: version.id })}
                  >
                    <Trans>Restore</Trans>
                  </Button>
                </div>
              ))}
            </PopoverContent>
          </Popover>
        ) : null}
      </div>
      <Textarea
        id={`${id}-instructions`}
        className="min-h-20 max-h-60 w-full shrink-0 resize-none overflow-y-auto field-sizing-content"
        value={instructions}
        placeholder={
          profile ? "例如：汇报先说结论再说原因、用大白话、重要审批先列三个选项给我选……" : undefined
        }
        maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
        disabled={pending}
        aria-describedby={profile ? `${id}-instruction-feedback` : undefined}
        onChange={(event) => {
          setInstructions(event.target.value);
          setSaved(false);
        }}
        onBlur={() => {
          if (!conflict && instructions !== visible(current.instructions))
            change.run({ kind: "edit" });
        }}
      />
      {profile ? (
        <p
          id={`${id}-instruction-feedback`}
          role="status"
          data-testid="instruction-save-hint"
          className="border-t border-border/60 pt-2 text-body-sm leading-relaxed text-muted-foreground"
        >
          {pending
            ? "正在读取或保存…"
            : change.error
              ? "修改尚未保存"
              : instructions !== baseline
                ? "有未保存的修改"
                : saved
                  ? "长期指令已保存"
                  : "离开输入框时保存到此 Bot。"}
        </p>
      ) : null}
      {profile && instructions !== baseline ? (
        <InstructionComparison before={baseline} after={instructions} />
      ) : previousVersion ? (
        <Disclosure summary="对照上一版">
          <InstructionComparison before={previousVersion.instructions} after={baseline} />
        </Disclosure>
      ) : null}
      {change.error ? (
        <p className="text-body text-destructive">{errorText(change.error)}</p>
      ) : null}
      {conflict ? (
        <Button variant="outline" disabled={pending} onClick={() => change.run({ kind: "reload" })}>
          <Trans>Reload</Trans>
        </Button>
      ) : null}
    </div>
  );
}
