import type { VoiceInfo, VoiceStatus } from "@rakazo/contracts";
import { Badge, Button, OptionSelect, SectionHeading, Spinner, Switch } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Play, Volume2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useCallSession } from "../../lib/calls/call-session";
import { speaker } from "../../lib/calls/tts";
import { useQueryUserId, useSpaceQueries } from "../../lib/query/query";
import type { useSpaceRpc } from "../../lib/query/space-rpc";
import { errorText } from "../../lib/query/user-error";
import { Notice } from "../Notice";

export type BotVoicePatch = {
  voiceId?: string | null;
  autoSpeak?: boolean;
};

export type BotVoiceRpc = Pick<ReturnType<typeof useSpaceRpc>["voice"], "status" | "voices">;

export interface BotVoiceCardProps {
  botId: string;
  spaceId: string;
  voiceId?: string | null;
  autoSpeak?: boolean;
  /** Public service Bots persist voiceId via positions/enterprise without autoSpeak. */
  showAutoSpeak?: boolean;
  /** Strictly false in read-only and supervision views. */
  editable: boolean;
  /** Compact card layout for the workbench right rail. */
  compact?: boolean;
  /** Optional pre-loaded voice status (for example from Shell). */
  voiceStatus?: VoiceStatus | null;
  /** Whether to query voice.status when voiceStatus prop is omitted. */
  loadStatus?: boolean;
  voiceRpc?: Partial<BotVoiceRpc>;
  saving?: boolean;
  onSave?: (patch: BotVoicePatch) => Promise<void> | void;
}

const DEFAULT_VOICE_VALUE = "";
const PREVIEW_SAMPLE_TEXT = "你好，这是我回复时的对话声音。";
const NO_VOICES: VoiceInfo[] = [];

export function BotVoiceCard({
  botId,
  spaceId,
  voiceId,
  autoSpeak = false,
  showAutoSpeak = true,
  editable,
  compact = false,
  voiceStatus,
  loadStatus = true,
  voiceRpc,
  saving = false,
  onSave,
}: BotVoiceCardProps) {
  const userId = useQueryUserId();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const call = useCallSession();
  const selectId = useId();
  const switchId = useId();

  const [submitting, setSubmitting] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewingRef = useRef(false);

  useEffect(() => {
    return () => {
      if (previewingRef.current) {
        previewingRef.current = false;
        speaker.stop();
      }
    };
  }, []);

  const canQueryStatus =
    voiceStatus === undefined && loadStatus && (Boolean(userId) || Boolean(voiceRpc?.status));
  const statusQueryOptions = queries.voice.status.queryOptions();
  const cachedStatus = queryClient.getQueryData<VoiceStatus>(statusQueryOptions.queryKey);
  const statusQuery = useQuery({
    ...statusQueryOptions,
    queryFn: voiceRpc?.status
      ? ({ signal }) => voiceRpc.status!(undefined, { signal })
      : statusQueryOptions.queryFn,
    enabled: canQueryStatus,
    retry: false,
    staleTime: 30_000,
  });

  const resolvedStatus: VoiceStatus | null =
    voiceStatus !== undefined
      ? voiceStatus
      : statusQuery.isError
        ? null
        : (statusQuery.data ?? cachedStatus ?? null);
  const voiceReady = Boolean(resolvedStatus?.ready);

  const voicesQueryOptions = queries.voice.voices.queryOptions({ input: {} });
  const voicesQuery = useQuery({
    ...voicesQueryOptions,
    queryFn: voiceRpc?.voices
      ? ({ signal }) => voiceRpc.voices!({}, { signal })
      : voicesQueryOptions.queryFn,
    enabled: voiceReady && (Boolean(userId) || Boolean(voiceRpc?.voices)),
    retry: false,
    staleTime: 60_000,
  });

  const voices = voicesQuery.isError ? NO_VOICES : (voicesQuery.data ?? NO_VOICES);
  const currentVoiceId = voiceId?.trim() || "";
  const busy = saving || submitting;

  const voiceOptions = useMemo(() => {
    const defaultVoice = resolvedStatus?.voiceId
      ? voices.find((entry) => entry.id === resolvedStatus.voiceId)
      : undefined;
    const defaultLabel = defaultVoice ? `跟随默认音色（${defaultVoice.label}）` : "跟随默认音色";
    const list: Array<{ value: string; label: string }> = [
      { value: DEFAULT_VOICE_VALUE, label: defaultLabel },
      ...voices.map((entry) => ({
        value: entry.id,
        label: entry.description ? `${entry.label}（${entry.description}）` : entry.label,
      })),
    ];
    if (currentVoiceId && !voices.some((entry) => entry.id === currentVoiceId)) {
      list.push({ value: currentVoiceId, label: currentVoiceId });
    }
    return list;
  }, [voices, currentVoiceId, resolvedStatus?.voiceId]);

  const currentVoiceLabel = useMemo(() => {
    if (!currentVoiceId) {
      const defaultVoice = resolvedStatus?.voiceId
        ? voices.find((entry) => entry.id === resolvedStatus.voiceId)
        : undefined;
      return defaultVoice ? `跟随默认（${defaultVoice.label}）` : "跟随默认音色";
    }
    const matched = voices.find((entry) => entry.id === currentVoiceId);
    return matched?.label ?? currentVoiceId;
  }, [currentVoiceId, voices, resolvedStatus?.voiceId]);

  async function commitSave(patch: BotVoicePatch) {
    if (!editable || !onSave || busy) return;
    setError(null);
    setSubmitting(true);
    try {
      await onSave(patch);
    } catch (err) {
      setError(errorText(err, "对话声音保存失败，请稍后重试。"));
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePreview() {
    if (previewingRef.current || !voiceReady || call !== null) return;
    previewingRef.current = true;
    setPreviewing(true);
    setError(null);
    try {
      const targetVoice = currentVoiceId || resolvedStatus?.voiceId || undefined;
      const failure = await speaker.speak(PREVIEW_SAMPLE_TEXT, {
        spaceId,
        voiceId: targetVoice,
      });
      if (failure || speaker.state.error) {
        setError(failure || speaker.state.error || "试听播放失败，请稍后重试。");
      }
    } catch (err) {
      setError(errorText(err, "试听播放失败，请稍后重试。"));
    } finally {
      previewingRef.current = false;
      setPreviewing(false);
    }
  }

  const unconfiguredHint = resolvedStatus?.enterprise
    ? "企业暂未启用语音朗读服务，请联系管理员在语音设置中配置后开启音色切换与试听。"
    : "暂未配置语音朗读服务，请在语音设置中连接后开启音色切换与试听。";

  return (
    <section
      data-testid="bot-voice-card"
      data-bot-id={botId}
      aria-label="对话声音"
      className={
        compact
          ? "min-w-0 space-y-3 rounded-xl border bg-card/80 p-3.5 text-body-sm"
          : "min-w-0 space-y-3 rounded-xl border bg-background/70 p-4 text-body-sm"
      }
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Volume2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <SectionHeading variant="label" className="truncate">
            对话声音
          </SectionHeading>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge variant="outline" className="max-w-36 truncate" title={currentVoiceLabel}>
            {currentVoiceLabel}
          </Badge>
          {!editable ? (
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">
              只读
            </span>
          ) : null}
        </div>
      </div>

      {!voiceReady ? (
        <div className="space-y-2">
          <p className="text-caption leading-relaxed text-muted-foreground">
            {statusQuery.isPending && canQueryStatus ? "正在检查语音服务状态…" : unconfiguredHint}
          </p>
          {showAutoSpeak ? (
            <p className="text-caption text-muted-foreground">
              自动朗读回复：{autoSpeak ? "已开启" : "已关闭"}
            </p>
          ) : null}
        </div>
      ) : !editable ? (
        <div className="space-y-1.5 text-caption text-muted-foreground">
          <p>当前音色：{currentVoiceLabel}</p>
          {showAutoSpeak ? <p>自动朗读回复：{autoSpeak ? "已开启" : "已关闭"}</p> : null}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <label htmlFor={selectId} className="sr-only">
              对话音色
            </label>
            <OptionSelect
              id={selectId}
              aria-label="对话音色"
              className="min-w-0 flex-1"
              value={currentVoiceId}
              disabled={busy || voicesQuery.isPending}
              options={voiceOptions}
              onValueChange={(next) => {
                const normalized = next.trim();
                if (normalized === currentVoiceId) return;
                void commitSave({ voiceId: normalized || null });
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="bot-voice-preview"
              aria-label={previewing ? "试听中" : "试听"}
              disabled={previewing || busy || !voiceReady || call !== null}
              onClick={() => void handlePreview()}
              className="shrink-0"
            >
              {previewing ? <Spinner className="size-3.5" /> : <Play className="size-3.5" />}
              <span>{previewing ? "试听中…" : "试听"}</span>
            </Button>
          </div>
          {showAutoSpeak ? (
            <label
              htmlFor={switchId}
              className="flex min-h-8 cursor-pointer items-center justify-between gap-3 text-body-sm text-foreground"
            >
              <span>自动朗读回复</span>
              <Switch
                id={switchId}
                aria-label="自动朗读回复"
                checked={autoSpeak}
                disabled={busy}
                onCheckedChange={(checked) => void commitSave({ autoSpeak: checked })}
              />
            </label>
          ) : null}
        </div>
      )}

      {error ? <Notice tone="error">{error}</Notice> : null}
    </section>
  );
}
