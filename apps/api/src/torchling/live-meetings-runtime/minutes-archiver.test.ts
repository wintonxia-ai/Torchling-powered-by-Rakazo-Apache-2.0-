import { randomUUID } from "node:crypto";
import type { LiveMeetingSummary, LiveMeetingTranscript } from "@rakazo/contracts/live-meetings";
import { expect, it, vi } from "vitest";
import { syncGroupCard } from "./group-card-sync.js";
import type { ArchiveDependencies, ArchiveReceipt } from "./minutes-archiver.js";
import { archiveMinutes } from "./minutes-archiver.js";

const scope = {
  orgId: "org",
  spaceId: "space",
  meetingId: "room",
  userId: "host",
  sessionId: "session",
};
const room: LiveMeetingSummary = {
  spaceId: "space",
  meetingId: "room",
  groupId: "conversation",
  calendarEventId: null,
  meetingNumber: "123456789",
  title: "私人标题",
  state: "ended",
  hostUserId: "host",
  endedAt: "2026-12-25T04:00:00Z",
  startedAt: null,
  scheduledAt: null,
  minutesFileId: null,
  humanCount: 3,
  botCount: 2,
};
const transcript: LiveMeetingTranscript = {
  meetingId: "room",
  seq: 1,
  trackSid: "track",
  speakerUserId: "human",
  speakerName: "同事",
  text: "同意小范围试点。",
  startedAtMs: 0,
  endedAtMs: 1,
};
const disk = randomUUID(),
  fileId = randomUUID(),
  workItemId = randomUUID();
function setup() {
  let receipt: ArchiveReceipt | null = null;
  const query = vi.fn(async (sql: string, values: unknown[]) => {
    if (sql.includes("catalog_existing")) return { rows: [{ id: disk }] };
    if (sql.includes("'upload'")) return { rows: [{ id: fileId }] };
    if (sql.includes("INSERT INTO torchling_governance.a_w5_work_decisions"))
      return { rows: [{ decision_id: values[3] }] };
    if (sql.includes("INSERT INTO torchling_governance.a_live_meeting_decisions"))
      return { rows: [{ decision_id: values[3] }] };
    throw Error("非预期数据库操作");
  });
  const source = vi.fn(async () => ({
    orgId: scope.orgId,
    room: { ...room, minutesFileId: receipt?.minutesFileId ?? null },
    transcripts: [transcript],
    private_preview: "未发布私密草稿",
  }));
  const summarize = vi.fn<ArchiveDependencies["summarize"]>(async () => ({
    conclusions: ["同意试点", "验证码：384274"],
    actionItems: ["整理清单"],
    openIssues: ["确认预算", "13800138000"],
    decisions: [{ title: "审批试点", summary: "Token: secretContent" }],
  }));
  const upsert = vi.fn<ArchiveDependencies["cards"]["upsert"]>(async () => {});
  const deps: ArchiveDependencies = {
    source,
    summarize,
    transaction: async (s, work) => {
      expect(s).toEqual(scope);
      return work({ query });
    },
    lockEnded: async () => ({ workItemId, receipt }),
    attach: async (_tx, _scope, value) => {
      receipt = value;
    },
    cards: { resolve: async () => ({ ...scope, groupId: "conversation", kind: "group" }), upsert },
  };
  return { deps, query, summarize, upsert };
}
it("archives one redacted file and one linked work decision atomically and replays only the summary card", async () => {
  const { deps, query, summarize, upsert } = setup();
  const receipt = await archiveMinutes(deps, scope);
  expect(receipt).toEqual({ minutesFileId: fileId, actionCount: 1, decisionCount: 1 });
  expect(await archiveMinutes(deps, scope)).toEqual(receipt);
  expect(summarize).toHaveBeenCalledOnce();
  const model = summarize.mock.calls[0]?.[0];
  expect(model).toMatchObject({
    channel: "live_meeting",
    tools: [],
    history: [],
    tainted: true,
    group: true,
  });
  expect(model?.transcripts[0]).toContain("同意小范围试点");
  expect(JSON.stringify(model)).not.toContain("未发布私密草稿");
  const calls = query.mock.calls;
  expect(calls).toHaveLength(4);
  expect(calls[0]?.[0]).toContain("entry->>'native'=$3");
  expect(calls[0]?.[1]).toEqual(["org", "session", "space", "host"]);
  const file = JSON.parse(String(calls[1]?.[1][2]));
  expect(file).toMatchObject({ space: disk, media: "text/plain" });
  const body = Buffer.from(file.content, "base64").toString();
  for (const text of ["结论", "行动项", "未决分歧", "审批试点", "[redacted:field]"])
    expect(body).toContain(text);
  expect(JSON.stringify([body, calls, upsert.mock.calls])).not.toMatch(
    /384274|13800138000|secretContent|未发布私密草稿|vault|私人标题/i,
  );
  const [, work] = calls[2]!,
    [, bridge] = calls[3]!;
  expect(work.slice(0, 3)).toEqual(["org", "space", workItemId]);
  expect(bridge.slice(0, 3)).toEqual(["org", "space", "room"]);
  expect(work[3]).toBe(bridge[4]);
  expect(work[10]).toBe("live_meeting:" + bridge[3]);
  expect(upsert.mock.calls[0]).toEqual(upsert.mock.calls[1]);
  expect(upsert.mock.calls[0]?.[1]).toMatchObject({
    type: "summary",
    label: "会议已结束 · 查看纪要与 1 项待办",
  });
});
it("never leaks private preview fields into live/direct or ended/group cards", async () => {
  const { deps, upsert } = setup();
  deps.cards.resolve = async () => ({ ...scope, groupId: "conversation", kind: "direct" });
  await syncGroupCard(deps.cards, "org", { ...room, state: "active", endedAt: null });
  expect(upsert.mock.calls[0]).toEqual([
    { orgId: "org", spaceId: "space", meetingId: "room", groupId: "conversation", kind: "direct" },
    {
      type: "live",
      label: "在线会议 · 加入会议",
      key: "live_meeting:room",
      href: "/w/live-meetings/room",
      humanCount: 3,
      botCount: 2,
    },
  ]);
  await syncGroupCard(deps.cards, "org", { ...room, groupId: null });
  await expect(
    syncGroupCard(deps.cards, "org", { ...room, groupId: "different" }),
  ).rejects.toThrow();
  await expect(syncGroupCard(deps.cards, "other", room)).rejects.toThrow();
  expect(upsert).toHaveBeenCalledOnce();
});
it("checks ended scope, the room host and every final before summarizing", async () => {
  const { deps, query, summarize } = setup();
  for (const change of [
    { state: "active" as const },
    { spaceId: "other" },
    { meetingId: "other" },
    { hostUserId: "other" },
  ]) {
    deps.source = async () => ({
      orgId: "org",
      room: { ...room, ...change },
      transcripts: [transcript],
    });
    await expect(archiveMinutes(deps, scope)).rejects.toThrow();
  }
  for (const change of [{ meetingId: "other" }, { seq: 2 }, { private_preview: "私密草稿" }]) {
    deps.source = async () => ({ orgId: "org", room, transcripts: [{ ...transcript, ...change }] });
    await expect(archiveMinutes(deps, scope)).rejects.toThrow();
  }
  expect(query).not.toHaveBeenCalled();
  expect(summarize).not.toHaveBeenCalled();
});
it("archives ad hoc minutes without creating orphan work decisions", async () => {
  const { deps, query } = setup();
  deps.lockEnded = async () => ({ receipt: null, workItemId: null });
  expect(await archiveMinutes(deps, scope)).toEqual({
    minutesFileId: fileId,
    actionCount: 1,
    decisionCount: 0,
  });
  expect(query).toHaveBeenCalledTimes(2);
  expect(query.mock.calls[1]?.[0]).toContain("'upload'");
});
it("names the host permission required for archival", async () => {
  const { deps, query, upsert } = setup();
  query.mockResolvedValueOnce({ rows: [] });
  await expect(archiveMinutes(deps, scope)).rejects.toThrow("主持人缺少当前空间的微盘管理权限");
  expect(query).toHaveBeenCalledOnce();
  expect(upsert).not.toHaveBeenCalled();
});
