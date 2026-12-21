import { Field, FieldLabel, Input } from "@rakazo/ui-web";
import { useId } from "react";
import type { Folder, Settings } from "./api";
import { defaults, folders } from "./api";

export function settingsOf(value?: Partial<Settings>): Settings {
  return {
    writeMode: value?.writeMode ?? "none",
    allowedFolders: value?.allowedFolders?.length
      ? [...new Set(value.allowedFolders)]
      : defaults.allowedFolders,
    maxBytesPerWrite: value?.maxBytesPerWrite ?? defaults.maxBytesPerWrite,
  };
}
export function validSettings(value: Settings) {
  return (
    value.writeMode === "none" ||
    (value.allowedFolders.length > 0 &&
      Number.isInteger(value.maxBytesPerWrite) &&
      value.maxBytesPerWrite >= 1024 &&
      value.maxBytesPerWrite <= 5242880)
  );
}
export function policyInput(value: Settings) {
  if (!validSettings(value)) throw Error("请至少选择一个目录，并核对单次写入上限。");
  return value.writeMode === "none" ? { writeMode: value.writeMode } : settingsOf(value);
}
export function LedgerSnapshot({ value }: { value?: Partial<Settings> }) {
  const policy = settingsOf(value);
  return (
    <div className="space-y-1 text-body-sm">
      <p>
        本岗微盘　
        <strong>
          {policy.writeMode === "none" ? "仅只读问答（默认）" : "本岗专属微盘受控写入"}
        </strong>
      </p>
      {policy.writeMode !== "none" && (
        <p>
          {policy.allowedFolders.map((f) => folders[f]).join("、")} · 单次上限{" "}
          {policy.maxBytesPerWrite.toLocaleString("zh-CN")} 字节
        </p>
      )}
    </div>
  );
}
export function LedgerSettings({
  value,
  change,
}: {
  value: Settings;
  change: (v: Settings) => void;
}) {
  const id = useId();
  return (
    <fieldset className="min-w-0 space-y-3 border-y py-4">
      <legend className="pe-2 font-medium">本岗微盘权限</legend>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {(["none", "scoped_ledger_write"] as const).map((mode) => (
          <FieldLabel key={mode} className="flex cursor-pointer items-center gap-2">
            <input
              type="radio"
              name={id}
              value={mode}
              checked={mode === value.writeMode}
              className="accent-primary"
              onChange={() => change({ ...value, writeMode: mode })}
            />
            {mode === "none" ? "仅只读问答（默认）" : "本岗专属微盘受控写入"}
          </FieldLabel>
        ))}
      </div>
      {value.writeMode === "scoped_ledger_write" && (
        <>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {(Object.keys(folders) as Folder[]).map((folder) => (
              <FieldLabel className="flex cursor-pointer items-center gap-2" key={folder}>
                <input
                  type="checkbox"
                  className="accent-primary"
                  checked={value.allowedFolders.includes(folder)}
                  onChange={(e) =>
                    change({
                      ...value,
                      allowedFolders: e.target.checked
                        ? [...value.allowedFolders, folder]
                        : value.allowedFolders.filter((f) => f !== folder),
                    })
                  }
                />
                {folders[folder]}
              </FieldLabel>
            ))}
          </div>
          <Field className="max-w-xs">
            <FieldLabel htmlFor={id}>单次写入上限（字节）</FieldLabel>
            <Input
              id={id}
              type="number"
              min={1024}
              max={5242880}
              value={value.maxBytesPerWrite || ""}
              onChange={(e) => change({ ...value, maxBytesPerWrite: Number(e.target.value) })}
            />
          </Field>
          <p className="text-body-sm text-muted-foreground">
            单次 1 KiB 至 5 MiB。仅可向所选目录追加内容，定稿和凭证原件只读保留。
          </p>
          {!validSettings(value) && (
            <p role="alert">请至少选择一个目录，并将上限设为 1,024 至 5,242,880 之间的整数。</p>
          )}
        </>
      )}
    </fieldset>
  );
}
