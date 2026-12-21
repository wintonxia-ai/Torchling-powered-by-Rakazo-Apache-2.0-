import { Button, Field, FieldLabel, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import { useState } from "react";
import { Notice } from "../../../components/Notice";

import type { Probe } from "./local-orca-api";
import { localJson, probe, root } from "./local-orca-api";

type Grant = {
  displayLabel?: string;
  grantId: string;
  version: number;
  expiresAt: string;
  actions: string[];
};
export function DirectoryGrantPanel({
  space,
  bot,
  disabled,
}: {
  space: string;
  bot: { binding: { bindingId: string; id: string }; revision: number };
  disabled: boolean;
}) {
  const [host, setHost] = useState<Probe>(),
    [repo, setRepo] = useState(""),
    [actions, setActions] = useState<string[]>(["read"]),
    [minutes, setMinutes] = useState("15"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [grants, setGrants] = useState<Grant[]>([]);
  if (!bot.binding) return null;
  const { bindingId } = bot.binding,
    bindingVersion = bot.revision,
    path = `${root}/bindings/${bindingId}/directories`;
  async function perform(task: () => Promise<void>) {
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      await task();
      setGrants(
        (await localJson<{ grants: Grant[] }>(space, `${path}?bindingVersion=${bindingVersion}`))
          .grants,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "请刷新授权");
    } finally {
      setBusy(false);
    }
  }
  async function grant() {
    const expiresAt = new Date(Date.now() + Number(minutes) * 60000).toISOString();
    const selection = await localJson<{ selectionId: string; expectedVersion: number }>(
      space,
      `${path}/select-local`,
      { bindingVersion, repoIdOrPathKey: repo, actions, expiresAt },
    );
    await localJson(space, path, {
      requestId: crypto.randomUUID(),
      bindingVersion,
      selectionId: selection.selectionId,
      expectedVersion: selection.expectedVersion,
      actions,
      expiresAt,
    });
  }
  return (
    <fieldset disabled={busy || disabled} className="space-y-3 border-t pt-3">
      <SectionHeading>Orca 身份与目录授权</SectionHeading>
      <p className="text-body-sm">
        仅授权专属且不含敏感数据的工作树。更换或解除绑定后，目录授权随即失效。
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          void perform(async () => {
            setRepo("");
            const result = await probe(space);
            setHost({
              ...result,
              repos: result.repos.filter((r) => !r.botId || r.botId === bot.binding.id),
            });
          })
        }
      >
        读取实例和目录授权
      </Button>
      {error && <Notice tone="warning">{error}</Notice>}
      {host && (
        <div className="grid gap-4">
          {host.repos.length === 0 ? (
            <Notice tone="warning">没有可用于该目标的授权工作树。</Notice>
          ) : (
            <>
              <Field>
                <FieldLabel>白名单项目</FieldLabel>
                <OptionSelect
                  aria-label="白名单项目"
                  value={repo || null}
                  placeholder="选择项目"
                  options={host.repos.map((r) => ({ value: r.repoId, label: r.label }))}
                  onValueChange={setRepo}
                />
              </Field>
              <Field>
                <FieldLabel>有效期</FieldLabel>
                <OptionSelect
                  aria-label="有效期"
                  value={minutes}
                  onValueChange={setMinutes}
                  options={["5", "15", "30"].map((m) => ({ value: m, label: `${m} 分钟` }))}
                />
              </Field>
              <div className="flex flex-wrap gap-3">
                {Object.entries({ read: "读取", search: "搜索", execute_local: "本机执行" }).map(
                  ([key, label]) => (
                    <label className="flex items-center gap-2" key={key}>
                      <input
                        type="checkbox"
                        checked={actions.includes(key)}
                        onChange={(e) =>
                          setActions(
                            e.target.checked ? [...actions, key] : actions.filter((x) => x !== key),
                          )
                        }
                      />
                      {label}
                    </label>
                  ),
                )}
              </div>
              <Button disabled={!repo || !actions.length} onClick={() => void perform(grant)}>
                授权目录
              </Button>
            </>
          )}
        </div>
      )}
      {grants.map((g) => (
        <div
          key={g.grantId}
          className="flex flex-wrap items-center justify-between gap-2 text-body-sm"
        >
          <span>
            {g.displayLabel ?? "已授权目录"} v{g.version}，
            {g.actions
              .map(
                (a) =>
                  (
                    ({ execute_local: "本机执行", read: "读取", search: "搜索" }) as Record<
                      string,
                      string
                    >
                  )[a] ?? a,
              )
              .join(" / ")}
            ， {new Date(g.expiresAt).toLocaleString()} 到期
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void perform(async () => {
                await localJson(space, `${path}/revoke`, {
                  bindingVersion,
                  requestId: crypto.randomUUID(),
                  grantId: g.grantId,
                  expectedVersion: g.version,
                });
              })
            }
          >
            撤销
          </Button>
        </div>
      ))}
    </fieldset>
  );
}
