import type { LiveMeetingSeat } from "@rakazo/contracts/live-meetings";
import { Button, Input } from "@rakazo/ui-web";
import { useState } from "react";
import { useEventListener } from "../../../lib/use-event-listener";
import { buildSpeakRequest, liveMeetingRequest } from "./client";
import type { MeetingCardItem } from "./MeetingSidePanel";

export type ConsoleRole = "owner" | "guest" | "host";

const TTS_FALLBACK = "当前企业未配置语音合成，已自动切换为文字卡片输出";

export function MyBotConsole({
  meetingId,
  spaceId,
  uid,
  hostUserId,
  seats,
  ttsAvailable,
  sharing,
  open,
  onOpenChange,
  privatePreview,
  activeTurnIdByBot,
  onTurn,
  disabled,
}: {
  meetingId: string;
  spaceId: string;
  uid: string;
  hostUserId: string;
  seats: LiveMeetingSeat[];
  ttsAvailable: boolean;
  sharing?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  privatePreview?: MeetingCardItem | null;
  activeTurnIdByBot?: Record<string, string>;
  onTurn?: (botId: string, turnId: string) => void;
  disabled?: boolean;
}) {
  const [prompt, setPrompt] = useState("");
  const [previewTurnId, setPreviewTurnId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  useEventListener(window, "keydown", (event) => {
    if (event.altKey && (event.key === "b" || event.key === "B")) {
      event.preventDefault();
      onOpenChange(!open);
    }
  });
  const mine = seats.find((seat) => seat.kind === "bot" && seat.broughtByUserId === uid);
  const others = seats.filter((seat) => seat.kind === "bot" && seat.broughtByUserId !== uid);
  const isHost = uid === hostUserId;
  const ttsNotice = ttsAvailable ? null : TTS_FALLBACK;
  const shownNotice = notice ?? ttsNotice;

  function rememberTurn(botId: string, turnId: string) {
    onTurn?.(botId, turnId);
  }

  function turnFor(botId: string) {
    return (
      activeTurnIdByBot?.[botId] ??
      (mine && mine.kind === "bot" && mine.botId === botId ? previewTurnId : null)
    );
  }

  async function speak(mode: "private_preview" | "card_only" | "voice_and_card") {
    if (mine?.kind !== "bot" || disabled) return;
    setBusy(true);
    try {
      const delivery = !ttsAvailable && mode === "voice_and_card" ? "card_only" : mode;
      const body = buildSpeakRequest(delivery, mode === "private_preview" ? prompt : undefined);
      const turn = await liveMeetingRequest(spaceId, "speak", body, meetingId);
      rememberTurn(mine.botId, turn.turnId);
      if (turn.degradedReason === "TTS_UNAVAILABLE") {
        setNotice(TTS_FALLBACK);
      }
      if (mode === "private_preview") setPreviewTurnId(turn.turnId);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "发言失败");
    } finally {
      setBusy(false);
    }
  }

  async function publish(mode: "card_only" | "voice_and_card") {
    if (!previewTurnId || disabled) return;
    setBusy(true);
    try {
      const delivery = !ttsAvailable && mode === "voice_and_card" ? "card_only" : mode;
      await liveMeetingRequest(
        spaceId,
        "publishPreview",
        { turnId: previewTurnId, deliveryMode: delivery, idempotencyKey: crypto.randomUUID() },
        meetingId,
      );
      setPreviewTurnId(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "发布失败");
    } finally {
      setBusy(false);
    }
  }

  async function stop(botId: string) {
    const turnId = turnFor(botId);
    if (!turnId || disabled) return;
    try {
      await liveMeetingRequest(spaceId, "stop", { botId, turnId }, meetingId);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "停止失败");
    }
  }

  async function evict(botId: string) {
    if (disabled) return;
    try {
      await liveMeetingRequest(spaceId, "evictBot", { botId }, meetingId);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "请出失败");
    }
  }

  return (
    <>
      {sharing && (
        <button
          type="button"
          className="fixed bottom-24 end-4 z-40 rounded-full border bg-card px-3 py-2 text-body-sm shadow-sm"
          data-testid="share-bot-pill"
          onClick={() => onOpenChange(true)}
        >
          我的 Bot · Alt+B
        </button>
      )}
      {open && (
        <section
          className="rounded-xl border bg-card p-3 text-body-sm"
          data-testid="my-bot-console"
        >
          <h2 className="font-medium">我的 Bot</h2>
          {shownNotice && <p role="status">{shownNotice}</p>}
          {mine && mine.kind === "bot" ? (
            <div className="mt-2 space-y-2">
              <p>
                {mine.name} · {mine.state === "speaking" ? "发言中" : "静默听会中"}
              </p>
              <Input
                aria-label="私密密语"
                placeholder="可选：只给你看的密语"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={busy || disabled}
                  onClick={() => void speak("private_preview")}
                >
                  悄悄先给我看
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || disabled}
                  data-testid="direct-card-only"
                  onClick={() => void speak("card_only")}
                >
                  仅发文字卡片
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || disabled}
                  data-testid="direct-voice"
                  onClick={() => void speak(ttsAvailable ? "voice_and_card" : "card_only")}
                >
                  公开语音播报
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled || !turnFor(mine.botId)}
                  onClick={() => void stop(mine.botId)}
                >
                  停止发言
                </Button>
              </div>
              {(previewTurnId || privatePreview) && (
                <div className="space-y-2" data-testid="private-preview">
                  {privatePreview && (
                    <article className="rounded-lg border p-2">
                      <h3 className="font-medium">{privatePreview.card.title}</h3>
                      <p className="whitespace-pre-wrap">{privatePreview.card.body}</p>
                    </article>
                  )}
                  {previewTurnId && (
                    <div className="flex flex-wrap gap-2" data-testid="preview-actions">
                      <Button
                        size="sm"
                        disabled={disabled}
                        onClick={() => void publish("card_only")}
                      >
                        发到会议室（仅卡片）
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => void publish(ttsAvailable ? "voice_and_card" : "card_only")}
                      >
                        公开语音播报
                      </Button>
                    </div>
                  )}
                </div>
              )}
              {mine.state === "inferring" && <p>正在结合转写组织发言（可取消）</p>}
            </div>
          ) : (
            <p className="text-muted-foreground">你没有带入本场会议的 Bot，仅可查看状态。</p>
          )}
          {others.map((bot) =>
            bot.kind === "bot" ? (
              <div key={bot.seatId} className="mt-2 rounded-lg border px-3 py-2">
                <p>
                  {bot.name} · {bot.state === "speaking" ? "发言中" : "静默听会中"}
                </p>
                {isHost ? (
                  <div className="mt-2 flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={disabled || !turnFor(bot.botId)}
                      onClick={() => void stop(bot.botId)}
                    >
                      停止播报
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={disabled}
                      onClick={() => void evict(bot.botId)}
                    >
                      请出该 Bot
                    </Button>
                  </div>
                ) : (
                  <p className="text-caption text-muted-foreground">仅主人可触发该 Bot 发言。</p>
                )}
              </div>
            ) : null,
          )}
        </section>
      )}
    </>
  );
}

export function consoleRole(uid: string, hostUserId: string, ownsBot: boolean): ConsoleRole {
  if (ownsBot) return "owner";
  if (uid === hostUserId) return "host";
  return "guest";
}
