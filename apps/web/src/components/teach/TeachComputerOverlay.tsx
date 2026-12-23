import { Trans, useLingui } from "@lingui/react/macro";
import type { ComputerStatus, TaughtSkill } from "@rakazo/contracts";
import { Button, Label, Popover, PopoverContent, PopoverTrigger, Textarea } from "@rakazo/ui-web";
import { useEffect, useRef, useState } from "react";
import { runsOnUserMachine } from "../../lib/computers/computer-sandbox";
import { embeddableScreenUrl, screenIframeSandbox } from "../../lib/computers/computer-screen";
import { rpc, rpcForSpace } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { finishPersonalTeaching } from "../../pages/shell/bots/use-teaching";
import { TorchlingModal } from "../TorchlingModal";
import { TeachCaptureOverlay } from "./TeachCaptureOverlay";
import { TeachRecordingChrome, TeachStopButton } from "./TeachRecordingChrome";

/**
 * Mount with key={botId} so a bot switch remounts clean state. Async completions still check
 * botIdRef so a late response from bot A cannot mutate bot B if the instance is reused.
 */
export function TeachComputerOverlayControl({
  botId,
  computer,
  busy: busyProp,
  onRefresh,
}: {
  botId: string;
  computer: ComputerStatus | null;
  busy?: boolean;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useLingui();
  const [goalOpen, setGoalOpen] = useState(false);
  const [goal, setGoal] = useState("");
  const [localBusy, setLocalBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const botIdRef = useRef(botId);
  botIdRef.current = botId;
  /**
   * Sticky once a recording is known active until Shell shows Stop teaching (this
   * control unmounts) or a probe for the current bot finds no recording. Dismiss
   * may hide recovery UI but must not clear this. Do not clear it just because
   * onRefresh resolved: Shell loads skills after threads.get returns.
   */
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  /** True while the mount probe runs so Start cannot race ahead of skills.list. */
  const [syncingRecording, setSyncingRecording] = useState(true);
  const busy = Boolean(busyProp) || localBusy;
  const startLocked = needsRefresh || syncingRecording;
  const recoveryVisible = !goalOpen && needsRefresh && recoveryOpen;

  // Local needsRefresh is lost on remount and can leak across bots, so re-seed it from the
  // server, locked while the probe runs so a remount cannot start twice.
  useEffect(() => {
    let cancelled = false;
    const probeBotId = botId;
    setSyncingRecording(true);
    setGoalOpen(false);
    async function syncRecordingLock() {
      try {
        const skills = await rpc.skills.list({ botId: probeBotId });
        if (cancelled || botIdRef.current !== probeBotId) return;
        const recording = skills.some((skill) => skill.status === "recording");
        if (!recording) {
          setNeedsRefresh(false);
          setRecoveryOpen(false);
          setError(null);
          return;
        }
        setNeedsRefresh(true);
        setRecoveryOpen(true);
        try {
          await onRefresh();
          // Keep needsRefresh. Shell swaps to Stop teaching once skills land.
        } catch (refreshError) {
          if (cancelled || botIdRef.current !== probeBotId) return;
          setError(
            errorText(refreshError, t`Recording may have started, but the view could not refresh`),
          );
        }
      } catch {
        // Fail closed: a transient skills.list error must not unlock Start while
        // a recording may still be active.
        if (cancelled || botIdRef.current !== probeBotId) return;
        setNeedsRefresh(true);
        setRecoveryOpen(true);
        setError(t`Could not check teaching status. Refresh the view to continue.`);
      } finally {
        if (!cancelled && botIdRef.current === probeBotId) setSyncingRecording(false);
      }
    }
    void syncRecordingLock();
    return () => {
      cancelled = true;
    };
  }, [botId, onRefresh]); // t omitted: identity churn must not re-lock Start

  // Hide only for desktop-host bots. Null computer still shows the control so teaching can boot.
  if (runsOnUserMachine(computer)) return null;

  async function refreshView() {
    const requestBotId = botId;
    setLocalBusy(true);
    setError(null);
    try {
      await onRefresh();
      if (botIdRef.current !== requestBotId) return;
      // Confirm with skills.list. onRefresh can resolve before Shell applies skills.
      const skills = await rpc.skills.list({ botId: requestBotId });
      if (botIdRef.current !== requestBotId) return;
      if (skills.some((skill) => skill.status === "recording")) {
        setNeedsRefresh(true);
        // Keep recovery open until Shell mounts Stop teaching (this control
        // unmounts). Closing here leaves a Refresh loop if Shell's skills load failed.
        setRecoveryOpen(true);
        setGoal("");
        return;
      }
      setNeedsRefresh(false);
      setRecoveryOpen(false);
      setGoal("");
    } catch (refreshError) {
      if (botIdRef.current !== requestBotId) return;
      setNeedsRefresh(true);
      setRecoveryOpen(true);
      setError(
        errorText(refreshError, t`Recording may have started, but the view could not refresh`),
      );
    } finally {
      if (botIdRef.current === requestBotId) setLocalBusy(false);
    }
  }

  async function startTeaching() {
    if (!goal.trim() || busy || startLocked) return;
    const requestBotId = botId;
    const requestGoal = goal.trim();
    setLocalBusy(true);
    setError(null);
    try {
      await rpc.computer.boot({ botId: requestBotId });
      await rpc.skills.start({ botId: requestBotId, goal: requestGoal });
      if (botIdRef.current !== requestBotId) return;
      setGoalOpen(false);
      setNeedsRefresh(true);
      try {
        await onRefresh();
        if (botIdRef.current !== requestBotId) return;
        setGoal("");
        // Keep needsRefresh + recovery until Shell unmounts this control when
        // recordingSkill lands. Closing recovery early hides Stop if skills lag.
        setRecoveryOpen(true);
      } catch (refreshError) {
        if (botIdRef.current !== requestBotId) return;
        setRecoveryOpen(true);
        setError(
          errorText(refreshError, t`Recording may have started, but the view could not refresh`),
        );
      }
    } catch (startError) {
      if (botIdRef.current !== requestBotId) return;
      const message = errorText(startError, t`Could not start teaching`);
      setError(message);
      // Server already has a session (e.g. remount before the probe finished).
      if (/already active/i.test(message)) {
        setNeedsRefresh(true);
        setRecoveryOpen(true);
        setGoalOpen(false);
      }
    } finally {
      if (botIdRef.current === requestBotId) setLocalBusy(false);
    }
  }

  function closeGoal() {
    setGoalOpen(false);
    setError(null);
  }

  return (
    <Popover
      open={goalOpen || recoveryVisible}
      onOpenChange={(open) => {
        if (!open) {
          if (goalOpen) closeGoal();
          else setRecoveryOpen(false);
          return;
        }
        if (syncingRecording) return;
        if (needsRefresh) {
          setRecoveryOpen(true);
          return;
        }
        setError(null);
        setGoalOpen(true);
      }}
    >
      <PopoverTrigger
        data-testid="teach-start-button"
        aria-label={t`Teach a task`}
        disabled={busy || syncingRecording}
        render={<Button variant="outline" size="sm" />}
      >
        <span
          aria-hidden
          className="inline-block h-2 w-2 shrink-0 rounded-full border border-foreground"
        />
        <Trans>Teach a task</Trans>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        data-testid={goalOpen ? "teach-chrome-popover" : "teach-refresh-recovery"}
        className="w-[min(360px,calc(100vw-2rem))]"
      >
        {goalOpen ? (
          <>
            <Label
              htmlFor="teach-goal-input"
              className="text-body-sm font-normal text-muted-foreground"
            >
              <Trans>What result will you demonstrate?</Trans>
            </Label>
            <Textarea
              id="teach-goal-input"
              data-testid="teach-goal-input"
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              rows={3}
              placeholder={t`Export this week's list from the CRM and drop it in the shared folder`}
            />
            {error ? (
              <div role="alert" className="text-body-sm text-destructive">
                {error}
              </div>
            ) : null}
            <div className="flex gap-2">
              <Button
                disabled={busy || startLocked || !goal.trim()}
                onClick={() => void startTeaching()}
              >
                {busy || syncingRecording ? (
                  <Trans>Starting…</Trans>
                ) : (
                  <Trans>Start recording</Trans>
                )}
              </Button>
              <Button variant="outline" onClick={closeGoal}>
                <Trans>Cancel</Trans>
              </Button>
            </div>
          </>
        ) : (
          <>
            {error ? (
              <div role="alert" className="text-body-sm text-destructive">
                {error}
              </div>
            ) : (
              <p className="text-body-sm text-muted-foreground">
                <Trans>Recording started. Refresh the view to continue.</Trans>
              </p>
            )}
            <div className="flex gap-2">
              <Button disabled={busy} onClick={() => void refreshView()}>
                {busy ? <Trans>Refreshing…</Trans> : <Trans>Refresh view</Trans>}
              </Button>
              <Button variant="outline" onClick={() => setRecoveryOpen(false)}>
                <Trans>Dismiss</Trans>
              </Button>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function PersonalDemonstration({
  spaceId,
  botId,
  goal,
  onDraft,
  onCancel,
}: {
  spaceId: string;
  botId: string;
  goal: string;
  onDraft: (skill: TaughtSkill) => void;
  onCancel: (reason?: string) => void;
}) {
  const [screen, setScreen] = useState<{
    url: string;
    computer: ComputerStatus;
    recording: TaughtSkill;
  }>();
  const [busy, wait] = useState(false);
  const active = useRef<TaughtSkill | null>(null);
  const live = useRef(true);
  const locked = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      const current = active.current;
      active.current = null;
      if (current) void finishPersonalTeaching(spaceId, current, true).catch(() => undefined);
    };
  }, [spaceId]);
  async function end(cancel: boolean) {
    const current = active.current;
    if (!current || locked.current) return;
    locked.current = true;
    wait(true);
    active.current = null;
    try {
      const draft = await finishPersonalTeaching(spaceId, current, cancel);
      if (!live.current) return;
      if (draft) onDraft(draft);
      else onCancel();
    } catch {
      if (live.current) {
        active.current = current;
        wait(false);
        onCancel("控制已变化，请检查云电脑中的录制状态。");
      }
    } finally {
      locked.current = false;
    }
  }
  useEffect(() => {
    if (!screen?.recording.expiresAt) return;
    const timer = window.setTimeout(
      () => void end(false),
      Math.max(0, Date.parse(screen.recording.expiresAt) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [screen]);
  useEffect(() => {
    if (!screen) return;
    let cancelled = false,
      checking = false;
    const timer = window.setInterval(async () => {
      if (checking || locked.current || !active.current) return;
      checking = true;
      try {
        const status = await rpcForSpace(spaceId).computer.status({ botId });
        if (
          !cancelled &&
          (status.controlledByOther || status.controlHolder !== "user" || status.state === "error")
        )
          await end(false);
      } catch {
        if (!cancelled) await end(false);
      } finally {
        checking = false;
      }
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [screen, spaceId, botId]);
  async function start() {
    if (locked.current) return;
    locked.current = true;
    wait(true);
    const client = rpcForSpace(spaceId);
    try {
      await client.computer.boot({ botId });
      if (!live.current) return;
      const recording = await client.skills.start({ botId, goal });
      if (!live.current) {
        await finishPersonalTeaching(spaceId, recording, true);
        return;
      }
      active.current = recording;
      const computer = await client.computer.status({ botId });
      if (
        computer.controlHolder !== "user" ||
        computer.controlledByOther ||
        runsOnUserMachine(computer)
      )
        throw Error();
      const url = embeddableScreenUrl(
        (await client.computer.screenUrl({ botId, viewOnly: true })).url,
      );
      if (!url) throw Error();
      if (live.current) setScreen({ url, computer, recording });
    } catch {
      if (live.current) onCancel("云电脑暂不可用，已切换为文字带教。");
    } finally {
      locked.current = false;
      if (live.current) wait(false);
    }
  }
  return (
    <TorchlingModal
      title="在云电脑演示操作"
      size={screen ? "wide" : "sm"}
      closeOnBackdrop={false}
      onClose={() => {
        if (screen) void end(true);
        else if (!busy) onCancel();
      }}
    >
      {screen ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TeachRecordingChrome
              recording={screen.recording}
              botId={botId}
              busy={busy}
              variant="overlay"
              onStop={() => end(false)}
            />
            <TeachStopButton busy={busy} onStop={() => end(false)} />
          </div>
          <div
            className="relative min-w-0"
            style={{
              aspectRatio: `${screen.computer.screenWidth}/${screen.computer.screenHeight}`,
            }}
          >
            <iframe
              className="pointer-events-none h-full w-full border-0"
              title="云电脑示教画面"
              tabIndex={-1}
              sandbox={screenIframeSandbox(screen.url)}
              src={screen.url}
            />
            <TeachCaptureOverlay
              botId={botId}
              skill={screen.recording}
              enabled={!busy}
              screenWidth={screen.computer.screenWidth}
              screenHeight={screen.computer.screenHeight}
            />
          </div>
        </>
      ) : (
        <div className="space-y-3 text-body-sm">
          <p>
            开始后将接管云电脑并停止当前运行。仅记录操作步骤和位置，键入内容、剪贴板和屏幕画面不会写入示教记录。
          </p>
          <Button type="button" disabled={busy} onClick={() => void start()}>
            {busy ? "正在连接…" : "开始录制"}
          </Button>
        </div>
      )}
    </TorchlingModal>
  );
}
