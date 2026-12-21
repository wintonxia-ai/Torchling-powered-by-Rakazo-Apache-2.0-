export function connectedResponse(url: string) {
  const { pathname, searchParams } = new URL(url, "https://example.invalid");
  const path = "/api/v1/torchling/connected/";
  if (pathname === path + "accounts") {
    return Response.json({
      uid: "member",
      spaceId: "home",
      section: searchParams.get("section"),
      accounts: [{ id: "first", displayName: "工作账号", providerLabel: "模拟", state: "connected" }],
      content: { available: true },
    });
  }
  const now = new Date();
  if (pathname === path + "calendar") {
    const start = now.setHours(9, 0, 0, 0);
    return Response.json({
      calendars: [{ id: "a", name: "个人" }, { id: "b", name: "小组" }],
      items: ["工作提醒", "小组周会"].map((title, i) => ({
        id: String(i),
        title,
        calendarId: i ? "b" : "a",
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(start + 3600000).toISOString(),
      })),
    });
  }
  if (pathname === path + "mail") {
    return Response.json({
      items: ["方案", "邀请"].map((subject, i) => ({
        id: String(i),
        subject,
        from: "小组",
        preview: "摘要",
        receivedAt: now.toISOString(),
        unread: i === 0,
      })),
    });
  }
  throw new Error("Unexpected connected request " + url);
}
