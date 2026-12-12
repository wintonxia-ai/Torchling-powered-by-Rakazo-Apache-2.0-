import { Button, OptionSelect, toast } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { Notice } from "../../components/Notice";
import { SettingsGroup, SettingsRow } from "../../components/settings/SettingsRows";
import { TorchlingMark } from "../../components/models/TorchlingMark";
import {
  accountModelLabel,
  callRouter as call,
  enableModelDescription,
  type RouterConfig as Config,
  type RouterSnapshot as Snapshot,
} from "../../lib/models/torchling-router";

export function TorchlingRouterSettings({ userId, spaceId }: { userId: string; spaceId: string }) {
  const key = ["torchling-router", userId, spaceId],
    client = useQueryClient(),
    id = useId(),
    file = useRef<HTMLInputElement>(null);
  const { data, error, refetch } = useQuery({
    queryKey: key,
    queryFn: () => call<Snapshot>(spaceId),
    retry: false,
  });
  const [draft, setDraft] = useState<Config | null>(null),
    [loading, setLoading] = useState(false);
  const config = draft ?? data?.config;
  const write = useMutation({
    mutationFn: (command: object) => call<Snapshot>(spaceId, command),
    onSuccess: (result, _vars) => {
      client.setQueryData(key, result);
      setDraft(null);
      void client.invalidateQueries({ queryKey: ["enterprise-chat-model", userId] });
      void client.invalidateQueries({ queryKey: ["torchling-router", userId] });
    },
    onError: (e: Error) => {
      setDraft(null);
      void refetch();
      toast.error(e.message);
    },
  });
  async function upload(input: File | undefined) {
    if (!input) return;
    if (input.size > 64000) {
      toast.error("路由源码超过大小限制");
      return;
    }
    try {
      const source = await input.text();
      write.mutate(
        { action: "upload", source },
        { onSuccess: () => toast.success("版本已上传，可在代码版本中选择") },
      );
    } catch {
      toast.error("读取文件失败，请重新选择源码文件");
    }
  }
  async function download() {
    if (!config) return;
    setLoading(true);
    try {
      const { source, version } = await call<{ source: string; version: string }>(
        spaceId,
        undefined,
        config.version,
      );
      const url = URL.createObjectURL(
        new Blob([source], { type: "text/javascript;charset=utf-8" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "torchling-v" + version + ".mjs";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  if (error && !data) return <Notice tone="error">{error.message}</Notice>;
  if (!data || !config) return null;
  const dirty = draft && (draft.version !== data.config.version || draft.base !== data.config.base);
  const candidates = data.candidates ?? [];
  const pendingBase = candidates.find((m) => config.base === "account:" + m.id);
  const models = [
    { value: "", label: "跟随本轮答复模型" },
    ...data.models.map((m) => ({ value: m.id, label: m.label || m.modelId })),
    ...candidates.map((m) => ({
      value: "account:" + m.id,
      label: accountModelLabel(m, candidates) + "（我的连接）",
    })),
  ];
  if (config.base && !pendingBase && !data.models.some((m) => m.id === config.base))
    models.push({ value: config.base, label: "原模型连接已移除" });
  return (
    <SettingsGroup
      title={
        <span className="flex items-center gap-2">
          <TorchlingMark className="size-5 shrink-0 object-contain" />
          Torchling 路由模型
        </span>
      }
      className="mb-8"
      data-testid="torchling-router-settings"
    >
      <SettingsRow
        label="基础模型"
        labelFor={id + "-base"}
        description={
          pendingBase ? enableModelDescription : "用于识别意图、匹配岗位并生成执行计划。"
        }
        control={
          <OptionSelect
            id={id + "-base"}
            className="w-56"
            value={config.base ?? ""}
            disabled={write.isPending}
            options={models}
            onValueChange={(v) => setDraft({ ...config, base: v || null })}
          />
        }
      />
      <SettingsRow
        label="路由代码版本"
        labelFor={id + "-release"}
        control={
          <OptionSelect
            id={id + "-release"}
            className="w-56"
            value={config.version}
            options={data.versions.map((v) => ({
              value: v.version,
              label: "Torchling V" + v.version,
            }))}
            disabled={write.isPending}
            onValueChange={(v) => setDraft({ ...config, version: v })}
          />
        }
      />
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <Button
          size="sm"
          variant="secondary"
          disabled={write.isPending || !!dirty}
          onClick={() => file.current?.click()}
        >
          上传新版源码
        </Button>
        <input
          ref={file}
          className="hidden"
          type="file"
          accept=".mjs,.js"
          aria-label="选择路由插件源码"
          onChange={(e) => {
            const input = e.target.files?.[0];
            e.target.value = "";
            void upload(input);
          }}
        />
        <Button size="sm" variant="ghost" disabled={loading} onClick={() => void download()}>
          下载源码
        </Button>
        {dirty && (
          <Button
            size="sm"
            className="ms-auto"
            disabled={write.isPending}
            onClick={() =>
              write.mutate(
                {
                  action: "activate",
                  ...draft,
                  ...(pendingBase ? { base: pendingBase.id, enableBase: true } : {}),
                },
                { onSuccess: () => toast.success("路由设置已生效") },
              )
            }
          >
            {pendingBase ? "启用为企业模型并保存" : "保存路由设置"}
          </Button>
        )}
      </div>
    </SettingsGroup>
  );
}
