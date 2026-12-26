import type {
  LiveMeetingBotEligibility,
  LiveMeetingSummary,
} from "@rakazo/contracts/live-meetings";
import { LIVE_MEETING_SKILL_ID } from "@rakazo/contracts/live-meetings";
import { Button, FieldLabel, Input } from "@rakazo/ui-web";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { BotEligibilityPicker } from "./BotEligibilityPicker";
import { liveMeetingRequest, liveMeetingRoomPath } from "./client";

export const LIVE_MEETING_ANCHOR = "大家实时说话，我的 Bot 只听不插嘴，我点了才说";

type SkillListing = {
  revision?: number;
  catalog?: { skill: string; version: string; sourceKind: string }[];
  items?: { skill: string; version: string; sourceKind: string }[];
};

export function PreJoinDialog({
  spaceId,
  groupId,
  calendarEventId,
  meeting,
  bots,
  ttsAvailable = true,
  mode,
  onClose,
}: {
  spaceId: string;
  groupId?: string;
  calendarEventId?: string;
  meeting?: LiveMeetingSummary;
  bots?: LiveMeetingBotEligibility[];
  ttsAvailable?: boolean;
  mode: "create" | "join";
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [title, setTitle] = useState(meeting?.title ?? "在线会议");
  const [number, setNumber] = useState(meeting?.meetingNumber ?? "");
  const [roster, setRoster] = useState(bots ?? []);
  const [current, setCurrent] = useState(meeting);
  const [botId, setBotId] = useState<string | null>(null);
  const [cameraOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tts, setTts] = useState(ttsAvailable);

  async function resolveAndInspect() {
    setBusy(true);
    setError(null);
    try {
      const summary =
        current ??
        (mode === "join"
          ? await liveMeetingRequest(spaceId, "resolveNumber", { meetingNumber: number })
          : await liveMeetingRequest(spaceId, "create", {
              title: title.trim() || "在线会议",
              spaceId,
              ...(groupId ? { groupId } : {}),
              ...(calendarEventId ? { calendarEventId } : {}),
            }));
      const pre = await liveMeetingRequest(spaceId, "preJoin", {}, summary.meetingId);
      setCurrent(pre.meeting);
      setRoster(pre.bots);
      setTts(pre.ttsAvailable);
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法准备入会");
    } finally {
      setBusy(false);
    }
  }

  async function enter() {
    if (!current) {
      await resolveAndInspect();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const joined = await liveMeetingRequest(
        spaceId,
        "join",
        botId ? { botId } : {},
        current.meetingId,
      );
      onClose();
      navigate(liveMeetingRoomPath(current.meetingId, spaceId), {
        state: { liveMeetingJoin: joined },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法加入会议");
    } finally {
      setBusy(false);
    }
  }

  async function mountSkill(id: string) {
    setError(null);
    try {
      const listRes = await fetch(`/api/v1/torchling/bot-skills?bot=${encodeURIComponent(id)}`, {
        method: "GET",
        credentials: "same-origin",
        headers: { "x-rakazo-space-id": spaceId },
      });
      let listing: SkillListing | null = null;
      try {
        listing = (await listRes.json()) as SkillListing;
      } catch {
        setError("无法读取技能清单，请稍后重试");
        return;
      }
      if (!listRes.ok || !listing || typeof listing.revision !== "number") {
        setError(listRes.status === 403 ? "无权装配该 Bot 的技能" : "无法读取技能清单，请稍后重试");
        return;
      }
      const skill =
        listing.catalog?.find((row) => row.skill === LIVE_MEETING_SKILL_ID) ??
        listing.items?.find((row) => row.skill === LIVE_MEETING_SKILL_ID);
      if (!skill?.version || skill.sourceKind !== "platform_builtin") {
        setError("未找到在线会议技能，请稍后重试");
        return;
      }
      const res = await fetch("/api/v1/torchling/bot-skills", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-rakazo-space-id": spaceId },
        body: JSON.stringify({
          action: "mount",
          botId: id,
          skill: LIVE_MEETING_SKILL_ID,
          version: skill.version,
          sourceKind: skill.sourceKind,
          expectedRevision: listing.revision,
          initialState: "enabled",
        }),
      });
      let payload: { error?: string } | null = null;
      try {
        payload = (await res.json()) as { error?: string };
      } catch {
        setError("装配结果无法解析，请稍后重试");
        return;
      }
      if (res.status === 409) {
        setError("技能槽已满，请到技能面板替换后再装配在线会议技能");
        return;
      }
      if (res.status === 403) {
        setError("无权为该 Bot 装配在线会议技能");
        return;
      }
      if (!res.ok) {
        setError(payload?.error ?? "装配在线会议技能失败，请稍后重试");
        return;
      }
      if (current) await resolveAndInspect();
    } catch {
      setError("网络异常，无法装配在线会议技能");
    }
  }

  return (
    <TorchlingModal
      title={mode === "create" ? "立即开会" : "加入会议"}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            disabled={busy || (mode === "join" && !current && !/^[0-9]{9}$/.test(number))}
            onClick={() => void enter()}
          >
            {current ? "进入会议室" : mode === "join" ? "查找会议" : "创建并检查"}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-body-sm">
        <p className="rounded-lg border bg-muted/40 px-3 py-2" data-testid="live-meeting-anchor">
          {LIVE_MEETING_ANCHOR}
        </p>
        <p className="text-muted-foreground">默认关闭摄像头，保护带宽。需要时入会后再打开。</p>
        <p data-testid="prejoin-camera">{cameraOn ? "摄像头已开启" : "摄像头默认关闭"}</p>
        {mode === "create" && !current && (
          <FieldLabel>
            会议名称
            <Input aria-label="会议名称" value={title} onChange={(e) => setTitle(e.target.value)} />
          </FieldLabel>
        )}
        {mode === "join" && !current && (
          <FieldLabel>
            9 位会议号
            <Input
              aria-label="会议号"
              inputMode="numeric"
              maxLength={9}
              value={number}
              onChange={(e) => setNumber(e.target.value.replace(/\D/g, "").slice(0, 9))}
            />
          </FieldLabel>
        )}
        {current && (
          <p>
            {current.title} · 会议号 {current.meetingNumber}
          </p>
        )}
        {!tts && <p role="status">当前企业未配置语音合成，已自动切换为文字卡片输出</p>}
        {roster.length > 0 && (
          <BotEligibilityPicker
            bots={roster}
            selectedId={botId}
            onSelect={setBotId}
            onMountSkill={(id) => void mountSkill(id)}
          />
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
      </div>
    </TorchlingModal>
  );
}
